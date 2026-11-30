import test from "node:test";
import assert from "node:assert/strict";
import {
  CommandError,
  createOfferOrder,
  quoteOrderShipping,
  recordPayment,
  transitionOrder,
} from "../../lib/server/order-commands.ts";
import { acceptRfqQuotation } from "../../lib/server/rfq-commands.ts";

function createQuoteLaterDb() {
  return {
    stores: [
      {
        id: "store_1",
        owner_actor_id: "seller_1",
        organization_id: "seller_1",
        store_name: "Store 1",
        is_active: true,
        shipping_settings: {
          shipping_enabled: true,
          enable_quote_later: true,
          default_fixed_fee: 30000,
        },
        payment_settings: {
          accept_vietqr: true,
          accept_cod: true,
        },
      },
    ],
    offers: [
      {
        id: "offer_phys",
        store_id: "store_1",
        organization_id: "seller_1",
        offer_type: "PRODUCT",
        product_id: "prod_1",
        inventory_tracking: true,
        status: "ACTIVE",
        name: "May nen khi",
        price: 1000000,
        cost_price: 700000,
      },
      {
        id: "offer_digital",
        store_id: "store_1",
        organization_id: "seller_1",
        offer_type: "DIGITAL_PRODUCT",
        inventory_tracking: false,
        status: "ACTIVE",
        name: "Tai lieu ky thuat",
        price: 200000,
        cost_price: 0,
      },
    ],
    products: [
      {
        id: "prod_1",
        organization_id: "seller_1",
        store_id: "store_1",
        warehouse_id: "wh_1",
        name: "May nen khi",
        inventory_tracking: true,
        on_hand_quantity: 10,
        reserved_quantity: 0,
        available_quantity: 10,
      },
    ],
    orders: [] as any[],
    requests: [] as any[],
    quotations: [] as any[],
    idempotency_records: {} as Record<string, any>,
    inventoryMovements: [] as any[],
    ledger: [] as any[],
    paymentAccounts: [
      {
        id: "pa_1",
        actor_id: "seller_1",
        account_type: "BANK",
        bank_code: "VCB",
        account_number: "123456",
        account_name: "SELLER",
        is_default: true,
        is_active: true,
      },
    ],
  };
}

const guestActor = { actor_id: "guest_1", role: "guest" as const, scope_id: "guest:guest_1" };
const sellerActor = { actor_id: "seller_1", role: "seller" as const, scope_id: "seller:seller_1" };

test("QUOTE_LATER order blocks payment and DELIVERING/COMPLETED until quoted, then allows 0d quote and updates totals", () => {
  const db = createQuoteLaterDb();
  const order = createOfferOrder(db, guestActor, {
    client_operation_id: "op_create_ql_1",
    store_id: "store_1",
    items: [{ offer_id: "offer_phys", quantity: 1 }],
    customer_name: "Khach A",
    customer_phone: "0901234567",
    fulfillment_method_type: "SHIPPING_QUOTE_LATER",
    payment_method: "VIETQR",
    shipping_address: { full_address: "123 Duong A, TP.HCM", province: "TP.HCM" },
  });

  assert.equal(order.shipping_status, "QUOTING");
  assert.equal(order.total_amount, 1000000);

  // Payment blocked while QUOTING
  assert.throws(
    () =>
      recordPayment(db, sellerActor, {
        order_id: order.id,
        amount: order.total_amount,
        provider_reference: "SIM-1",
        payment_method: "VIETQR",
        client_operation_id: "op_pay_quoting",
        is_simulation: true,
      }),
    (err: any) => err instanceof CommandError && err.code === "SHIPPING_QUOTE_PENDING" && err.status === 409
  );

  // Confirm & prepare allowed, but DELIVERING blocked while QUOTING
  transitionOrder(db, sellerActor, {
    order_id: order.id,
    target_status: "CONFIRMED",
    expected_version: order.version!,
    client_operation_id: "op_tr_conf",
  });
  transitionOrder(db, sellerActor, {
    order_id: order.id,
    target_status: "PREPARING",
    expected_version: 2,
    client_operation_id: "op_tr_prep",
  });
  assert.throws(
    () =>
      transitionOrder(db, sellerActor, {
        order_id: order.id,
        target_status: "DELIVERING",
        expected_version: 3,
        client_operation_id: "op_tr_deliv",
      }),
    (err: any) => err instanceof CommandError && err.code === "SHIPPING_QUOTE_PENDING" && err.status === 409
  );

  // Quote 50,000d
  const quoted = quoteOrderShipping(db, sellerActor, {
    order_id: order.id,
    shipping_fee: 50000,
    quote_notes: "Xe tai 1 tan",
    expected_version: 3,
    client_operation_id: "op_quote_1",
  });

  assert.equal(quoted.shipping_fee, 50000);
  assert.equal(quoted.total_amount, 1050000);
  assert.equal(quoted.shipping_status, "QUOTED");
  assert.equal(quoted.shipping_snapshot?.shipping_fee, 50000);
  assert.equal(quoted.shipping_snapshot?.shipping_status, "QUOTED");
  assert.equal(quoted.fulfillment_snapshot?.final_shipping_fee, 50000);
  assert.equal(quoted.payment?.amount, 1050000);
  assert.equal(quoted.version, 4);

  // Idempotent replay returns same order
  const replayed = quoteOrderShipping(db, sellerActor, {
    order_id: order.id,
    shipping_fee: 50000,
    quote_notes: "Xe tai 1 tan",
    expected_version: 3,
    client_operation_id: "op_quote_1",
  });
  assert.equal(replayed.version, 4);

  // Payload mismatch on same key -> 409 ERR_IDEMPOTENCY_PAYLOAD_MISMATCH
  assert.throws(
    () =>
      quoteOrderShipping(db, sellerActor, {
        order_id: order.id,
        shipping_fee: 60000,
        quote_notes: "Xe tai 1 tan",
        expected_version: 3,
        client_operation_id: "op_quote_1",
      }),
    (err: any) => err instanceof CommandError && err.code === "ERR_IDEMPOTENCY_PAYLOAD_MISMATCH" && err.status === 409
  );

  // Re-quote 0d is valid while unpaid and preparing
  const quotedZero = quoteOrderShipping(db, sellerActor, {
    order_id: order.id,
    shipping_fee: 0,
    quote_notes: "Mien phi van chuyen",
    expected_version: 4,
    client_operation_id: "op_quote_0",
  });
  assert.equal(quotedZero.shipping_fee, 0);
  assert.equal(quotedZero.total_amount, 1000000);
  assert.equal(quotedZero.shipping_status, "QUOTED");

  // Payment now succeeds for seller
  recordPayment(db, sellerActor, {
    order_id: order.id,
    amount: 1000000,
    provider_reference: "SIM-2",
    payment_method: "VIETQR",
    client_operation_id: "op_pay_ok",
    is_simulation: true,
  });

  // Re-quote after PAID -> 409 ORDER_SHIPPING_QUOTE_LOCKED
  assert.throws(
    () =>
      quoteOrderShipping(db, sellerActor, {
        order_id: order.id,
        shipping_fee: 25000,
        expected_version: quotedZero.version! + 1,
        client_operation_id: "op_quote_locked",
      }),
    (err: any) => err instanceof CommandError && err.code === "ORDER_SHIPPING_QUOTE_LOCKED" && err.status === 409
  );
});

test("acceptRfqQuotation with physical items sets READY shipping status and DELIVERY snapshot instead of QUOTE_LATER", () => {
  const db = createQuoteLaterDb();
  db.requests.push({
    id: "req_1",
    buyer_name: "Khach RFQ",
    buyer_phone: "0909999999",
    metadata: { buyer_guest_scope_id: "guest:guest_1" },
    status: "QUOTING",
    quotations_count: 1,
  });
  db.quotations.push({
    id: "qt_1",
    request_id: "req_1",
    store_id: "store_1",
    seller_user_id: "seller_1",
    seller_organization_id: "seller_1",
    status: "SUBMITTED",
    subtotal: 1000000,
    discount: 0,
    tax: 0,
    shipping_fee: 45000,
    total: 1045000,
    items: [
      {
        id: "qi_1",
        quotation_id: "qt_1",
        request_item_id: "ri_1",
        item_name: "May nen khi",
        quantity: 1,
        unit_price: 1000000,
        total_price: 1000000,
        offer_type: "PRODUCT",
        product_id: "prod_1",
      },
    ],
  });

  const order = acceptRfqQuotation(db as any, guestActor, {
    client_operation_id: "op_rfq_accept_1",
    quotation_id: "qt_1",
  });

  assert.equal(order.order_status, "NEW");
  assert.equal(order.shipping_status, "READY");
  assert.equal(order.fulfillment_snapshot?.method_type, "DELIVERY");
  assert.equal(order.fulfillment_snapshot?.fee_rule_type, "FIXED");
  assert.equal(order.fulfillment_snapshot?.final_shipping_fee, 45000);
  assert.equal(order.shipping_snapshot?.method_type, "FIXED");
  assert.equal(order.shipping_snapshot?.shipping_status, "READY");
});

test("OFFER_TYPES supports DIGITAL_PRODUCT with DIGITAL fulfillment", () => {
  const db = createQuoteLaterDb();
  const order = createOfferOrder(db, guestActor, {
    client_operation_id: "op_digital_1",
    store_id: "store_1",
    items: [{ offer_id: "offer_digital", quantity: 1 }],
    customer_name: "Khach So",
    customer_phone: "0908888888",
    fulfillment_method_type: "DIGITAL",
    payment_method: "VIETQR",
  });
  assert.equal(order.has_physical_items, false);
  assert.equal(order.shipping_fee, 0);
  assert.equal(order.total_amount, 200000);
});


test("quoteOrderShipping rejects SHIPPING_QUOTE_NOT_APPLICABLE on normal delivery order and ORDER_SHIPPING_QUOTE_LOCKED on DELIVERING/COMPLETED/CANCELLED", () => {
  const db = createQuoteLaterDb();
  const normalOrder = createOfferOrder(db, guestActor, {
    client_operation_id: "op_normal_deliv",
    store_id: "store_1",
    items: [{ offer_id: "offer_phys", quantity: 1 }],
    customer_name: "Khach",
    customer_phone: "0901234567",
    fulfillment_method_type: "DELIVERY",
    payment_method: "VIETQR",
    shipping_address: { full_address: "123 Duong A, TP.HCM", province: "TP.HCM" },
  });

  assert.throws(
    () =>
      quoteOrderShipping(db, sellerActor, {
        order_id: normalOrder.id,
        shipping_fee: 20000,
        expected_version: normalOrder.version!,
        client_operation_id: "op_quote_not_applicable",
      }),
    (err: any) => err instanceof CommandError && err.code === "SHIPPING_QUOTE_NOT_APPLICABLE" && err.status === 409
  );

  for (const lockedStatus of ["DELIVERING", "COMPLETED", "CANCELLED"] as const) {
    const ql = createOfferOrder(db, guestActor, {
      client_operation_id: `op_ql_${lockedStatus}`,
      store_id: "store_1",
      items: [{ offer_id: "offer_phys", quantity: 1 }],
      customer_name: "Khach",
      customer_phone: "0901234567",
      fulfillment_method_type: "SHIPPING_QUOTE_LATER",
      payment_method: "VIETQR",
      shipping_address: { full_address: "123 Duong A, TP.HCM", province: "TP.HCM" },
    });
    ql.order_status = lockedStatus;
    assert.throws(
      () =>
        quoteOrderShipping(db, sellerActor, {
          order_id: ql.id,
          shipping_fee: 20000,
          expected_version: ql.version!,
          client_operation_id: `op_quote_locked_${lockedStatus}`,
        }),
      (err: any) => err instanceof CommandError && err.code === "ORDER_SHIPPING_QUOTE_LOCKED" && err.status === 409
    );
  }
});
