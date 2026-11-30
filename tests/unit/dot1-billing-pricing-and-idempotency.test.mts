import test from "node:test";
import assert from "node:assert/strict";
import { MemoryAuthStore } from "../../lib/server/auth-store.ts";
import { registerUser, resetRateLimiterForTests } from "../../lib/server/auth-service.ts";
import {
  BillingGuardError,
  confirmOrderPaidAndGrantWithClient,
  handleBillingMutation,
  MemoryBillingStore,
  type BillingSqlClient,
  type ServerBillingInvoice,
  type ServerBillingOrder,
  type ServerSubscription,
} from "../../lib/server/billing-guard.ts";

class ConcurrentMockBillingPgDatabase {
  public orders = new Map<string, ServerBillingOrder>();
  public subscriptions = new Map<string, ServerSubscription>();
  public invoices = new Map<string, ServerBillingInvoice>();
  private lockQueue: Promise<void> = Promise.resolve();

  createClient(): BillingSqlClient {
    const db = this;
    let releaseLock: (() => void) | null = null;
    let txOrders = new Map<string, ServerBillingOrder>();
    let txSubs = new Map<string, ServerSubscription>();
    let txInvoices = new Map<string, ServerBillingInvoice>();
    let inTx = false;

    const acquireLock = async () => {
      const prev = db.lockQueue;
      let resolveMine!: () => void;
      db.lockQueue = new Promise<void>((res) => {
        resolveMine = res;
      });
      await prev;
      releaseLock = resolveMine;
    };

    return {
      async query<T extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
        const upper = sql.trim().toUpperCase();
        if (upper === "BEGIN") {
          await acquireLock();
          inTx = true;
          txOrders = new Map([...db.orders.entries()].map(([k, v]) => [k, structuredClone(v)]));
          txSubs = new Map([...db.subscriptions.entries()].map(([k, v]) => [k, structuredClone(v)]));
          txInvoices = new Map([...db.invoices.entries()].map(([k, v]) => [k, structuredClone(v)]));
          return { rows: [] as T[], rowCount: 0 };
        }
        if (upper === "COMMIT") {
          if (inTx) {
            db.orders = txOrders;
            db.subscriptions = txSubs;
            db.invoices = txInvoices;
            inTx = false;
            releaseLock?.();
            releaseLock = null;
          }
          return { rows: [] as T[], rowCount: 0 };
        }
        if (upper === "ROLLBACK") {
          inTx = false;
          releaseLock?.();
          releaseLock = null;
          return { rows: [] as T[], rowCount: 0 };
        }

        await Promise.resolve();

        if (upper.includes("FROM BILLING_ORDERS WHERE ID = $1")) {
          const ord = txOrders.get(String(values[0]));
          return { rows: (ord ? [structuredClone(ord)] : []) as unknown as T[], rowCount: ord ? 1 : 0 };
        }
        if (upper.startsWith("UPDATE BILLING_ORDERS")) {
          const id = String(values[0]);
          const cur = txOrders.get(id)!;
          txOrders.set(id, {
            ...cur,
            payment_status: "PAID",
            paid_at: String(values[1]),
            confirmed_by_admin_id: String(values[2]),
            updated_at: String(values[1]),
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (upper.includes("FROM BILLING_INVOICES WHERE BILLING_ORDER_ID = $1")) {
          const ordId = String(values[0]);
          const inv = [...txInvoices.values()].find((i) => i.billing_order_id === ordId);
          return { rows: (inv ? [structuredClone(inv)] : []) as unknown as T[], rowCount: inv ? 1 : 0 };
        }
        if (upper.includes("FROM SUBSCRIPTIONS WHERE ACTOR_ID = $1")) {
          const sub = txSubs.get(String(values[0]));
          return { rows: (sub ? [structuredClone(sub)] : []) as unknown as T[], rowCount: sub ? 1 : 0 };
        }
        if (upper.startsWith("INSERT INTO SUBSCRIPTIONS")) {
          const actorId = String(values[1]);
          txSubs.set(actorId, {
            id: String(values[0]),
            actor_id: actorId,
            owner_user_id: (values[2] as string | null) ?? null,
            plan_code: String(values[3]),
            billing_cycle: values[4] === "YEARLY" ? "YEARLY" : "MONTHLY",
            status: "ACTIVE",
            addons: JSON.parse(String(values[5])),
            cancel_at_period_end: Boolean(values[6]),
            scheduled_plan_code: (values[7] as string | null) ?? null,
            updated_at: String(values[8]),
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (upper.startsWith("INSERT INTO BILLING_INVOICES")) {
          const orderId = String(values[2]);
          const dup = [...txInvoices.values()].some((i) => i.billing_order_id === orderId);
          if (dup) {
            throw new Error("duplicate key value violates unique constraint idx_billing_invoices_order_id_unique");
          }
          const inv: ServerBillingInvoice = {
            id: String(values[0]),
            actor_id: String(values[1]),
            billing_order_id: orderId,
            invoice_number: String(values[3]),
            amount: Number(values[4]),
            status: "ISSUED",
            issued_at: String(values[5]),
          };
          txInvoices.set(inv.id, inv);
          return { rows: [] as T[], rowCount: 1 };
        }
        return { rows: [] as T[], rowCount: 0 };
      },
    };
  }
}

test("Point 3 updated: BASE_PLAN requires valid billing_period (no legacy 199k/499k fallback), uses GitHub pricing, and blocks ENTERPRISE", async () => {
  resetRateLimiterForTests();
  const authStore = new MemoryAuthStore();
  const billingStore = new MemoryBillingStore();
  const { user } = await registerUser({ phone: "0983000001", password: "Password1!" }, undefined, authStore);

  for (const [planCode, billingPeriod, expectedAmount] of [
    ["STARTER", "MONTHLY", 99_000],
    ["STARTER", "ANNUAL", 990_000],
    ["PRO", "MONTHLY", 249_000],
    ["PRO", "ANNUAL", 2_490_000],
    ["BUSINESS", "MONTHLY", 499_000],
    ["BUSINESS", "ANNUAL", 4_990_000],
  ] as const) {
    const res = await handleBillingMutation(
      user,
      user.personal_actor_id,
      { order_type: "BASE_PLAN", plan_code: planCode, billing_period: billingPeriod, amount: 1 },
      billingStore
    );
    assert.equal("order" in res, true);
    if ("order" in res) {
      assert.equal(res.order.amount, expectedAmount);
      assert.equal(res.order.payment_status, "PENDING");
    }
  }

  for (const planCode of ["STARTER", "PRO", "BUSINESS"] as const) {
    await assert.rejects(
      () =>
        handleBillingMutation(
          user,
          user.personal_actor_id,
          { order_type: "BASE_PLAN", plan_code: planCode, amount: 1 },
          billingStore
        ),
      (err: unknown) =>
        err instanceof BillingGuardError &&
        err.status === 400 &&
        err.code === "BILLING_PERIOD_REQUIRED"
    );
  }

  for (const payload of [
    { order_type: "BASE_PLAN", plan_code: "ENTERPRISE", amount: 1 },
    { order_type: "BASE_PLAN", plan_code: "ENTERPRISE", billing_period: "MONTHLY", amount: 1 },
  ]) {
    await assert.rejects(
      () => handleBillingMutation(user, user.personal_actor_id, payload, billingStore),
      (err: unknown) =>
        err instanceof BillingGuardError &&
        err.status === 400 &&
        err.code === "ENTERPRISE_CONTACT_REQUIRED"
    );
  }

  for (const [addonCode, expectedPrice] of [
    ["EXTRA_STORE", 99_000],
    ["EXTRA_STAFF", 79_000],
    ["CUSTOM_DOMAIN", 149_000],
  ] as const) {
    const res = await handleBillingMutation(
      user,
      user.personal_actor_id,
      { order_type: "ADDON_PURCHASE", addon_code: addonCode, amount: 0 },
      billingStore
    );
    assert.equal("order" in res, true);
    if ("order" in res) {
      assert.equal(res.order.amount, expectedPrice);
    }
  }
});

test("Point 4: concurrent and repeated confirmOrderPaidAndGrantWithClient is idempotent and preserves addons & flags", async () => {
  const mockDb = new ConcurrentMockBillingPgDatabase();
  const actorId = "actor_p4";

  const orderA: ServerBillingOrder = {
    id: "bo_addon_A",
    actor_id: actorId,
    owner_user_id: "user_1",
    order_code: "BIL-A",
    order_type: "ADDON_PURCHASE",
    plan_code: null,
    addon_code: "EXTRA_STORE",
    amount: 99_000,
    payment_status: "PENDING",
    paid_at: null,
    confirmed_by_admin_id: null,
    created_at: "2026-11-20T01:00:00.000Z",
    updated_at: "2026-11-20T01:00:00.000Z",
  };
  const orderB: ServerBillingOrder = {
    id: "bo_addon_B",
    actor_id: actorId,
    owner_user_id: "user_1",
    order_code: "BIL-B",
    order_type: "ADDON_PURCHASE",
    plan_code: null,
    addon_code: "EXTRA_STAFF",
    amount: 79_000,
    payment_status: "PENDING",
    paid_at: null,
    confirmed_by_admin_id: null,
    created_at: "2026-11-20T02:00:00.000Z",
    updated_at: "2026-11-20T02:00:00.000Z",
  };
  mockDb.orders.set(orderA.id, orderA);
  mockDb.orders.set(orderB.id, orderB);

  const [c1, c2] = await Promise.all([
    confirmOrderPaidAndGrantWithClient(mockDb.createClient(), orderA.id, "admin_1", "2026-11-20T01:05:00.000Z"),
    confirmOrderPaidAndGrantWithClient(mockDb.createClient(), orderA.id, "admin_1", "2026-11-20T01:06:00.000Z"),
  ]);
  assert.equal(mockDb.invoices.size, 1);
  assert.equal([c1.idempotent_replay, c2.idempotent_replay].filter((x) => !x).length, 1);
  assert.equal([c1.idempotent_replay, c2.idempotent_replay].filter(Boolean).length, 1);
  assert.equal(c1.invoice.id, c2.invoice.id);
  assert.equal(c1.order.paid_at, c2.order.paid_at);

  const subAfterA = mockDb.subscriptions.get(actorId)!;
  mockDb.subscriptions.set(actorId, {
    ...subAfterA,
    plan_code: "PRO",
    billing_cycle: "YEARLY",
    cancel_at_period_end: true,
    scheduled_plan_code: "STARTER",
  });

  const resB = await confirmOrderPaidAndGrantWithClient(
    mockDb.createClient(),
    orderB.id,
    "admin_1",
    "2026-11-20T02:05:00.000Z"
  );
  assert.equal(resB.idempotent_replay, false);
  assert.equal(mockDb.invoices.size, 2);
  assert.equal(resB.subscription.addons.length, 2);
  assert.equal(resB.subscription.plan_code, "PRO");
  assert.equal(resB.subscription.billing_cycle, "YEARLY");
  assert.equal(resB.subscription.cancel_at_period_end, true);
  assert.equal(resB.subscription.scheduled_plan_code, "STARTER");

  // Replay orderA -> must NOT create a 3rd invoice, must NOT overwrite orderB or flags
  const replayA = await confirmOrderPaidAndGrantWithClient(
    mockDb.createClient(),
    orderA.id,
    "admin_1",
    "2026-11-20T03:00:00.000Z"
  );
  assert.equal(replayA.idempotent_replay, true);
  assert.equal(mockDb.invoices.size, 2);
  assert.equal(replayA.order.paid_at, "2026-11-20T01:05:00.000Z");
  assert.equal(replayA.subscription.addons.length, 2);
  assert.equal(replayA.subscription.cancel_at_period_end, true);
  assert.equal(replayA.subscription.scheduled_plan_code, "STARTER");

  // CANCELLED order fails closed with 409
  mockDb.orders.set("bo_cancelled", {
    ...orderA,
    id: "bo_cancelled",
    order_code: "BIL-C",
    payment_status: "CANCELLED",
  });
  await assert.rejects(
    () =>
      confirmOrderPaidAndGrantWithClient(
        mockDb.createClient(),
        "bo_cancelled",
        "admin_1",
        "2026-11-20T04:00:00.000Z"
      ),
    (err: unknown) => err instanceof BillingGuardError && err.status === 409 && err.code === "BILLING_ORDER_NOT_CONFIRMABLE"
  );
});
