import test from "node:test";
import assert from "node:assert/strict";
import { transitionOrder, CommandError } from "../../lib/server/order-commands.ts";

function fixture(method = "STORE_PICKUP", status = "PREPARING") {
  return {
    stores: [{ id: "store-test", organization_id: "org-test", owner_actor_id: "seller-test" }],
    products: [{ id: "p1", organization_id: "org-test", store_id: "store-test", warehouse_id: "wh1", inventory_tracking: true, on_hand_quantity: 10, reserved_quantity: 2, available_quantity: 8 }],
    orders: [{ id: "o1", organization_id: "org-test", store_id: "store-test", order_number: "L1", order_status: status, version: 3, fulfillment_snapshot: { method_type: method }, items: [{ id: "i1", order_id: "o1", offer_type: "PRODUCT", item_name: "P1", unit_price: 1, cost_price: 0, quantity: 2, total_price: 2, metadata: { product_id: "p1", warehouse_id: "wh1", inventory_tracking: true } }], metadata: {} }],
    inventoryMovements: [], idempotency_records: {}, ledger: [],
  };
}
const seller = { actor_id: "seller-test", role: "seller", scope_id: "seller:seller-test" };

test("seller must confirm NEW before PREPARING", () => {
  const db = fixture("DELIVERY", "NEW");
  assert.throws(() => transitionOrder(db, seller, { order_id: "o1", target_status: "PREPARING", expected_version: 3, client_operation_id: "op" }), (e) => e instanceof CommandError && e.code === "INVALID_TRANSITION");
  assert.equal(db.orders[0].order_status, "NEW");
});

test("pickup handover completes and deducts stock once even with a new operation key", () => {
  const db = fixture();
  const input = { order_id: "o1", target_status: "COMPLETED", expected_version: 3, client_operation_id: "op1" };
  const first = transitionOrder(db, seller, input);
  assert.equal(first.order_status, "COMPLETED");
  assert.equal(db.products[0].on_hand_quantity, 8);
  assert.equal(db.products[0].reserved_quantity, 0);
  const replay = transitionOrder(db, seller, { ...input, client_operation_id: "op2" });
  assert.equal(replay.order_status, "COMPLETED");
  assert.equal(db.products[0].on_hand_quantity, 8);
  assert.equal(db.inventoryMovements.filter((item) => item.movement_type === "SALE").length, 1);
  const sale = db.inventoryMovements.find((item) => item.movement_type === "SALE");
  assert.deepEqual([sale?.available_before, sale?.available_after, sale?.on_hand_before, sale?.on_hand_after, sale?.reserved_before, sale?.reserved_after], [8, 8, 10, 8, 2, 0]);
});

test("delivery deducts at carrier handover and completion does not deduct again", () => {
  const db = fixture("DELIVERY", "PREPARING");
  transitionOrder(db, seller, { order_id: "o1", target_status: "DELIVERING", expected_version: 3, client_operation_id: "ship" });
  assert.equal(db.products[0].on_hand_quantity, 8);
  assert.equal(db.products[0].reserved_quantity, 0);
  assert.equal(db.products[0].available_quantity, 8);
  assert.equal(db.inventoryMovements.filter((item) => item.movement_type === "SALE").length, 1);
  transitionOrder(db, seller, { order_id: "o1", target_status: "COMPLETED", expected_version: 4, client_operation_id: "complete" });
  assert.equal(db.products[0].on_hand_quantity, 8);
  assert.equal(db.inventoryMovements.filter((item) => item.movement_type === "SALE").length, 1);
});

test("cancel while DELIVERING is blocked and cannot restore stock", () => {
  const db = fixture("DELIVERY", "DELIVERING");
  assert.throws(() => transitionOrder(db, seller, { order_id: "o1", target_status: "CANCELLED", expected_version: 3, client_operation_id: "cancel" }), (e) => e instanceof CommandError && e.code === "INVALID_TRANSITION");
  assert.equal(db.products[0].on_hand_quantity, 10);
  assert.equal(db.products[0].reserved_quantity, 2);
});

test("pre-shipment cancellation releases reservation but never increases on-hand", () => {
  const db = fixture("DELIVERY", "CONFIRMED");
  transitionOrder(db, seller, { order_id: "o1", target_status: "CANCELLED", expected_version: 3, client_operation_id: "cancel" });
  assert.equal(db.products[0].on_hand_quantity, 10);
  assert.equal(db.products[0].reserved_quantity, 0);
  const release = db.inventoryMovements.find((item) => item.movement_type === "RESERVATION_RELEASE");
  assert.deepEqual([release?.available_before, release?.available_after, release?.on_hand_before, release?.on_hand_after], [8, 10, 10, 10]);
});

test("cancellation aggregates repeated stock lines into one release event", () => {
  const db = fixture("DELIVERY", "CONFIRMED");
  db.products[0].reserved_quantity = 3;
  db.products[0].available_quantity = 7;
  db.orders[0].items.push({ ...db.orders[0].items[0], id: "i2", quantity: 1, total_price: 1 });
  transitionOrder(db, seller, { order_id: "o1", target_status: "CANCELLED", expected_version: 3, client_operation_id: "cancel-duplicate-lines" });
  const releases = db.inventoryMovements.filter((movement) => movement.movement_type === "RESERVATION_RELEASE");
  assert.equal(releases.length, 1);
  assert.equal(releases[0].quantity, 3);
  assert.equal(new Set(releases.map((movement) => movement.business_event_key)).size, 1);
  assert.equal(db.products[0].on_hand_quantity, 10);
  assert.equal(db.products[0].reserved_quantity, 0);
});

test("service order completes after preparing without a fake delivery or stock mutation", () => {
  const db = fixture("ON_SITE_SERVICE", "PREPARING");
  db.orders[0].has_physical_items = false;
  db.orders[0].items = [{ id: "i-service", order_id: "o1", offer_type: "SERVICE", item_name: "Service", unit_price: 1, cost_price: 0, quantity: 1, total_price: 1, metadata: { inventory_tracking: false } }];
  const result = transitionOrder(db, seller, { order_id: "o1", target_status: "COMPLETED", expected_version: 3, client_operation_id: "service-complete" });
  assert.equal(result.order_status, "COMPLETED");
  assert.equal(result.shipping_status, "NOT_REQUIRED");
  assert.equal(db.products[0].reserved_quantity, 2);
  assert.equal(db.inventoryMovements.length, 0);
});
