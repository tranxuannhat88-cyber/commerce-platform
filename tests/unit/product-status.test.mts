import test from "node:test";
import assert from "node:assert/strict";
import { isPurchasableProductStatus, reserveTrackedLines } from "../../lib/server/order-engine.ts";
import { CommandError, createOfferOrder } from "../../lib/server/order-commands.ts";
import { acceptRfqQuotation, submitRfqQuotation } from "../../lib/server/rfq-commands.ts";
import { withAuthoritativeOfferAvailability } from "../../lib/server/offer-mapping.ts";

test("isPurchasableProductStatus allows undefined and ACTIVE, rejects DRAFT, DISCONTINUED, HIDDEN, ARCHIVED, and unknown values", () => {
  assert.equal(isPurchasableProductStatus(undefined), true);
  assert.equal(isPurchasableProductStatus("ACTIVE"), true);
  assert.equal(isPurchasableProductStatus("DRAFT"), false);
  assert.equal(isPurchasableProductStatus("DISCONTINUED"), false);
  assert.equal(isPurchasableProductStatus("HIDDEN"), false);
  assert.equal(isPurchasableProductStatus("ARCHIVED"), false);
  assert.equal(isPurchasableProductStatus("UNKNOWN_STATUS"), false);
  assert.equal(isPurchasableProductStatus(null), false);
});

for (const status of ["DRAFT", "DISCONTINUED", "HIDDEN", "ARCHIVED"] as const) {
  test(`reserveTrackedLines, createOfferOrder (tracked & untracked), submitRfqQuotation, and acceptRfqQuotation reject ${status} with PRODUCT_UNAVAILABLE`, () => {
    const res = reserveTrackedLines(
      [
        {
          id: "prod_1",
          organization_id: "seller_1",
          warehouse_id: "wh_1",
          inventory_tracking: true,
          on_hand_quantity: 10,
          reserved_quantity: 0,
          available_quantity: 10,
          product_status: status,
        },
      ],
      "seller_1",
      [{ product_id: "prod_1", quantity: 1 }]
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "PRODUCT_UNAVAILABLE");

    // Untracked createOfferOrder
    const dbUntracked: any = {
      stores: [
        {
          id: "store_1",
          owner_actor_id: "seller_1",
          organization_id: "seller_1",
          store_name: "Store",
          is_active: true,
          shipping_settings: { shipping_enabled: true },
          payment_settings: { accept_vietqr: true },
        },
      ],
      offers: [
        {
          id: "off_1",
          store_id: "store_1",
          organization_id: "seller_1",
          offer_type: "PRODUCT",
          product_id: "prod_1",
          inventory_tracking: false,
          status: "ACTIVE",
          name: "SP",
          price: 100000,
          cost_price: 50000,
        },
      ],
      products: [
        {
          id: "prod_1",
          organization_id: "seller_1",
          store_id: "store_1",
          warehouse_id: "wh_1",
          inventory_tracking: false,
          product_status: status,
        },
      ],
      orders: [],
      idempotency_records: {},
      inventoryMovements: [],
      ledger: [],
      paymentAccounts: [],
    };

    assert.throws(
      () =>
        createOfferOrder(
          dbUntracked,
          { actor_id: "g1", role: "guest", scope_id: "guest:g1" },
          {
            client_operation_id: `op_untracked_${status}`,
            store_id: "store_1",
            items: [{ offer_id: "off_1", quantity: 1 }],
            customer_name: "Khach",
            customer_phone: "0900000000",
            fulfillment_method_type: "DELIVERY",
            payment_method: "VIETQR",
            shipping_address: { full_address: "123 A" },
          }
        ),
      (err: any) => err instanceof CommandError && err.code === "PRODUCT_UNAVAILABLE" && err.status === 409
    );

    // RFQ submit & accept
    const rfqDb: any = {
      ...dbUntracked,
      requests: [
        {
          id: "req_1",
          visibility: "PUBLIC_LINK",
          status: "OPEN",
          buyer_name: "Buyer",
          buyer_phone: "0901",
          metadata: { buyer_guest_scope_id: "guest:g1" },
          items: [{ id: "ri_1", name: "SP", quantity: 1, unit: "cai" }],
        },
      ],
      quotations: [
        {
          id: "qt_1",
          request_id: "req_1",
          store_id: "store_1",
          seller_user_id: "seller_1",
          seller_organization_id: "seller_1",
          status: "SUBMITTED",
          subtotal: 100000,
          discount: 0,
          tax: 0,
          shipping_fee: 0,
          total: 100000,
          items: [
            {
              id: "qi_1",
              quotation_id: "qt_1",
              request_item_id: "ri_1",
              item_name: "SP",
              quantity: 1,
              unit_price: 100000,
              total_price: 100000,
              offer_type: "PRODUCT",
              product_id: "prod_1",
            },
          ],
        },
      ],
    };

    assert.throws(
      () =>
        submitRfqQuotation(
          rfqDb,
          { actor_id: "seller_1", role: "seller", scope_id: "seller:seller_1" },
          {
            client_operation_id: `op_sub_${status}`,
            request_id: "req_1",
            store_id: "store_1",
            discount: 0,
            tax: 0,
            shipping_fee: 0,
            items: [{ request_item_id: "ri_1", offer_type: "PRODUCT", product_id: "prod_1", unit_price: 100000 }],
          } as any
        ),
      (err: any) => err instanceof CommandError && err.code === "PRODUCT_UNAVAILABLE" && err.status === 409
    );

    assert.throws(
      () =>
        acceptRfqQuotation(
          rfqDb,
          { actor_id: "g1", role: "guest", scope_id: "guest:g1" },
          { client_operation_id: `op_acc_${status}`, quotation_id: "qt_1" }
        ),
      (err: any) => err instanceof CommandError && err.code === "PRODUCT_UNAVAILABLE" && err.status === 409
    );
  });
}


test("legacy product with undefined product_status still succeeds across reserve, checkout, RFQ submit/accept, and projection", () => {
  const res = reserveTrackedLines(
    [
      {
        id: "prod_legacy",
        organization_id: "seller_1",
        warehouse_id: "wh_1",
        inventory_tracking: true,
        on_hand_quantity: 5,
        reserved_quantity: 0,
        available_quantity: 5,
      },
    ],
    "seller_1",
    [{ product_id: "prod_legacy", quantity: 1 }]
  );
  assert.equal(res.ok, true);

  const db: any = {
    stores: [
      {
        id: "store_1",
        owner_actor_id: "seller_1",
        organization_id: "seller_1",
        store_name: "Store",
        is_active: true,
        shipping_settings: { shipping_enabled: true },
        payment_settings: { accept_vietqr: true },
      },
    ],
    offers: [
      {
        id: "off_legacy",
        organization_id: "seller_1",
        store_id: "store_1",
        offer_type: "PRODUCT",
        product_id: "prod_legacy",
        inventory_tracking: true,
        status: "ACTIVE",
        name: "Legacy SP",
        slug: "legacy-sp",
        price: 100000,
        cost_price: 50000,
      },
    ],
    products: [
      {
        id: "prod_legacy",
        organization_id: "seller_1",
        store_id: "store_1",
        warehouse_id: "wh_1",
        inventory_tracking: true,
        on_hand_quantity: 5,
        reserved_quantity: 0,
        available_quantity: 5,
      },
    ],
    orders: [],
    requests: [
      {
        id: "req_legacy",
        visibility: "PUBLIC_LINK",
        status: "OPEN",
        buyer_name: "Buyer",
        buyer_phone: "0901",
        metadata: { buyer_guest_scope_id: "guest:g1" },
        items: [{ id: "ri_1", name: "Legacy SP", quantity: 1, unit: "cai" }],
      },
    ],
    quotations: [],
    idempotency_records: {},
    inventoryMovements: [],
    ledger: [],
    paymentAccounts: [],
  };

  const projected = withAuthoritativeOfferAvailability(db, db.offers[0]);
  assert.equal(projected.is_available, true);
  assert.equal(projected.available_quantity, 5);

  const order = createOfferOrder(
    db,
    { actor_id: "g1", role: "guest", scope_id: "guest:g1" },
    {
      client_operation_id: "op_legacy_order",
      store_id: "store_1",
      items: [{ offer_id: "off_legacy", quantity: 1 }],
      customer_name: "Khach",
      customer_phone: "0900000000",
      fulfillment_method_type: "DELIVERY",
      payment_method: "VIETQR",
      shipping_address: { full_address: "123 A" },
    }
  );
  assert.equal(order.order_status, "NEW");

  const qt = submitRfqQuotation(
    db,
    { actor_id: "seller_1", role: "seller", scope_id: "seller:seller_1" },
    {
      client_operation_id: "op_legacy_sub",
      request_id: "req_legacy",
      store_id: "store_1",
      discount: 0,
      tax: 0,
      shipping_fee: 0,
      items: [{ request_item_id: "ri_1", offer_type: "PRODUCT", product_id: "prod_legacy", unit_price: 100000 }],
    } as any
  );
  const rfqOrder = acceptRfqQuotation(
    db,
    { actor_id: "g1", role: "guest", scope_id: "guest:g1" },
    { client_operation_id: "op_legacy_acc", quotation_id: qt.id }
  );
  assert.equal(rfqOrder.order_status, "NEW");
});
