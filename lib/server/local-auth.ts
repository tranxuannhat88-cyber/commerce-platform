import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type LocalRole = "guest" | "seller";
export type LocalAuthResult = { ok: true; actor_id: string; role: LocalRole; scope_id: string } | { ok: false; status: 401 | 403; error: string };
type SessionPayload = { sub: string; role: LocalRole; scope: string; exp: number };
const cookieName = (role: LocalRole) => role === "seller" ? "hinex_local_seller" : "hinex_local_guest";

function secret() {
  const value = process.env.HINEX_LOCAL_AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("LOCAL_AUTH_NOT_CONFIGURED");
  return value;
}
function sign(body: string) { return createHmac("sha256", secret()).update(body).digest("base64url"); }
function isLocalHost(host: string | null) {
  if (!host) return false;
  try { const url = new URL(`http://${host}`); return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.host === host; }
  catch { return false; }
}
function readToken(request: Request, role: LocalRole) {
  const name = cookieName(role);
  return (request.headers.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || null;
}
function decodeSession(token: string | null): SessionPayload | null {
  if (!token) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra) return null;
  let expected: string;
  try { expected = sign(body); } catch { return null; }
  const a = Buffer.from(expected); const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload.sub || !payload.scope || !["guest", "seller"].includes(payload.role) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (payload.role === "seller" && payload.sub !== process.env.HINEX_LOCAL_SELLER_ACTOR_ID) return null;
    return payload;
  } catch { return null; }
}

export function canIssueLocalSession(request: Request) {
  if (process.env.NODE_ENV !== "development" || process.env.HINEX_LOCAL_MODE !== "1") return false;
  const url = new URL(request.url); const host = request.headers.get("host"); const origin = request.headers.get("origin");
  if (!isLocalHost(host) || !isLocalHost(url.host) || !origin) return false;
  try { const parsed = new URL(origin); return parsed.protocol === "http:" && parsed.host === host && request.headers.get("sec-fetch-site") !== "cross-site"; }
  catch { return false; }
}

export function sellerBootstrapAuthorized(request: Request) {
  const expected = process.env.HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET;
  const received = request.headers.get("x-local-seller-bootstrap");
  if (!expected || !received) return false;
  const a = Buffer.from(expected); const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createLocalSession(role: LocalRole) {
  if (process.env.NODE_ENV !== "development" || process.env.HINEX_LOCAL_MODE !== "1") throw new Error("LOCAL_SESSION_DISABLED");
  const actor = role === "seller" ? process.env.HINEX_LOCAL_SELLER_ACTOR_ID : `guest_${randomUUID()}`;
  if (!actor) throw new Error("LOCAL_SELLER_NOT_CONFIGURED");
  const payload: SessionPayload = { sub: actor, role, scope: role === "seller" ? `seller:${actor}` : `guest:${randomUUID()}`, exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function localSessionCookie(token: string, role: LocalRole) { return `${cookieName(role)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800`; }
export function existingLocalSession(request: Request, role: LocalRole) {
  const token = readToken(request, role); return decodeSession(token)?.role === role ? token : null;
}

export function authorizeLocalRequest(request: Request, requiredRole: LocalRole): LocalAuthResult {
  if (process.env.NODE_ENV !== "development" || process.env.HINEX_LOCAL_MODE !== "1") return { ok: false, status: 403, error: "LOCAL_MODE_DISABLED" };
  const url = new URL(request.url); const host = request.headers.get("host");
  if (!isLocalHost(host) || !isLocalHost(url.host)) return { ok: false, status: 403, error: "LOCAL_LOOPBACK_ONLY" };
  const origin = request.headers.get("origin");
  const safeRead = ["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
  if (request.headers.get("sec-fetch-site") === "cross-site") return { ok: false, status: 403, error: "CROSS_ORIGIN_BLOCKED" };
  if (!origin && !safeRead) return { ok: false, status: 403, error: "ORIGIN_REQUIRED" };
  if (origin) {
    try { const parsed = new URL(origin); if (parsed.protocol !== "http:" || parsed.host !== host) return { ok: false, status: 403, error: "CROSS_ORIGIN_BLOCKED" }; }
    catch { return { ok: false, status: 403, error: "INVALID_ORIGIN" }; }
  }
  const payload = decodeSession(readToken(request, requiredRole));
  if (!payload) {
    const otherRole = requiredRole === "seller" ? "guest" : "seller";
    if (decodeSession(readToken(request, otherRole))) return { ok: false, status: 403, error: requiredRole === "seller" ? "SELLER_ROLE_REQUIRED" : "GUEST_ROLE_REQUIRED" };
    return { ok: false, status: 401, error: "LOCAL_SESSION_REQUIRED" };
  }
  if (payload.role !== requiredRole) return { ok: false, status: 403, error: requiredRole === "seller" ? "SELLER_ROLE_REQUIRED" : "GUEST_ROLE_REQUIRED" };
  return { ok: true, actor_id: payload.sub, role: payload.role, scope_id: payload.scope };
}
