import test from "node:test";
import assert from "node:assert/strict";
import { MemoryAuthStore } from "../../lib/server/auth-store.ts";
import {
  registerUser,
  resetRateLimiterForTests,
} from "../../lib/server/auth-service.ts";
import { authorizeApiActor } from "../../lib/server/api-auth.ts";
import {
  assertNoBillingPayloadTampering,
  BillingGuardError,
  handleBillingMutation,
  MemoryBillingStore,
} from "../../lib/server/billing-guard.ts";
import {
  PgConcurrencyError,
  reserveAndCreateOrderWithClient,
  type SqlTxClient,
} from "../../lib/server/pg-db-adapter.ts";

function makeSessionReq(token: string | null, method = "POST"): Request {
  const headers = new Headers({ host: "127.0.0.1:3000" });
  if (method !== "GET") {
    headers.set("origin", "http://127.0.0.1:3000");
  }
  if (token) {
    headers.set("cookie", `hinex_auth_session=${encodeURIComponent(token)}`);
  }
  return new Request("http://127.0.0.1:3000/api/sync/store", { method, headers });
}

/**
 * Simulates PostgreSQL row-level `FOR UPDATE` locking + transaction BEGIN/COMMIT/ROLLBACK
 * so concurrent `Promise.all` calls serialize on the locked product row identically to Postgres.
 */
class ConcurrentMockPgDatabase {
  public products = new Map<
    string,
    { id: string; store_id: string; stock_on_hand: number; stock_reserved: number; stock_available: number }
  >();
  public orders: Array<Record<string, unknown>> = [];
  public idempotencyRecords = new Map<string, { request_hash: string; response_payload: unknown }>();
  private lockQueue: Promise<void> = Promise.resolve();

  createClient(): SqlTxClient {
    const db = this;
    let releaseLock: (() => void) | null = null;
    let pendingProducts = new Map(
      [...db.products.entries()].map(([k, v]) => [k, { ...v }])
    );
    let pendingOrders: Array<Record<string, unknown>> = [];
    let pendingIdem = new Map(db.idempotencyRecords);
    let inTx = false;

    const acquireLock = async () => {
      let prev = db.lockQueue;
      let resolveMine!: () => void;
      db.lockQueue = new Promise<void>((res) => {
        resolveMine = res;
      });
      await prev;
      releaseLock = resolveMine;
    };

    return {
      async query<T extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
        const trimmed = sql.trim().toUpperCase();
        if (trimmed === "BEGIN") {
          await acquireLock();
          inTx = true;
          pendingProducts = new Map(
            [...db.products.entries()].map(([k, v]) => [k, { ...v }])
          );
          pendingOrders = [];
          pendingIdem = new Map(db.idempotencyRecords);
          return { rows: [] as T[], rowCount: 0 };
        }
        if (trimmed === "COMMIT") {
          if (inTx) {
            db.products = pendingProducts;
            db.orders.push(...pendingOrders);
            db.idempotencyRecords = pendingIdem;
            inTx = false;
            releaseLock?.();
            releaseLock = null;
          }
          return { rows: [] as T[], rowCount: 0 };
        }
        if (trimmed === "ROLLBACK") {
          inTx = false;
          releaseLock?.();
          releaseLock = null;
          return { rows: [] as T[], rowCount: 0 };
        }

        // Yield microtask to exercise concurrent interleaving
        await Promise.resolve();

        if (trimmed.includes("FROM IDEMPOTENCY_RECORDS")) {
          const key = `${values[0]}::${values[1]}`;
          const rec = pendingIdem.get(key);
          return { rows: (rec ? [rec] : []) as unknown as T[], rowCount: rec ? 1 : 0 };
        }
        if (trimmed.includes("FROM PRODUCTS")) {
          const prod = pendingProducts.get(String(values[0]));
          if (!prod || prod.store_id !== String(values[1])) {
            return { rows: [] as T[], rowCount: 0 };
          }
          return { rows: [{ ...prod }] as unknown as T[], rowCount: 1 };
        }
        if (trimmed.startsWith("UPDATE PRODUCTS")) {
          const id = String(values[0]);
          const nextReserved = Number(values[1]);
          const nextAvailable = Number(values[2]);
          const cur = pendingProducts.get(id)!;
          if (cur.stock_on_hand - nextReserved < 0 || nextAvailable < 0) {
            throw new Error("CHECK constraint products_stock_3a_check violated");
          }
          pendingProducts.set(id, {
            ...cur,
            stock_reserved: nextReserved,
            stock_available: nextAvailable,
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (trimmed.startsWith("INSERT INTO ORDERS")) {
          pendingOrders.push({ id: values[0], order_number: values[1], store_id: values[2] });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (trimmed.startsWith("INSERT INTO IDEMPOTENCY_RECORDS")) {
          const key = `${values[1]}::${values[2]}`;
          pendingIdem.set(key, {
            request_hash: String(values[3]),
            response_payload: JSON.parse(String(values[4])),
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        return { rows: [] as T[], rowCount: 0 };
      },
    };
  }
}

test("dot1-1C: cross-account API actor access is blocked with 403 and unauthenticated with 401", async () => {
  resetRateLimiterForTests();
  const authStore = new MemoryAuthStore();
  const userA = await registerUser({ phone: "0981000001", password: "PasswordA1!" }, undefined, authStore);
  const userB = await registerUser({ phone: "0981000002", password: "PasswordB1!" }, undefined, authStore);

  // Unauthenticated without local QA mode -> 401
  const prevLocalMode = process.env.HINEX_LOCAL_MODE;
  process.env.HINEX_LOCAL_MODE = "0";
  try {
    const unauth = await authorizeApiActor(makeSessionReq(null), "seller", userA.user.personal_actor_id, authStore);
    assert.equal(unauth.ok, false);
    if (!unauth.ok) assert.equal(unauth.status, 401);

    // User A accessing User B's actor_id -> 403
    const cross = await authorizeApiActor(
      makeSessionReq(userA.rawSessionToken),
      "seller",
      userB.user.personal_actor_id,
      authStore
    );
    assert.equal(cross.ok, false);
    if (!cross.ok) {
      assert.equal(cross.status, 403);
      assert.equal(cross.error, "FORBIDDEN_ACTOR_ACCESS");
    }

    // User A accessing own actor_id -> 200 ok
    const own = await authorizeApiActor(
      makeSessionReq(userA.rawSessionToken),
      "seller",
      userA.user.personal_actor_id,
      authStore
    );
    assert.equal(own.ok, true);
    if (own.ok) assert.equal(own.actor_id, userA.user.personal_actor_id);
  } finally {
    process.env.HINEX_LOCAL_MODE = prevLocalMode;
  }
});

test("dot1-1C: regular user cannot self-grant PAID, subscription, invoice, or Add-on (403); only PLATFORM_ADMIN can", async () => {
  resetRateLimiterForTests();
  const authStore = new MemoryAuthStore();
  const billingStore = new MemoryBillingStore();

  const regular = await registerUser({ phone: "0982000001", password: "UserPass1!" }, undefined, authStore);
  const adminReg = await registerUser({ phone: "0982000002", password: "AdminPass1!" }, undefined, authStore);
  const adminUser = { ...adminReg.user, platform_role: "PLATFORM_ADMIN" as const };

  // Regular user creates valid PENDING request (server ignores client amount=1 and enforces 249_000)
  const pendingRes = await handleBillingMutation(
    regular.user,
    regular.user.personal_actor_id,
    { order_type: "BASE_PLAN", plan_code: "PRO", billing_period: "MONTHLY", amount: 1 },
    billingStore
  );
  assert.equal("order" in pendingRes, true);
  if ("order" in pendingRes) {
    assert.equal(pendingRes.order.payment_status, "PENDING");
    assert.equal(pendingRes.order.amount, 249_000);

    // Regular user attempts to mark PAID, grant addon, or tamper via sync payload -> 403 & DB unchanged
    for (const badPayload of [
      { action: "CONFIRM_PAID", billing_order_id: pendingRes.order.id },
      { action: "GRANT_ADDON", addon_code: "EXTRA_STORE" },
      { order_type: "BASE_PLAN", plan_code: "PRO", payment_status: "PAID" },
      { order_type: "BASE_PLAN", plan_code: "PRO", subscription: { plan_code: "ENTERPRISE" } },
      { order_type: "BASE_PLAN", plan_code: "PRO", addons: [{ code: "EXTRA_STORE" }] },
    ]) {
      await assert.rejects(
        () => handleBillingMutation(regular.user, regular.user.personal_actor_id, badPayload, billingStore),
        (err: unknown) => err instanceof BillingGuardError && err.status === 403 && err.code === "FORBIDDEN_BILLING_WRITE"
      );
    }

    assert.throws(
      () => assertNoBillingPayloadTampering({ store: {}, subscriptions: [{ plan_code: "PRO" }] }, false),
      (err: unknown) => err instanceof BillingGuardError && err.status === 403
    );

    const stateBeforeAdmin = await billingStore.getActorBillingState(regular.user.personal_actor_id);
    assert.equal(stateBeforeAdmin.subscription, null);
    assert.equal(stateBeforeAdmin.invoices.length, 0);
    assert.equal(stateBeforeAdmin.orders[0].payment_status, "PENDING");

    // PLATFORM_ADMIN confirms PAID -> order PAID, invoice issued, subscription PRO ACTIVE
    const confirmed = await handleBillingMutation(
      adminUser,
      regular.user.personal_actor_id,
      { action: "CONFIRM_PAID", billing_order_id: pendingRes.order.id },
      billingStore
    );
    assert.equal("invoice" in confirmed, true);
    const stateAfterAdmin = await billingStore.getActorBillingState(regular.user.personal_actor_id);
    assert.equal(stateAfterAdmin.orders[0].payment_status, "PAID");
    assert.equal(stateAfterAdmin.subscription?.plan_code, "PRO");
    assert.equal(stateAfterAdmin.invoices.length, 1);
  }
});

test("dot1-1C: concurrent stock contention (stock=1, 2 simultaneous buyers) allows exactly 1 order and rejects 1 with 409; retry is idempotent", async () => {
  const mockDb = new ConcurrentMockPgDatabase();
  mockDb.products.set("prod_1", {
    id: "prod_1",
    store_id: "store_1",
    stock_on_hand: 1,
    stock_reserved: 0,
    stock_available: 1,
  });

  const c1 = mockDb.createClient();
  const c2 = mockDb.createClient();

  const [r1, r2] = await Promise.allSettled([
    reserveAndCreateOrderWithClient(c1, {
      actor_scope: "guest:buyer1",
      idempotency_key: "idem_buyer_1",
      store_id: "store_1",
      organization_id: "org_1",
      customer_name: "Buyer 1",
      customer_phone: "0901111111",
      lines: [{ product_id: "prod_1", quantity: 1, unit_price: 50_000 }],
    }),
    reserveAndCreateOrderWithClient(c2, {
      actor_scope: "guest:buyer2",
      idempotency_key: "idem_buyer_2",
      store_id: "store_1",
      organization_id: "org_1",
      customer_name: "Buyer 2",
      customer_phone: "0902222222",
      lines: [{ product_id: "prod_1", quantity: 1, unit_price: 50_000 }],
    }),
  ]);

  const fulfilled = [r1, r2].filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof reserveAndCreateOrderWithClient>>> => r.status === "fulfilled");
  const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === "rejected");

  assert.equal(fulfilled.length, 1, "Exactly one concurrent buyer must succeed");
  assert.equal(rejected.length, 1, "Exactly one concurrent buyer must fail");
  assert.ok(rejected[0].reason instanceof PgConcurrencyError);
  assert.equal((rejected[0].reason as PgConcurrencyError).code, "OUT_OF_STOCK");
  assert.equal((rejected[0].reason as PgConcurrencyError).status, 409);

  // Condition 3A stock invariants hold strictly
  const finalProd = mockDb.products.get("prod_1")!;
  assert.equal(finalProd.stock_on_hand, 1);
  assert.equal(finalProd.stock_reserved, 1);
  assert.equal(finalProd.stock_available, 0);
  assert.equal(mockDb.orders.length, 1);

  // Idempotent retry by the winning buyer returns original order without double-reserving
  const winnerIdx = r1.status === "fulfilled" ? 1 : 2;
  const replay = await reserveAndCreateOrderWithClient(mockDb.createClient(), {
    actor_scope: `guest:buyer${winnerIdx}`,
    idempotency_key: `idem_buyer_${winnerIdx}`,
    store_id: "store_1",
    organization_id: "org_1",
    customer_name: `Buyer ${winnerIdx}`,
    customer_phone: winnerIdx === 1 ? "0901111111" : "0902222222",
    lines: [{ product_id: "prod_1", quantity: 1, unit_price: 50_000 }],
  });
  assert.equal(replay.idempotent_replay, true);
  assert.equal(replay.order_id, fulfilled[0].value.order_id);
  assert.equal(mockDb.orders.length, 1);
});
