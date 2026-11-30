import test from "node:test";
import assert from "node:assert/strict";
import { CommandError, createExpenseCommand } from "../../lib/server/order-commands.ts";

function makeExpenseDb() {
  return {
    stores: [
      {
        id: "store_1",
        owner_actor_id: "seller_1",
        organization_id: "org_seller_1",
        store_name: "Store 1",
        is_active: true,
      },
    ],
    offers: [],
    products: [],
    orders: [],
    expenses: [] as any[],
    ledger: [] as any[],
    inventoryMovements: [],
    idempotency_records: {} as Record<string, any>,
  };
}

const sellerActor = { actor_id: "seller_1", role: "seller" as const, scope_id: "seller:seller_1" };
const guestActor = { actor_id: "guest_1", role: "guest" as const, scope_id: "guest:guest_1" };

test("createExpenseCommand atomically records expense and DEBIT ledger entry with store organization_id and idempotency", () => {
  const db = makeExpenseDb();

  const res1 = createExpenseCommand(db, sellerActor, {
    client_operation_id: "op_exp_1",
    category: "DELIVERY",
    amount: 350000,
    paid_at: "2026-11-18",
    description: "Thue xe giao hang",
  });

  assert.equal(res1.expense.organization_id, "org_seller_1");
  assert.equal(res1.expense.amount, 350000);
  assert.equal(res1.expense.category, "DELIVERY");
  assert.equal(res1.ledger_entry.organization_id, "org_seller_1");
  assert.equal(res1.ledger_entry.entry_type, "EXPENSE_LOGGED");
  assert.equal(res1.ledger_entry.direction, "DEBIT");
  assert.equal(res1.ledger_entry.amount, 350000);
  assert.equal(res1.ledger_entry.reference_type, "EXPENSE");
  assert.equal(res1.ledger_entry.reference_id, res1.expense.id);
  assert.equal(db.expenses.length, 1);
  assert.equal(db.ledger.length, 1);

  // Replay with same key and payload -> no duplicate
  const res2 = createExpenseCommand(db, sellerActor, {
    client_operation_id: "op_exp_1",
    category: "DELIVERY",
    amount: 350000,
    paid_at: "2026-11-18",
    description: "Thue xe giao hang",
  });
  assert.equal(res2.expense.id, res1.expense.id);
  assert.equal(db.expenses.length, 1);
  assert.equal(db.ledger.length, 1);

  // Mismatch payload with same key -> 409 ERR_IDEMPOTENCY_PAYLOAD_MISMATCH
  assert.throws(
    () =>
      createExpenseCommand(db, sellerActor, {
        client_operation_id: "op_exp_1",
        category: "DELIVERY",
        amount: 400000,
        paid_at: "2026-11-18",
        description: "Thue xe giao hang",
      }),
    (err: any) => err instanceof CommandError && err.code === "ERR_IDEMPOTENCY_PAYLOAD_MISMATCH" && err.status === 409
  );
});

test("createExpenseCommand rejects guest, invalid amount, invalid category, and empty description", () => {
  const db = makeExpenseDb();

  assert.throws(
    () =>
      createExpenseCommand(db, guestActor, {
        client_operation_id: "op_g",
        category: "DELIVERY",
        amount: 10000,
        description: "Test",
      }),
    (err: any) => err instanceof CommandError && err.code === "SELLER_ROLE_REQUIRED" && err.status === 403
  );

  for (const bad of [
    { client_operation_id: "op_1", category: "DELIVERY", amount: 0, description: "Test" },
    { client_operation_id: "op_2", category: "DELIVERY", amount: -100, description: "Test" },
    { client_operation_id: "op_3", category: "DELIVERY", amount: 12.5, description: "Test" },
    { client_operation_id: "op_4", category: "INVALID_CAT" as any, amount: 10000, description: "Test" },
    { client_operation_id: "op_5", category: "DELIVERY", amount: 10000, description: "   " },
  ]) {
    assert.throws(
      () => createExpenseCommand(db, sellerActor, bad as any),
      (err: any) => err instanceof CommandError && err.status === 400
    );
  }
  assert.equal(db.expenses.length, 0);
  assert.equal(db.ledger.length, 0);
});
