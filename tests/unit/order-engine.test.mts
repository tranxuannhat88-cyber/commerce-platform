import test from "node:test";
import assert from "node:assert/strict";
import { reserveTrackedLines } from "../../lib/server/order-engine.ts";

const products = [
  { id: "p-single", organization_id: "org-test", inventory_tracking: true, on_hand_quantity: 8, reserved_quantity: 2, warehouse_id: "wh-test" },
  { id: "p-variant", organization_id: "org-test", warehouse_id: "wh-test", inventory_tracking: true, variants: [
    { id: "pv-blue", inventory_tracking: true, on_hand_quantity: 5, reserved_quantity: 1 },
  ] },
];

test("tracked order reserves simple and canonical variant stock atomically", () => {
  const result = reserveTrackedLines(products, "org-test", [
    { product_id: "p-single", quantity: 2 },
    { product_id: "p-variant", product_variant_id: "pv-blue", quantity: 3 },
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.products[0].reserved_quantity, 4);
  assert.equal(result.products[1].variants[0].reserved_quantity, 4);
  assert.equal(products[0].reserved_quantity, 2, "input state must remain unchanged until commit");
});

test("one insufficient tracked line rejects every reservation and reports buyable quantity", () => {
  const result = reserveTrackedLines(products, "org-test", [
    { product_id: "p-single", quantity: 2 },
    { product_id: "p-variant", product_variant_id: "pv-blue", quantity: 8 },
  ]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, "INSUFFICIENT_STOCK");
  assert.equal(result.shortages[0].product_id, "p-variant");
  assert.equal(result.shortages[0].max_purchasable, 4);
  assert.deepEqual(products[0].reserved_quantity, 2, "failed order cannot reserve an earlier line");
});

test("tracked variant without canonical link fails closed", () => {
  const result = reserveTrackedLines(products, "org-test", [
    { product_id: "p-variant", quantity: 1 },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "UNKNOWN_STOCK_MAPPING");
});
test("variant with missing own stock counters fails closed instead of using parent quantity", () => {
  const malformed = [{ id: "p-variant", organization_id: "org-test", warehouse_id: "wh-test", inventory_tracking: true, on_hand_quantity: 100, variants: [{ id: "pv-blue" }] }];
  const result = reserveTrackedLines(malformed, "org-test", [{ product_id: "p-variant", product_variant_id: "pv-blue", quantity: 1 }]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "UNKNOWN_STOCK_MAPPING");
});

test("invalid stock invariants fail closed", () => {
  const malformed = [{ id: "p-single", organization_id: "org-test", warehouse_id: "wh-test", inventory_tracking: true, on_hand_quantity: 2, reserved_quantity: 3 }];
  const result = reserveTrackedLines(malformed, "org-test", [{ product_id: "p-single", quantity: 1 }]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "UNKNOWN_STOCK_MAPPING");
});

test("duplicate lines aggregate before availability check", () => {
  const result = reserveTrackedLines(products, "org-test", [
    { product_id: "p-single", quantity: 4 },
    { product_id: "p-single", quantity: 3 },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.shortages[0].requested_quantity, 7);
});

test("client-supplied classification cannot suppress a tracked physical mutation", () => {
  const result = reserveTrackedLines(products, "org-test", [
    { product_id: "p-single", quantity: 1, inventory_tracking: false },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.products[0].reserved_quantity, 3);
});