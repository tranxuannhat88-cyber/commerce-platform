import assert from "node:assert/strict";
import test from "node:test";
import {
  ensureClientActorSession,
  resetClientActorSessionCacheForTests,
  submitOfferOrder,
  submitSellerCommand,
} from "../../lib/client/order-api.ts";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("HINEX_LOCAL_MODE=0: seller with /api/auth/me 200 succeeds even when /api/local/session returns 403", async () => {
  resetClientActorSessionCacheForTests();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  const calls: string[] = [];
  (globalThis as Record<string, unknown>).window = {};
  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/auth/me") return makeJsonResponse(200, { user: { id: "usr_1" } });
    if (url === "/api/local/session") return makeJsonResponse(403, { code: "LOCAL_MODE_DISABLED" });
    if (url === "/api/inventory/restock") {
      return makeJsonResponse(200, { success: true, result: { ok: true }, revision: 2 });
    }
    return makeJsonResponse(404, {});
  }) as typeof fetch;

  try {
    const res = await submitSellerCommand("RESTOCK", "p1", "/api/inventory/restock", { quantity: 1 });
    assert.deepEqual(res.value, { ok: true });
    assert.equal(calls.includes("/api/auth/me"), true);
    assert.equal(calls.includes("/api/local/session"), false);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("HINEX_LOCAL_MODE=0: unauthenticated seller gets AUTH_SESSION_REQUIRED and guest checkout proceeds on 403", async () => {
  resetClientActorSessionCacheForTests();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  let localSessionHits = 0;
  (globalThis as Record<string, unknown>).window = {};
  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/auth/me") return makeJsonResponse(401, { code: "UNAUTHORIZED" });
    if (url === "/api/local/session") {
      localSessionHits += 1;
      return makeJsonResponse(403, { code: "LOCAL_MODE_DISABLED" });
    }
    if (url === "/api/orders/create") {
      return makeJsonResponse(201, { success: true, order: { id: "ord_guest_1" }, revision: 3 });
    }
    return makeJsonResponse(404, {});
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => ensureClientActorSession("seller"),
      (err: unknown) => err instanceof Error && err.message === "AUTH_SESSION_REQUIRED"
    );
    assert.equal(localSessionHits, 1);

    // Subsequent guest checkout skips /api/local/session after localModeUnavailable=true and posts /api/orders/create
    const order = await submitOfferOrder({
      store_id: "store_1",
      items: [{ offer_id: "off_1", quantity: 1 }],
      customer_name: "Guest",
      customer_phone: "0901234567",
      fulfillment_method_type: "DELIVERY",
      payment_method: "COD",
    });
    assert.equal(order.id, "ord_guest_1");
    assert.equal(localSessionHits, 1);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("HINEX_LOCAL_MODE=0: /api/health local_mode_enabled=false skips /api/local/session for both guest checkout and unauth seller", async () => {
  resetClientActorSessionCacheForTests();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  const calls: string[] = [];
  (globalThis as Record<string, unknown>).window = {};
  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/health") return makeJsonResponse(200, { status: "ok", local_mode_enabled: false });
    if (url === "/api/auth/me") return makeJsonResponse(401, { code: "UNAUTHORIZED" });
    if (url === "/api/local/session") return makeJsonResponse(403, { code: "LOCAL_MODE_DISABLED" });
    if (url === "/api/orders/create") {
      return makeJsonResponse(201, { success: true, order: { id: "ord_pg_no_probe" }, revision: 4 });
    }
    return makeJsonResponse(404, {});
  }) as typeof fetch;

  try {
    const order = await submitOfferOrder({
      store_id: "store_pg_1",
      items: [{ offer_id: "off_pg_1", quantity: 1 }],
      customer_name: "Guest PG",
      customer_phone: "0901234567",
      fulfillment_method_type: "DELIVERY",
      payment_method: "COD",
    });
    assert.equal(order.id, "ord_pg_no_probe");
    assert.equal(calls.includes("/api/local/session"), false);

    await assert.rejects(
      () => ensureClientActorSession("seller"),
      (err: unknown) => err instanceof Error && err.message === "AUTH_SESSION_REQUIRED"
    );
    assert.equal(calls.includes("/api/local/session"), false);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("DEC-MUA-08A: submitOfferOrder posts directly to /api/orders/create without probing /api/local/session", async () => {
  resetClientActorSessionCacheForTests();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  const calls: string[] = [];
  (globalThis as Record<string, unknown>).window = {};
  (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/orders/create") {
      return makeJsonResponse(201, { success: true, order: { id: "ord_local_1" }, revision: 5 });
    }
    return makeJsonResponse(404, {});
  }) as typeof fetch;

  try {
    const order = await submitOfferOrder({
      store_id: "store_local_1",
      items: [{ offer_id: "off_local_1", quantity: 1 }],
      customer_name: "Buyer Local",
      customer_phone: "0901234567",
      fulfillment_method_type: "DELIVERY",
      payment_method: "COD",
    }, "usr_local_1");
    assert.equal(order.id, "ord_local_1");
    assert.deepEqual(calls, ["/api/orders/create"]);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).localStorage = prevStorage;
  }
});

test("HINEX_LOCAL_MODE=1: unbootstrapped seller gets LOCAL_SELLER_SESSION_REQUIRED on 401 and succeeds on 200", async () => {
  resetClientActorSessionCacheForTests();
  const prevFetch = globalThis.fetch;

  let localStatus = 401;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/auth/me") return makeJsonResponse(401, { code: "UNAUTHORIZED" });
    if (url === "/api/local/session") return makeJsonResponse(localStatus, { ok: localStatus === 200 });
    return makeJsonResponse(404, {});
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => ensureClientActorSession("seller"),
      (err: unknown) => err instanceof Error && err.message === "LOCAL_SELLER_SESSION_REQUIRED"
    );
    localStatus = 200;
    await ensureClientActorSession("seller");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("syncStoreWithPaymentAccounts assigns store_<actor_id> for new user sending '' or 'store_actor_empty' while blocking 403 STORE_FORBIDDEN on foreign store", async () => {
  const { syncStoreWithPaymentAccounts } = await import("../../lib/server/store-sync-commands.ts");
  const { CommandError } = await import("../../lib/server/order-commands.ts");

  const db = {
    stores: [
      {
        id: "store_actor_empty",
        owner_actor_id: "other_actor",
        organization_id: "other_actor",
        owner_actor_type: "PERSONAL",
        store_name: "Legacy Collision",
        slug: "legacy-collision",
      },
      {
        id: "store_foreign_real",
        owner_actor_id: "foreign_actor",
        organization_id: "foreign_actor",
        owner_actor_type: "PERSONAL",
        store_name: "Foreign Shop",
        slug: "foreign-shop",
      },
    ],
    paymentAccounts: [],
    offers: [],
  };

  const newSeller = { actor_id: "pa_new_123", role: "seller" as const, scope_id: "seller:pa_new_123" };
  const created = syncStoreWithPaymentAccounts(db as any, newSeller, {
    store: { id: "store_actor_empty", store_name: "New Shop", slug: "new-shop-123" },
  });
  assert.equal(created.store.id, "store_pa_new_123");
  assert.equal(created.store.owner_actor_id, "pa_new_123");

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, newSeller, {
        store: { id: "store_foreign_real", store_name: "Hijack", slug: "hijack" },
      }),
    (err: unknown) => err instanceof CommandError && err.code === "STORE_FORBIDDEN" && err.status === 403
  );
});

test("store.ts createEmptyContextStore never emits store_actor_empty and doesStoreBelongToContext isolates personal actors", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync("lib/db/store.ts", "utf8");
  assert.match(src, /const safeId = !actorId \|\| actorId === "actor_empty" \? "" : `store_\$\{actorId\}`;/);
  assert.match(src, /candidate\.owner_actor_id !== ctx\.actor_id &&/);
});

test("no runtime ServerDbManager.getDb() sync calls remain in app/ or lib/ outside db.ts and json fallback", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");

  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx)$/.test(ent.name)) out.push(full);
    }
    return out;
  }

  const files = [...walk("app"), ...walk("lib")].filter((f) => {
    const norm = f.replace(/\\/g, "/");
    return norm !== "lib/server/db.ts" && norm !== "app/api/orders/create/route.ts";
  });

  const violations: string[] = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    if (/ServerDbManager\.(getDb|getStoreBySlug|getOfferBySlug)\s*\(/.test(src)) {
      violations.push(file);
    }
  }
  assert.deepEqual(violations, []);

  const resolverSrc = fs.readFileSync("lib/server/storefront-data-resolver.ts", "utf8");
  assert.match(resolverSrc, /public static async resolvePublicStore\(/);
  assert.match(resolverSrc, /await ServerDbManager\.(getDbAsync|getPublicStoreDbAsync)\(/);
});
