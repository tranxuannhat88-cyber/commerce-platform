import test from "node:test";
import assert from "node:assert/strict";
import { createOfferOrder, CommandError } from "../../lib/server/order-commands.ts";

function fixture() {
  return {
    stores: [{ id: "store-test", organization_id: "org-test", owner_actor_id: "seller-test", slug: "test", shipping_settings: { shipping_enabled: true, enable_store_pickup: true, default_fixed_fee: 20 } }],
    offers: [
      { id: "offer-single", organization_id: "org-test", store_id: "store-test", offer_type: "PRODUCT", status: "ACTIVE", inventory_tracking: true, product_id: "p-single", name: "Single", price: 100 },
      { id: "offer-variant", organization_id: "org-test", store_id: "store-test", offer_type: "PRODUCT", status: "ACTIVE", inventory_tracking: true, product_id: "p-variant", name: "Variant", price: 150, variants: [{ id: "ov-a", product_variant_id: "pv-a", name: "A", price: 150 }] },
      { id: "offer-service", organization_id: "org-test", store_id: "store-test", offer_type: "SERVICE", status: "ACTIVE", inventory_tracking: false, name: "Service", price: 200 },
    ],
    products: [
      { id: "p-single", organization_id: "org-test", store_id: "store-test", warehouse_id: "wh-default", name: "Single", inventory_tracking: true, on_hand_quantity: 5, reserved_quantity: 0 },
      { id: "p-variant", organization_id: "org-test", store_id: "store-test", warehouse_id: "wh-default", name: "Variant", inventory_tracking: true, on_hand_quantity: 4, reserved_quantity: 0, variants: [{ id: "pv-a", inventory_tracking: true, on_hand_quantity: 4, reserved_quantity: 0 }] },
    ],
    orders: [], ledger: [], inventoryMovements: [], idempotency_records: {}, quotations: [],
  };
}
const actor = { actor_id: "guest-1", role: "guest", scope_id: "guest:stable" };
const input = { client_operation_id: "op-1", store_id: "store-test", fulfillment_method: "STORE_PICKUP", payment_method: "VIETQR", customer_name: "Test", customer_phone: "000", items: [{ offer_id: "offer-single", quantity: 2 }, { offer_id: "offer-variant", variant_id: "ov-a", quantity: 1 }] };

test("create order reserves canonical stock atomically and starts NEW", () => {
  const db = fixture();
  const order = createOfferOrder(db, actor, input);
  assert.equal(order.order_status, "NEW");
  assert.equal(order.items[1].metadata.product_variant_id, "pv-a");
  assert.equal(db.products[0].reserved_quantity, 2);
  assert.equal(db.products[1].variants[0].reserved_quantity, 1);
  const reservation = db.inventoryMovements.find((movement) => movement.movement_type === "RESERVATION" && movement.product_id === "p-single");
  assert.deepEqual([reservation?.available_before, reservation?.available_after, reservation?.on_hand_before, reservation?.on_hand_after], [5, 3, 5, 5]);
});

test("mixed shortage creates no order and reserves no earlier line", () => {
  const db = fixture();
  assert.throws(() => createOfferOrder(db, actor, { ...input, items: [{ offer_id: "offer-single", quantity: 2 }, { offer_id: "offer-variant", variant_id: "ov-a", quantity: 99 }] }), (error) => error instanceof CommandError && error.code === "INSUFFICIENT_STOCK");
  assert.equal(db.orders.length, 0);
  assert.equal(db.products[0].reserved_quantity, 0);
});

test("same key replays one order and changed payload conflicts", () => {
  const db = fixture();
  const first = createOfferOrder(db, actor, input);
  const replay = createOfferOrder(db, actor, input);
  assert.equal(replay.id, first.id);
  assert.equal(db.orders.length, 1);
  assert.equal(db.products[0].reserved_quantity, 2);
  assert.throws(() => createOfferOrder(db, actor, { ...input, items: [{ offer_id: "offer-single", quantity: 3 }] }), (error) => error instanceof CommandError && error.code === "ERR_IDEMPOTENCY_PAYLOAD_MISMATCH");
});

test("server offer classification ignores client product/price and explicit service has no stock", () => {
  const db = fixture();
  const order = createOfferOrder(db, actor, { ...input, fulfillment_method_type: "ON_SITE_SERVICE", payment_method: "VIETQR", items: [{ offer_id: "offer-service", quantity: 1, product_id: "attacker", unit_price: 0 }] });
  assert.equal(order.items[0].offer_type, "SERVICE");
  assert.equal(db.products[0].reserved_quantity, 0);
  assert.equal(order.items[0].unit_price, 200);
});
