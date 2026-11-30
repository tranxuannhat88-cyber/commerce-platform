import test from "node:test";
import assert from "node:assert/strict";
import { MemoryAuthStore } from "../../lib/server/auth-store.ts";
import {
  AuthError,
  adminIssuePasswordReset,
  assertActorAccess,
  buildAuthSessionCookie,
  completePasswordReset,
  loginWithPassword,
  logoutSession,
  registerUser,
  requireAuthUser,
  requirePlatformAdmin,
  resetRateLimiterForTests,
  verifyWriteOrigin,
} from "../../lib/server/auth-service.ts";
import {
  ACTIVE_USER_MARKER_KEY,
  buildDraftStorageKey,
  clearSharedCommerceCaches,
  readNamespacedDraft,
  syncActiveUserCacheBoundary,
  writeNamespacedDraft,
  type StorageLike,
} from "../../lib/client/draft-namespace.ts";

function makeMemoryStorage(): StorageLike & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem(k) {
      return raw.has(k) ? raw.get(k)! : null;
    },
    setItem(k, v) {
      raw.set(k, v);
    },
    removeItem(k) {
      raw.delete(k);
    },
  };
}

function makeReqWithCookie(token: string | null, opts?: { origin?: string; host?: string; secFetchSite?: string }): Request {
  const headers = new Headers();
  if (token) {
    headers.set("cookie", `hinex_auth_session=${encodeURIComponent(token)}`);
  }
  if (opts?.host) headers.set("host", opts.host);
  if (opts?.origin) headers.set("origin", opts.origin);
  if (opts?.secFetchSite) headers.set("sec-fetch-site", opts.secFetchSite);
  return new Request("http://127.0.0.1:3000/api/auth/me", {
    method: "POST",
    headers,
  });
}

test("dot1-auth: register enforces USER role, normalizes phone, rejects invalid and duplicate phone", async () => {
  resetRateLimiterForTests();
  const store = new MemoryAuthStore();

  await assert.rejects(
    () => registerUser({ phone: "123", password: "secret123" }, undefined, store),
    (err: unknown) => err instanceof AuthError && err.code === "INVALID_PHONE" && err.status === 400
  );

  const reg = await registerUser(
    { phone: "0988 123 456", password: "Password123!", full_name: "Shop Chu A" },
    undefined,
    store
  );
  assert.equal(reg.user.phone_normalized, "+84988123456");
  assert.equal(reg.user.platform_role, "USER");
  assert.ok(reg.rawSessionToken.length >= 32);

  // Duplicate with +84 format must be rejected
  await assert.rejects(
    () => registerUser({ phone: "+84988123456", password: "Password123!" }, undefined, store),
    (err: unknown) => err instanceof AuthError && err.code === "PHONE_ALREADY_REGISTERED" && err.status === 409
  );
});

test("dot1-auth: login wrong password rate-limit & logout revokes session cookie (401)", async () => {
  resetRateLimiterForTests();
  const store = new MemoryAuthStore();
  const reg = await registerUser(
    { phone: "0912345678", password: "CorrectPassword1!" },
    { ip: "10.0.0.1" },
    store
  );

  // 5 failed attempts trigger rate limit on 6th
  for (let i = 0; i < 5; i++) {
    await assert.rejects(
      () => loginWithPassword({ phone: "0912345678", password: "WrongPassword" }, { ip: "10.0.0.1" }, store),
      (err: unknown) => err instanceof AuthError && err.code === "INVALID_CREDENTIALS" && err.status === 401
    );
  }
  await assert.rejects(
    () => loginWithPassword({ phone: "0912345678", password: "CorrectPassword1!" }, { ip: "10.0.0.1" }, store),
    (err: unknown) => err instanceof AuthError && err.code === "RATE_LIMITED" && err.status === 429
  );

  // Valid cookie works before logout
  const authOk = await requireAuthUser(makeReqWithCookie(reg.rawSessionToken), store);
  assert.equal(authOk.user.id, reg.user.id);

  // Cookie attributes
  const cookieStr = buildAuthSessionCookie(reg.rawSessionToken, new Request("https://app.hinex.vn/api/auth/login"));
  assert.match(cookieStr, /HttpOnly/);
  assert.match(cookieStr, /SameSite=Lax/);
  assert.match(cookieStr, /Secure/);

  // Logout revokes session -> old cookie returns 401 SESSION_EXPIRED
  await logoutSession(reg.rawSessionToken, store);
  await assert.rejects(
    () => requireAuthUser(makeReqWithCookie(reg.rawSessionToken), store),
    (err: unknown) => err instanceof AuthError && err.code === "SESSION_EXPIRED" && err.status === 401
  );
});

test("dot1-auth: expired session rejected, cross-origin blocked, cross-actor access blocked", async () => {
  resetRateLimiterForTests();
  const store = new MemoryAuthStore();
  const userA = await registerUser({ phone: "0933111222", password: "PasswordA1!" }, undefined, store);
  const userB = await registerUser({ phone: "0933111333", password: "PasswordB1!" }, undefined, store);

  // Force expire userA session
  for (const s of store.sessions.values()) {
    if (s.user_id === userA.user.id) {
      s.expires_at = new Date(Date.now() - 1000).toISOString();
    }
  }
  await assert.rejects(
    () => requireAuthUser(makeReqWithCookie(userA.rawSessionToken), store),
    (err: unknown) => err instanceof AuthError && err.code === "SESSION_EXPIRED" && err.status === 401
  );

  // Cross-actor blocked
  await assertActorAccess(userB.user, userB.user.personal_actor_id, store);
  await assert.rejects(
    () => assertActorAccess(userB.user, userA.user.personal_actor_id, store),
    (err: unknown) => err instanceof AuthError && err.code === "FORBIDDEN_ACTOR_ACCESS" && err.status === 403
  );

  // CSRF Origin/sec-fetch-site check
  assert.throws(
    () => verifyWriteOrigin(makeReqWithCookie(null, { secFetchSite: "cross-site" })),
    (err: unknown) => err instanceof AuthError && err.code === "CROSS_ORIGIN_BLOCKED" && err.status === 403
  );
  assert.throws(
    () => verifyWriteOrigin(makeReqWithCookie(null, { host: "127.0.0.1:3000", origin: "https://evil.example" })),
    (err: unknown) => err instanceof AuthError && err.code === "CROSS_ORIGIN_BLOCKED" && err.status === 403
  );
});

test("dot1-auth: admin password reset is 1-time, expires, audits, and revokes all old sessions", async () => {
  resetRateLimiterForTests();
  const store = new MemoryAuthStore();
  const admin = await registerUser({ phone: "0901000001", password: "AdminPass1!" }, undefined, store);
  const member = await registerUser({ phone: "0901000002", password: "MemberPass1!" }, undefined, store);

  // Regular user cannot issue reset
  await assert.rejects(
    () => requirePlatformAdmin(makeReqWithCookie(member.rawSessionToken), store),
    (err: unknown) => err instanceof AuthError && err.code === "FORBIDDEN_ADMIN_REQUIRED" && err.status === 403
  );

  // Grant PLATFORM_ADMIN via controlled store audit operation
  await store.grantPlatformAdmin(admin.user.id, {
    id: "aud_grant_1",
    actor_user_id: admin.user.id,
    actor_scope_id: admin.user.personal_actor_id,
    action: "CLI_GRANT_PLATFORM_ADMIN",
    target_type: "USER",
    target_id: admin.user.id,
    reason: "Initial staging owner",
    metadata: {},
    ip_address: null,
    created_at: new Date().toISOString(),
  });

  const adminReqAuth = await requirePlatformAdmin(makeReqWithCookie(admin.rawSessionToken), store);
  const issued = await adminIssuePasswordReset(
    adminReqAuth.user,
    { target_phone: "0901000002", verification_note: "Called owner directly" },
    { ip: "127.0.0.1" },
    store
  );
  assert.ok(issued.reset_code.length >= 8);
  assert.equal(store.auditLogs.some((a) => a.action === "ADMIN_ISSUE_PASSWORD_RESET"), true);

  // Expired check (simulate 16 minutes later)
  const futureIso = new Date(Date.now() + 16 * 60 * 1000).toISOString();
  await assert.rejects(
    () =>
      completePasswordReset(
        { phone: "0901000002", reset_code: issued.reset_code, new_password: "NewMemberPass1!" },
        { nowIso: futureIso, ip: "10.0.0.2" },
        store
      ),
    (err: unknown) => err instanceof AuthError && err.code === "INVALID_RESET_CODE"
  );

  // Valid reset succeeds & revokes old member session
  await completePasswordReset(
    { phone: "0901000002", reset_code: issued.reset_code, new_password: "NewMemberPass1!" },
    { ip: "10.0.0.2" },
    store
  );
  await assert.rejects(
    () => requireAuthUser(makeReqWithCookie(member.rawSessionToken), store),
    (err: unknown) => err instanceof AuthError && err.code === "SESSION_EXPIRED" && err.status === 401
  );

  // Reuse of 1-time code fails
  await assert.rejects(
    () =>
      completePasswordReset(
        { phone: "0901000002", reset_code: issued.reset_code, new_password: "AnotherPass1!" },
        { ip: "10.0.0.2" },
        store
      ),
    (err: unknown) => err instanceof AuthError && err.code === "INVALID_RESET_CODE"
  );

  // New password works
  const relogin = await loginWithPassword(
    { phone: "0901000002", password: "NewMemberPass1!" },
    { ip: "10.0.0.2" },
    store
  );
  assert.equal(relogin.user.id, member.user.id);
});

test("dot1-auth: browser draft/cache namespace isolates User A vs User B and preserves drafts on session expiry", () => {
  const storage = makeMemoryStorage();
  const sharedKeys = ["commerce_store", "commerce_orders"];
  storage.setItem("commerce_store", JSON.stringify({ store_name: "Shop A" }));
  storage.setItem(ACTIVE_USER_MARKER_KEY, "usr_A");

  // User A saves draft in namespace hinex_draft:usr_A:actor_A:offer_create
  const keyA = buildDraftStorageKey("usr_A", "actor_A", "offer_create");
  assert.equal(keyA, "hinex_draft:usr_A:actor_A:offer_create");
  writeNamespacedDraft(storage, "usr_A", "actor_A", "offer_create", { name: "Draft A" });

  // Logout clears shared caches but preserves User A's namespaced draft for when A logs back in
  clearSharedCommerceCaches(storage, sharedKeys);
  assert.equal(storage.getItem("commerce_store"), null);
  assert.deepEqual(readNamespacedDraft(storage, "usr_A", "actor_A", "offer_create"), { name: "Draft A" });

  // User B logs in on same browser: cannot see A's draft
  assert.equal(readNamespacedDraft(storage, "usr_B", "actor_B", "offer_create"), null);

  // If shared caches still belonged to A, switching to B clears them automatically
  storage.setItem(ACTIVE_USER_MARKER_KEY, "usr_A");
  storage.setItem("commerce_orders", JSON.stringify([{ id: "ord_A" }]));
  const switched = syncActiveUserCacheBoundary(storage, "usr_B", sharedKeys);
  assert.equal(switched, true);
  assert.equal(storage.getItem("commerce_orders"), null);
  assert.equal(storage.getItem(ACTIVE_USER_MARKER_KEY), "usr_B");
});
