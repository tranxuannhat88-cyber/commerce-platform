import crypto from "node:crypto";
import { PhoneNormalizationService } from "../auth/phone.ts";
import {
  getAuthStore,
  type AuthSessionRecord,
  type AuthStoreAdapter,
  type AuthUserRecord,
  type PlatformRole,
} from "./auth-store.ts";

export const AUTH_SESSION_COOKIE_NAME = "hinex_auth_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const RESET_CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export class AuthError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface PublicUserView {
  id: string;
  phone_normalized: string;
  full_name: string;
  primary_email: string | null;
  platform_role: PlatformRole;
  status: string;
  personal_actor_id: string;
}

// ==============================================================================
// RATE LIMITER (In-memory sliding window)
// ==============================================================================

const rateLimitBuckets = new Map<string, number[]>();

export function checkRateLimit(
  bucket: string,
  key: string,
  maxAttempts: number,
  windowMs: number,
  nowMs = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  const composite = `${bucket}:${key}`;
  const existing = (rateLimitBuckets.get(composite) || []).filter(
    (ts) => nowMs - ts < windowMs
  );
  rateLimitBuckets.set(composite, existing);
  if (existing.length >= maxAttempts) {
    const oldest = existing[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordRateLimitAttempt(
  bucket: string,
  key: string,
  windowMs: number,
  nowMs = Date.now()
): void {
  const composite = `${bucket}:${key}`;
  const existing = (rateLimitBuckets.get(composite) || []).filter(
    (ts) => nowMs - ts < windowMs
  );
  existing.push(nowMs);
  rateLimitBuckets.set(composite, existing);
}

export function clearRateLimit(bucket: string, key: string): void {
  rateLimitBuckets.delete(`${bucket}:${key}`);
}

export function resetRateLimiterForTests(): void {
  rateLimitBuckets.clear();
}

// ==============================================================================
// CRYPTO HELPERS (scrypt + sha256)
// ==============================================================================

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (expectedBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derived);
}

export function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

// ==============================================================================
// COOKIE & ORIGIN HELPERS
// ==============================================================================

function isHttpsRequest(req?: Request): boolean {
  if (req) {
    const proto = req.headers.get("x-forwarded-proto");
    if (proto === "https") return true;
    try {
      if (new URL(req.url).protocol === "https:") return true;
    } catch {
      // ignore
    }
  }
  return (process.env.NEXT_PUBLIC_APP_URL || "").startsWith("https://");
}

export function buildAuthSessionCookie(rawToken: string, req?: Request): string {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  return `${AUTH_SESSION_COOKIE_NAME}=${encodeURIComponent(
    rawToken
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

export function buildClearAuthSessionCookie(req?: Request): string {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  return `${AUTH_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function readAuthSessionToken(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${AUTH_SESSION_COOKIE_NAME}=`)) {
      const val = trimmed.slice(AUTH_SESSION_COOKIE_NAME.length + 1);
      return val ? decodeURIComponent(val) : null;
    }
  }
  return null;
}

export function verifyWriteOrigin(req: Request): void {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite === "cross-site") {
    throw new AuthError("CROSS_ORIGIN_BLOCKED", "Cross-site write requests are blocked.", 403);
  }
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      if (parsed.host !== host) {
        throw new AuthError("CROSS_ORIGIN_BLOCKED", "Origin does not match host.", 403);
      }
    } catch (err) {
      if (err instanceof AuthError) throw err;
      throw new AuthError("INVALID_ORIGIN", "Invalid Origin header.", 403);
    }
  }
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

function toPublicUser(user: AuthUserRecord, actorId: string): PublicUserView {
  return {
    id: user.id,
    phone_normalized: user.phone_normalized,
    full_name: user.full_name,
    primary_email: user.primary_email,
    platform_role: user.platform_role,
    status: user.status,
    personal_actor_id: actorId,
  };
}

// ==============================================================================
// CORE AUTH OPERATIONS
// ==============================================================================

export async function registerUser(
  input: {
    phone: string;
    password: string;
    full_name?: string;
    primary_email?: string;
  },
  meta?: { ip?: string; userAgent?: string },
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ user: PublicUserView; rawSessionToken: string }> {
  const rawPhone = String(input.phone || "").trim();
  if (!PhoneNormalizationService.isValidPhone(rawPhone)) {
    throw new AuthError("INVALID_PHONE", "Số điện thoại không hợp lệ.", 400);
  }
  const phoneNormalized = PhoneNormalizationService.normalize(rawPhone);

  const password = String(input.password || "");
  if (password.length < 6 || password.length > 128) {
    throw new AuthError("INVALID_PASSWORD", "Mật khẩu phải từ 6 đến 128 ký tự.", 400);
  }

  const existing = await store.findUserByPhone(phoneNormalized);
  if (existing) {
    throw new AuthError("PHONE_ALREADY_REGISTERED", "Số điện thoại đã được đăng ký.", 409);
  }

  const nowIso = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID()}`;
  const actorId = `actor_${userId}`;
  const fullName =
    String(input.full_name || "").trim() ||
    PhoneNormalizationService.formatDisplay(phoneNormalized);
  const passwordHash = await hashPassword(password);

  // Security invariant: public registration ALWAYS creates platform_role = "USER"
  const userRecord: AuthUserRecord = {
    id: userId,
    phone_raw: rawPhone,
    phone_normalized: phoneNormalized,
    password_hash: passwordHash,
    full_name: fullName,
    primary_email: input.primary_email ? String(input.primary_email).trim() : null,
    platform_role: "USER",
    status: "ACTIVE",
    created_at: nowIso,
    updated_at: nowIso,
  };

  try {
    await store.createUser(userRecord, {
      id: `prof_${crypto.randomUUID()}`,
      owner_user_id: userId,
      actor_id: actorId,
      display_name: fullName,
      slug: null,
      phone: phoneNormalized,
      email: userRecord.primary_email,
      created_at: nowIso,
      updated_at: nowIso,
    });
  } catch (err) {
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "23505") {
      throw new AuthError("PHONE_ALREADY_REGISTERED", "Số điện thoại đã được đăng ký.", 409);
    }
    throw err;
  }

  const rawSessionToken = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await store.createSession({
    id: `sess_${crypto.randomUUID()}`,
    user_id: userId,
    session_token_hash: sha256Hex(rawSessionToken),
    active_actor_id: actorId,
    active_actor_type: "PERSONAL",
    user_agent: meta?.userAgent || null,
    ip_address: meta?.ip || null,
    expires_at: expiresAt,
    revoked_at: null,
    created_at: nowIso,
  });

  return {
    user: toPublicUser(userRecord, actorId),
    rawSessionToken,
  };
}

export async function loginWithPassword(
  input: { phone: string; password: string },
  meta?: { ip?: string; userAgent?: string },
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ user: PublicUserView; rawSessionToken: string }> {
  const rawPhone = String(input.phone || "").trim();
  if (!PhoneNormalizationService.isValidPhone(rawPhone)) {
    throw new AuthError("INVALID_PHONE", "Số điện thoại không hợp lệ.", 400);
  }
  const phoneNormalized = PhoneNormalizationService.normalize(rawPhone);
  const rateKey = `${phoneNormalized}:${meta?.ip || "unknown"}`;
  const rl = checkRateLimit("login", rateKey, 5, 15 * 60 * 1000);
  if (!rl.allowed) {
    throw new AuthError(
      "RATE_LIMITED",
      `Thử đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      429
    );
  }

  const user = await store.findUserByPhone(phoneNormalized);
  if (!user) {
    recordRateLimitAttempt("login", rateKey, 15 * 60 * 1000);
    throw new AuthError("INVALID_CREDENTIALS", "Số điện thoại hoặc mật khẩu không đúng.", 401);
  }
  if (user.status !== "ACTIVE") {
    throw new AuthError("USER_SUSPENDED", "Tài khoản đang bị tạm khóa.", 403);
  }

  const ok = await verifyPassword(String(input.password || ""), user.password_hash);
  if (!ok) {
    recordRateLimitAttempt("login", rateKey, 15 * 60 * 1000);
    throw new AuthError("INVALID_CREDENTIALS", "Số điện thoại hoặc mật khẩu không đúng.", 401);
  }

  clearRateLimit("login", rateKey);

  const profile = await store.findSellerProfileByUserId(user.id);
  const actorId = profile?.actor_id || `actor_${user.id}`;
  const nowIso = new Date().toISOString();
  const rawSessionToken = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await store.createSession({
    id: `sess_${crypto.randomUUID()}`,
    user_id: user.id,
    session_token_hash: sha256Hex(rawSessionToken),
    active_actor_id: actorId,
    active_actor_type: "PERSONAL",
    user_agent: meta?.userAgent || null,
    ip_address: meta?.ip || null,
    expires_at: expiresAt,
    revoked_at: null,
    created_at: nowIso,
  });

  return {
    user: toPublicUser(user, actorId),
    rawSessionToken,
  };
}

export async function logoutSession(
  rawSessionToken: string | null,
  store: AuthStoreAdapter = getAuthStore()
): Promise<void> {
  if (!rawSessionToken) return;
  await store.revokeSession(sha256Hex(rawSessionToken), new Date().toISOString());
}

export async function getAuthenticatedSession(
  rawSessionToken: string | null,
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ user: PublicUserView; session: AuthSessionRecord } | null> {
  if (!rawSessionToken) return null;
  const session = await store.findSessionByTokenHash(sha256Hex(rawSessionToken));
  if (!session) return null;
  if (session.revoked_at) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;

  const user = await store.findUserById(session.user_id);
  if (!user || user.status !== "ACTIVE") return null;

  const profile = await store.findSellerProfileByUserId(user.id);
  const actorId = profile?.actor_id || `actor_${user.id}`;
  return { user: toPublicUser(user, actorId), session };
}

export async function requireAuthUser(
  req: Request,
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ user: PublicUserView; session: AuthSessionRecord }> {
  const token = readAuthSessionToken(req);
  if (!token) {
    throw new AuthError("UNAUTHORIZED", "Vui lòng đăng nhập để tiếp tục.", 401);
  }
  const auth = await getAuthenticatedSession(token, store);
  if (!auth) {
    throw new AuthError("SESSION_EXPIRED", "Phiên đăng nhập đã hết hạn hoặc đã bị thu hồi.", 401);
  }
  return auth;
}

export async function requirePlatformAdmin(
  req: Request,
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ user: PublicUserView; session: AuthSessionRecord }> {
  const auth = await requireAuthUser(req, store);
  if (auth.user.platform_role !== "PLATFORM_ADMIN") {
    throw new AuthError("FORBIDDEN_ADMIN_REQUIRED", "Chỉ PLATFORM_ADMIN mới có quyền thực hiện thao tác này.", 403);
  }
  return auth;
}

export async function assertActorAccess(
  user: PublicUserView,
  targetActorId: string,
  store: AuthStoreAdapter = getAuthStore()
): Promise<void> {
  if (!targetActorId) {
    throw new AuthError("INVALID_ACTOR", "Thiếu actor_id mục tiêu.", 400);
  }
  if (targetActorId === user.personal_actor_id || targetActorId === user.id) {
    return;
  }
  const orgIds = await store.listMemberOrgIds(user.id);
  if (orgIds.includes(targetActorId)) {
    return;
  }
  throw new AuthError("FORBIDDEN_ACTOR_ACCESS", "Bạn không có quyền truy cập ngữ cảnh dữ liệu này.", 403);
}

// ==============================================================================
// ADMIN PASSWORD RESET (1-time code, 15m TTL, hashed, revokes old sessions)
// ==============================================================================

export async function adminIssuePasswordReset(
  adminUser: PublicUserView,
  input: { target_phone: string; verification_note?: string },
  meta?: { ip?: string },
  store: AuthStoreAdapter = getAuthStore()
): Promise<{ reset_code: string; expires_at: string; target_user_id: string }> {
  if (adminUser.platform_role !== "PLATFORM_ADMIN") {
    throw new AuthError("FORBIDDEN_ADMIN_REQUIRED", "Chỉ PLATFORM_ADMIN mới được cấp mã đặt lại mật khẩu.", 403);
  }
  const rawPhone = String(input.target_phone || "").trim();
  if (!PhoneNormalizationService.isValidPhone(rawPhone)) {
    throw new AuthError("INVALID_PHONE", "Số điện thoại cần đặt lại không hợp lệ.", 400);
  }
  const phoneNormalized = PhoneNormalizationService.normalize(rawPhone);
  const targetUser = await store.findUserByPhone(phoneNormalized);
  if (!targetUser) {
    throw new AuthError("USER_NOT_FOUND", "Không tìm thấy tài khoản với số điện thoại này.", 404);
  }

  // Generate 8-char uppercase alphanumeric one-time code
  const resetCode = crypto.randomBytes(5).toString("hex").toUpperCase();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + RESET_CODE_TTL_MS).toISOString();

  await store.createPasswordResetToken({
    id: `rst_${crypto.randomUUID()}`,
    user_id: targetUser.id,
    token_hash: sha256Hex(resetCode),
    issued_by_admin_id: adminUser.id,
    verification_note: String(input.verification_note || "Verified offline by PLATFORM_ADMIN").trim(),
    expires_at: expiresAt,
    used_at: null,
    created_at: nowIso,
  });

  await store.appendAuditLog({
    id: `aud_${crypto.randomUUID()}`,
    actor_user_id: adminUser.id,
    actor_scope_id: adminUser.personal_actor_id,
    action: "ADMIN_ISSUE_PASSWORD_RESET",
    target_type: "USER",
    target_id: targetUser.id,
    reason: String(input.verification_note || "Verified offline by PLATFORM_ADMIN").trim(),
    metadata: { target_phone_normalized: phoneNormalized, expires_at: expiresAt },
    ip_address: meta?.ip || null,
    created_at: nowIso,
  });

  return {
    reset_code: resetCode,
    expires_at: expiresAt,
    target_user_id: targetUser.id,
  };
}

export async function completePasswordReset(
  input: { phone: string; reset_code: string; new_password: string },
  meta?: { ip?: string; nowIso?: string },
  store: AuthStoreAdapter = getAuthStore()
): Promise<void> {
  const rawPhone = String(input.phone || "").trim();
  if (!PhoneNormalizationService.isValidPhone(rawPhone)) {
    throw new AuthError("INVALID_PHONE", "Số điện thoại không hợp lệ.", 400);
  }
  const phoneNormalized = PhoneNormalizationService.normalize(rawPhone);
  const rateKey = `${phoneNormalized}:${meta?.ip || "unknown"}`;
  const rl = checkRateLimit("reset_password", rateKey, 5, 15 * 60 * 1000);
  if (!rl.allowed) {
    throw new AuthError(
      "RATE_LIMITED",
      `Thử mã đặt lại mật khẩu sai quá nhiều lần. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
      429
    );
  }

  const newPassword = String(input.new_password || "");
  if (newPassword.length < 6 || newPassword.length > 128) {
    throw new AuthError("INVALID_PASSWORD", "Mật khẩu mới phải từ 6 đến 128 ký tự.", 400);
  }

  const user = await store.findUserByPhone(phoneNormalized);
  const code = String(input.reset_code || "").trim().toUpperCase();
  const nowIso = meta?.nowIso || new Date().toISOString();

  if (!user || !code) {
    recordRateLimitAttempt("reset_password", rateKey, 15 * 60 * 1000);
    throw new AuthError("INVALID_RESET_CODE", "Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.", 400);
  }

  const token = await store.findValidResetToken(user.id, sha256Hex(code), nowIso);
  if (!token) {
    recordRateLimitAttempt("reset_password", rateKey, 15 * 60 * 1000);
    throw new AuthError("INVALID_RESET_CODE", "Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.", 400);
  }

  clearRateLimit("reset_password", rateKey);
  const newHash = await hashPassword(newPassword);
  await store.updateUserPassword(user.id, newHash, nowIso);
  await store.markResetTokenUsed(token.id, nowIso);
  await store.revokeAllUserSessions(user.id, nowIso);
  await store.appendAuditLog({
    id: `aud_${crypto.randomUUID()}`,
    actor_user_id: user.id,
    actor_scope_id: `actor_${user.id}`,
    action: "USER_COMPLETE_PASSWORD_RESET",
    target_type: "USER",
    target_id: user.id,
    reason: "Reset password with one-time admin code; revoked all active sessions",
    metadata: { token_id: token.id },
    ip_address: meta?.ip || null,
    created_at: nowIso,
  });
}
