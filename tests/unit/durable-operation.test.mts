import test from "node:test";
import assert from "node:assert/strict";
import { getOrCreateOperation, PendingOperationError, readPendingOperation, resolveOperation } from "../../lib/client/durable-operation.ts";
import { getOperationOrRecover, PreviousOperationRecoveredError } from "../../lib/client/operation-recovery.ts";

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) || null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

test("timeout/reload retry reuses original key, edited payload is blocked, original retry resolves", () => {
  const storage = new MemoryStorage();
  let ids = 0;
  const original = { store_id: "s1", items: [{ offer_id: "o1", quantity: 1 }], customer_name: "A" };
  const first = getOrCreateOperation(storage, "create", "s1", original, () => `op-${++ids}`);
  const retry = getOrCreateOperation(storage, "create", "s1", original, () => `op-${++ids}`);
  assert.equal(retry.operation_id, first.operation_id);
  assert.equal(retry.reused, true);
  assert.throws(() => getOrCreateOperation(storage, "create", "s1", { ...original, customer_name: "B" }, () => `op-${++ids}`), PendingOperationError);
  assert.equal(getOrCreateOperation(storage, "create", "s1", original, () => `op-${++ids}`).operation_id, first.operation_id);
  resolveOperation(storage, first, "COMMITTED");
  assert.equal(storage.getItem(first.storage_key), null);
  const next = getOrCreateOperation(storage, "create", "s1", { ...original, customer_name: "B" }, () => `op-${++ids}`);
  assert.equal(next.operation_id, "op-2");
});

test("definitive rejection clears pending intent, unknown outcome stays pending", () => {
  const storage = new MemoryStorage();
  const op = getOrCreateOperation(storage, "restock", "p1", { quantity: 2 }, () => "restock-1");
  // A network timeout does not call resolveOperation, so key and payload remain available.
  assert.equal(getOrCreateOperation(storage, "restock", "p1", { quantity: 2 }, () => "different").operation_id, op.operation_id);
  resolveOperation(storage, op, "REJECTED");
  assert.equal(storage.getItem(op.storage_key), null);
});

test("after refresh a changed transition/restock/RFQ intent replays the stored payload and key before a new intent", () => {
  for (const [action, scope, original, changed] of [
    ["order-transition", "order-1", { target_status: "CONFIRMED", expected_version: 1 }, { target_status: "PREPARING", expected_version: 2 }],
    ["restock", "product-1:DEFAULT", { product_id: "product-1", quantity: 4 }, { product_id: "product-1", quantity: 8 }],
    ["rfq-accept", "quote-1", { quotation_id: "quote-1" }, { quotation_id: "quote-2" }],
  ] as const) {
    const shared = new Map<string, string>();
    const firstPage = new MemoryStorage(); firstPage.values = shared;
    const first = getOrCreateOperation(firstPage, action, scope, original, () => `${action}-stable-key`);
    const refreshedPage = new MemoryStorage(); refreshedPage.values = shared;
    const pending = readPendingOperation(refreshedPage, action, scope);
    assert(pending && pending.operation_id === first.operation_id);
    assert.deepEqual(pending.payload_snapshot, original);
    const replayed = { ...pending.payload_snapshot as object, client_operation_id: pending.operation_id };
    assert.deepEqual(replayed, { ...original, client_operation_id: first.operation_id });
    resolveOperation(refreshedPage, pending, "COMMITTED");
    const next = getOrCreateOperation(refreshedPage, action, scope, changed, () => `${action}-next-key`);
    assert.equal(next.operation_id, `${action}-next-key`);
  }
});

test("command client replays old snapshot/key, reports recovered prior result, and does not send edited intent", async () => {
  const storage = new MemoryStorage();
  const original = { target_status: "CONFIRMED", expected_version: 1 };
  const edited = { target_status: "PREPARING", expected_version: 2 };
  const pending = getOrCreateOperation(storage, "order-transition", "order-1", original, () => "transition-op-1");
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | null = null;
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: async (_url: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body));
    return { ok: true, status: 200, json: async () => ({ order: { id: "order-1", order_status: "CONFIRMED" }, revision: 42 }) } as Response;
  } });
  try {
    await assert.rejects(getOperationOrRecover(storage, "order-transition", "order-1", "/api/orders/order-1/transition", edited), (error) => error instanceof PreviousOperationRecoveredError && error.code === "PREVIOUS_OPERATION_RECOVERED");
    assert.deepEqual(requestBody, { ...original, client_operation_id: pending.operation_id });
    assert.equal(storage.getItem(pending.storage_key), null);
    const next = await getOperationOrRecover(storage, "order-transition", "order-1", "/api/orders/order-1/transition", edited);
    assert.notEqual(next.operation_id, pending.operation_id);
  } finally {
    Object.defineProperty(globalThis, "fetch", { configurable: true, value: originalFetch });
  }
});

test("expense-create with stable seller scope replays original 100000 payload and throws PreviousOperationRecoveredError before sending 250000", async () => {
  const storage = new MemoryStorage();
  const original = { category: "DELIVERY", amount: 100000, paid_at: "2026-11-18", description: "Chi phi giao hang lan 1" };
  const edited = { category: "DELIVERY", amount: 250000, paid_at: "2026-11-18", description: "Chi phi giao hang da sua" };
  const pending = getOrCreateOperation(storage, "expense-create", "seller", original, () => "expense-op-1");
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | null = null;
  const committedExpense = { id: "exp_1", amount: 100000, category: "DELIVERY", description: "Chi phi giao hang lan 1" };
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: async (_url: string | URL | Request, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        status: 201,
        json: async () => ({ success: true, expense: committedExpense, revision: 50 }),
      } as Response;
    },
  });
  try {
    await assert.rejects(
      getOperationOrRecover(storage, "expense-create", "seller", "/api/finance/expenses", edited),
      (error: any) =>
        error instanceof PreviousOperationRecoveredError &&
        error.code === "PREVIOUS_OPERATION_RECOVERED" &&
        error.result?.expense?.id === "exp_1"
    );
    assert.deepEqual(requestBody, { ...original, client_operation_id: pending.operation_id });
    assert.equal(storage.getItem(pending.storage_key), null);
    const next = await getOperationOrRecover(storage, "expense-create", "seller", "/api/finance/expenses", edited);
    assert.notEqual(next.operation_id, pending.operation_id);
  } finally {
    Object.defineProperty(globalThis, "fetch", { configurable: true, value: originalFetch });
  }
});
