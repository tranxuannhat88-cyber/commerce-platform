import test from "node:test";
import assert from "node:assert/strict";
import { createLocalSession, authorizeLocalRequest, localSessionCookie, existingLocalSession, sellerBootstrapAuthorized } from "../../lib/server/local-auth.ts";

process.env.NODE_ENV = "development";
process.env.HINEX_LOCAL_MODE = "1";
process.env.HINEX_LOCAL_AUTH_SECRET = "test-only-secret-32-characters-minimum";
process.env.HINEX_LOCAL_SELLER_ACTOR_ID = "actor_local_seller";
process.env.HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET = "test-only-bootstrap-secret-long-enough";

function request(role: "guest" | "seller", host = "127.0.0.1:3100", origin = `http://${host}`) {
  const session = createLocalSession(role);
  const cookie = localSessionCookie(session, role).split(";")[0];
  return new Request(`http://${host}/api/orders`, {
    method: "POST",
    headers: { host, origin, cookie, "x-local-actor": "attacker" },
  });
}

test("guest local session may create but cannot use seller operations", () => {
  assert.equal(authorizeLocalRequest(request("guest"), "guest").ok, true);
  assert.equal(authorizeLocalRequest(request("guest"), "seller").ok, false);
});

test("signed seller identity is server-owned and cross-origin requests are rejected", () => {
  const seller = request("seller");
  const result = authorizeLocalRequest(seller, "seller");
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.actor_id, "actor_local_seller");
  assert.equal(authorizeLocalRequest(request("seller", "127.0.0.1:3100", "http://evil.example"), "seller").ok, false);
});

test("non-loopback host and missing local mode fail closed", () => {
  const sellerRequest = request("seller");
  assert.equal(authorizeLocalRequest(request("seller", "example.com:3100", "http://example.com:3100"), "seller").ok, false);
  process.env.HINEX_LOCAL_MODE = "0";
  assert.equal(authorizeLocalRequest(sellerRequest, "seller").ok, false);
  process.env.HINEX_LOCAL_MODE = "1";
});
test("guest cookie keeps its scope across session reuse and seller bootstrap needs secret", () => {
  const guest = createLocalSession("guest");
  const req = new Request("http://127.0.0.1:3100/api/local/session", { headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100", cookie: localSessionCookie(guest, "guest").split(";")[0] } });
  assert.equal(existingLocalSession(req, "guest"), guest);
  const good = new Request(req.url, { headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100", "x-local-seller-bootstrap": process.env.HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET! } });
  const bad = new Request(req.url, { headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100", "x-local-seller-bootstrap": "wrong" } });
  assert.equal(sellerBootstrapAuthorized(good), true);
  assert.equal(sellerBootstrapAuthorized(bad), false);
});

test("same-origin authenticated reads work without Origin but unsafe writes still require it", () => {
  const seller = createLocalSession("seller");
  const cookie = localSessionCookie(seller, "seller").split(";")[0];
  const read = new Request("http://127.0.0.1:3100/api/sync/orders", { method: "GET", headers: { host: "127.0.0.1:3100", cookie, "sec-fetch-site": "same-origin" } });
  const write = new Request("http://127.0.0.1:3100/api/sync/offers", { method: "POST", headers: { host: "127.0.0.1:3100", cookie, "sec-fetch-site": "same-origin" } });
  assert.equal(authorizeLocalRequest(read, "seller").ok, true);
  assert.equal(authorizeLocalRequest(write, "seller").ok, false);
});
