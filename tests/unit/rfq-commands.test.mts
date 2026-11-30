import test from "node:test";
import assert from "node:assert/strict";
import { acceptRfqQuotation, createRfqRequest, submitRfqQuotation } from "../../lib/server/rfq-commands.ts";
import { transitionOrder } from "../../lib/server/order-commands.ts";

function fixture() {
  return {
    stores: [{ id: "store-seller", organization_id: "org-seller", owner_actor_id: "seller-1", slug: "seller" }],
    offers: [],
    products: [
      { id: "product-seller", organization_id: "org-seller", store_id: "store-seller", warehouse_id: "warehouse-seller", inventory_tracking: true, on_hand_quantity: 8, reserved_quantity: 1, available_quantity: 7, variants: [{ id: "variant-seller", inventory_tracking: true, on_hand_quantity: 8, reserved_quantity: 1, available_quantity: 7 }] },
      { id: "product-buyer", organization_id: "org-buyer", store_id: "store-buyer", warehouse_id: "warehouse-buyer", inventory_tracking: true, on_hand_quantity: 6, reserved_quantity: 0, available_quantity: 6 },
    ],
    orders: [], requests: [], quotations: [], inventoryMovements: [], idempotency_records: {},
    paymentAccounts: [], organizations: [], template_licenses: [], reviews: [], reviewReports: [], last_updated_at: "",
  } as any;
}
const buyer = { actor_id: "guest-1", role: "guest" as const, scope_id: "guest:buyer-1" };
const seller = { actor_id: "seller-1", role: "seller" as const, scope_id: "seller:seller-1" };
function request(db: ReturnType<typeof fixture>, type: string = "PRODUCT_REQUEST") {
  return createRfqRequest(db, buyer, { client_operation_id: "req-op", request_type: type as any, visibility: "PUBLIC_LINK", title: "RFQ item", description: "Need supply", items: [{ id: "request-item-1", request_id: "", name: "Part", quantity: 2, unit: "pcs", created_at: "" }], status: "OPEN" });
}
function quote(db: ReturnType<typeof fixture>, requestId: string, requestItemId: string, offerType: string = "PRODUCT", productId?: string, variantId?: string) {
  return submitRfqQuotation(db, seller, { client_operation_id: `quote-${offerType}`, request_id: requestId, store_id: "store-seller", currency: "VND", subtotal: 0, discount: 0, tax: 0, shipping_fee: 0, total: 0, status: "SUBMITTED", items: [{ request_item_id: requestItemId, unit_price: 250, offer_type: offerType as any, product_id: productId, product_variant_id: variantId }] });
}

test("physical RFQ acceptance creates NEW, reserves seller variant once, and leaves buyer stock unchanged", () => {
  const db = fixture();
  const rfq = request(db);
  const quotation = quote(db, rfq.id, rfq.items![0].id, "PRODUCT", "product-seller", "variant-seller");
  const input = { client_operation_id: "accept-op", quotation_id: quotation.id };
  const order = acceptRfqQuotation(db, buyer, input);
  assert.equal(order.order_status, "NEW");
  assert.equal(db.products[0].variants[0].reserved_quantity, 3);
  assert.equal(db.products[1].on_hand_quantity, 6);
  assert.equal(acceptRfqQuotation(db, buyer, input).id, order.id);
  assert.equal(db.orders.length, 1);
});

test("physical RFQ shortage rejects the whole acceptance without buyer or seller mutation", () => {
  const db = fixture();
  const rfq = request(db);
  const quotation = quote(db, rfq.id, rfq.items![0].id, "PRODUCT", "product-seller", "variant-seller");
  quotation.items![0].quantity = 99;
  assert.throws(() => acceptRfqQuotation(db, buyer, { client_operation_id: "accept-short", quotation_id: quotation.id }), /insufficient/i);
  assert.equal(db.products[0].variants[0].reserved_quantity, 1);
  assert.equal(db.products[1].on_hand_quantity, 6);
  assert.equal(db.orders.length, 0);
});

test("service RFQ requires explicit classification, creates NEW, and completes without delivery or stock movement", () => {
  const db = fixture();
  const rfq = request(db, "SERVICE_REQUEST");
  const quotation = quote(db, rfq.id, rfq.items![0].id, "SERVICE");
  const order = acceptRfqQuotation(db, buyer, { client_operation_id: "accept-service", quotation_id: quotation.id });
  assert.equal(order.order_status, "NEW");
  assert.equal(order.has_physical_items, false);
  assert.equal(db.products[0].variants[0].reserved_quantity, 1);
  assert.equal(db.inventoryMovements.length, 0);
  transitionOrder(db, seller, { order_id: order.id, target_status: "CONFIRMED", expected_version: 1, client_operation_id: "service-confirm" });
  transitionOrder(db, seller, { order_id: order.id, target_status: "PREPARING", expected_version: 2, client_operation_id: "service-prepare" });
  const completed = transitionOrder(db, seller, { order_id: order.id, target_status: "COMPLETED", expected_version: 3, client_operation_id: "service-complete" });
  assert.equal(completed.shipping_status, "NOT_REQUIRED");
  assert.equal(db.products[0].variants[0].reserved_quantity, 1);
  assert.equal(db.inventoryMovements.length, 0);
});

test("missing physical link and cross-buyer acceptance fail closed", () => {
  const db = fixture();
  const rfq = request(db);
  assert.throws(() => quote(db, rfq.id, rfq.items![0].id, "PRODUCT"), /canonical seller product/i);
  const quotation = quote(db, rfq.id, rfq.items![0].id, "SERVICE");
  assert.throws(() => acceptRfqQuotation(db, { ...buyer, scope_id: "guest:other" }, { client_operation_id: "other-accept", quotation_id: quotation.id }), /not in this buyer session scope/i);
});
