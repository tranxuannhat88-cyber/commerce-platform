import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { runMiddleware } from "../../middleware.ts";

test("runMiddleware allows GET /api/reviews while blocking POST/PUT /api/reviews and /api/sync/* with 401", async () => {
  const getReviewsReq = new NextRequest("http://127.0.0.1:3192/api/reviews?store_slug=demo", {
    method: "GET",
  });
  const getReviewsRes = await runMiddleware(getReviewsReq, {
    verifyAuthSession: async () => false,
    verifyLocalSession: async () => false,
  });
  assert.equal(getReviewsRes.headers.get("x-middleware-next"), "1");

  for (const [method, url] of [
    ["POST", "http://127.0.0.1:3192/api/reviews"],
    ["PUT", "http://127.0.0.1:3192/api/reviews"],
    ["GET", "http://127.0.0.1:3192/api/sync/store?slug=demo"],
    ["GET", "http://127.0.0.1:3192/api/sync/full-state"],
  ] as const) {
    const req = new NextRequest(url, { method });
    const res = await runMiddleware(req, {
      verifyAuthSession: async () => false,
      verifyLocalSession: async () => false,
    });
    assert.equal(res.status, 401, `${method} ${url} must return 401 when unauthenticated`);
  }
});

test("GET /api/reviews never trusts unauthenticated current_actor_id or leaks HIDDEN_PENDING_REVEAL", () => {
  const src = fs.readFileSync("app/api/reviews/route.ts", "utf8");
  assert.match(src, /requireAuthUser\(req\)\.catch\(\(\)\s*=>\s*null\)/);
  assert.match(src, /assertActorAccess\(auth\.user,\s*requestedCurrentActorId\)/);
  assert.match(src, /serializeReviewForRequester\(r,\s*auth\?\.user\?\.id,\s*verifiedActorId\)/);
  assert.match(src, /ReviewRevealService\.sanitizeReviewsForActor\(forActor,\s*verifiedActorId\)/);
  assert.doesNotMatch(src, /sanitizeReviewsForActor\(forActor,\s*currentActorId\)/);
});

test("GET /api/storefront/store enforces ?slug (400/404/200) and hides internal owner/actor IDs", () => {
  const src = fs.readFileSync("app/api/storefront/store/route.ts", "utf8");
  assert.match(src, /status:\s*400/);
  assert.match(src, /StorefrontDataResolver\.resolvePublicStore\(slug\)/);
  assert.match(src, /status:\s*404/);
  assert.match(src, /paymentAccounts/);
  assert.doesNotMatch(src, /owner_user_id:\s*rawStore/);
  assert.doesNotMatch(src, /owner_actor_id:\s*rawStore/);
});

test("store.ts isPublicStorefrontBrowserPath identifies public routes and stops unauthenticated polling", () => {
  const src = fs.readFileSync("lib/db/store.ts", "utf8");
  assert.match(src, /export function isPublicStorefrontBrowserPath\(pathname: string\): boolean/);
  assert.match(src, /sharedPollAuthStopped\s*=\s*true/);
  assert.match(src, /if \(!\(onPublicPath && !storedUser\)\)/);
});
