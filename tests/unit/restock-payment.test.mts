import test from "node:test";
import assert from "node:assert/strict";
import { CommandError, recordPayment, restockProduct } from "../../lib/server/order-commands.ts";

function fixture(status = "NEW") {
  return {
    stores: [{ id: "s1", organization_id: "org1", owner_actor_id: "seller1" }], offers: [], products: [{ id: "p1", organization_id: "org1", store_id: "s1", warehouse_id: "w1", inventory_tracking: true, on_hand_quantity: 5, reserved_quantity: 1, available_quantity: 4 }],
    orders: [{ id: "o1", order_number: "n1", organization_id: "org1", store_id: "s1", total_amount: 100, payment_status: "UNPAID", order_status: status, version: 1, metadata: { created_by_scope_id: "guest:g1" }, items: [] }],
    ledger: [], inventoryMovements: [], idempotency_records: {}, quotations: [],
  };
}
const seller = { actor_id: "seller1", role: "seller" as const, scope_id: "seller:seller1" };
const guest = { actor_id: "g1", role: "guest" as const, scope_id: "guest:g1" };

test("restock operation retry with same key/payload mutates stock once", () => {
  const db = fixture();
  const input = { product_id: "p1", quantity: 4, client_operation_id: "restock-1" };
  assert.deepEqual(restockProduct(db, seller, input), restockProduct(db, seller, input));
  assert.equal(db.products[0].on_hand_quantity, 9);
  assert.equal(db.inventoryMovements.length, 1);
  assert.deepEqual([db.inventoryMovements[0].available_before, db.inventoryMovements[0].available_after, db.inventoryMovements[0].on_hand_before, db.inventoryMovements[0].on_hand_after], [4, 8, 5, 9]);
});

test("seller cannot restock another seller product", () => {
  const db = fixture();
  db.stores[0].owner_actor_id = "foreign-seller";
  assert.throws(() => restockProduct(db, seller, { product_id: "p1", quantity: 1, client_operation_id: "foreign-restock" }), (error) => error instanceof CommandError && error.code === "PRODUCT_FORBIDDEN");
  assert.equal(db.products[0].on_hand_quantity, 5);
});

test("variant restock recomputes variant and parent availability counters", () => {
  const db = fixture();
  db.products[0].variants = [
    { id: "v1", inventory_tracking: true, on_hand_quantity: 5, reserved_quantity: 2, available_quantity: 3 },
    { id: "v2", inventory_tracking: true, on_hand_quantity: 4, reserved_quantity: 1, available_quantity: 3 },
  ];
  db.products[0].on_hand_quantity = 9;
  db.products[0].reserved_quantity = 3;
  db.products[0].available_quantity = 6;
  restockProduct(db, seller, { product_id: "p1", product_variant_id: "v1", quantity: 2, client_operation_id: "variant-restock" });
  assert.deepEqual([db.products[0].variants[0].on_hand_quantity, db.products[0].variants[0].reserved_quantity, db.products[0].variants[0].available_quantity], [7, 2, 5]);
  assert.deepEqual([db.products[0].on_hand_quantity, db.products[0].reserved_quantity, db.products[0].available_quantity], [11, 3, 8]);
});

test("payment changes payment only, preserves order status and deduplicates provider reference", () => {
  const db = fixture("CANCELLED");
  assert.throws(() => recordPayment(db, guest, { order_id: "o1", amount: 100, provider_reference: "guest-ref", payment_method: "COD", client_operation_id: "guest-pay", is_simulation: true }), (error) => error instanceof CommandError && error.code === "SELLER_ROLE_REQUIRED");
  const result = recordPayment(db, seller, { order_id: "o1", amount: 100, provider_reference: "payref-1", payment_method: "COD", client_operation_id: "pay-1", is_simulation: true });
  assert.equal(result.order.order_status, "CANCELLED");
  assert.equal(result.order.payment_status, "PAID");
  assert.equal(result.reconciliation_required, true);
  assert.equal(db.orders[0].metadata.payment_reconciliation_required, true);
  assert.equal(db.ledger.length, 1);
  const duplicate = recordPayment(db, seller, { order_id: "o1", amount: 100, provider_reference: "payref-1", payment_method: "COD", client_operation_id: "pay-2", is_simulation: true });
  assert.equal(duplicate.order.order_status, "CANCELLED");
  assert.equal(db.ledger.length, 1);
  assert.throws(() => recordPayment(db, seller, { order_id: "o1", amount: 100, provider_reference: "different-ref", payment_method: "COD", client_operation_id: "pay-3", is_simulation: true }), (error) => error instanceof CommandError && error.code === "ALREADY_PAID");
});

test("seller can use local Test Pay only for own store order", () => {
  const db = fixture();
  const input = { order_id: "o1", amount: 100, provider_reference: "seller-ref", payment_method: "COD" as const, client_operation_id: "seller-pay", is_simulation: true };
  assert.equal(recordPayment(db, seller, input).order.payment_status, "PAID");
  db.stores[0].owner_actor_id = "foreign-seller";
  assert.throws(() => recordPayment(db, seller, { ...input, provider_reference: "seller-ref-2", client_operation_id: "seller-pay-2" }), (error) => error instanceof CommandError && error.code === "ORDER_FORBIDDEN");
});

test("payment mismatch is rejected and cannot write ledger", () => {
  const db = fixture();
  assert.throws(() => recordPayment(db, seller, { order_id: "o1", amount: 99, provider_reference: "payref-2", payment_method: "COD", client_operation_id: "pay-3", is_simulation: true }), (error) => error instanceof CommandError && error.code === "INVALID_AMOUNT");
  assert.equal(db.ledger.length, 0);
});
