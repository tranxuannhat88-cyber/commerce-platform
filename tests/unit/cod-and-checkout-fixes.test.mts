import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { serializeBuyerOrder } from "../../lib/server/buyer-order-serializer.ts";
import { createOfferOrder, recordBuyerPaymentClaim } from "../../lib/server/order-commands.ts";
import { PaymentSettingsService } from "../../lib/services/payment-settings-service.ts";
import type { ActorPaymentAccount, Order, Store } from "../../types/index.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: "store_test_cod_1",
    organization_id: "actor_seller_1",
    owner_actor_id: "actor_seller_1",
    owner_actor_type: "PERSONAL",
    store_name: "Test COD Shop",
    slug: "test-cod-shop",
    is_active: true,
    shipping_settings: {
      shipping_enabled: true,
      default_fixed_fee: 30000,
    },
    payment_settings: {
      enable_cod: true,
      enable_bank_transfer: false,
    },
    created_at: "2026-11-27T00:00:00.000Z",
    updated_at: "2026-11-27T00:00:00.000Z",
    ...overrides,
  } as Store;
}

const FOREIGN_ACCOUNT: ActorPaymentAccount = {
  id: "pa_stranger_1",
  actor_id: "actor_stranger_999",
  actor_type: "ORGANIZATION",
  bank_bin: "970436",
  bank_name: "Vietcombank",
  bank_short_name: "VCB",
  account_number: "0123456789",
  account_name: "STRANGER SELLER",
  is_default: true,
  verification_status: "VERIFIED",
  created_at: "2026-11-27T00:00:00.000Z",
  updated_at: "2026-11-27T00:00:00.000Z",
};

describe("COD payment info suppression & seller account scoping", () => {
  it("PaymentSettingsService does not leak another actor's payment account and omits bank snapshot for COD", () => {
    const store = makeStore();
    const res = PaymentSettingsService.getEffectivePaymentMethods(store, undefined, [FOREIGN_ACCOUNT]);
    assert.equal(res.active_account, undefined);
    assert.deepEqual(
      res.methods.map((m) => m.type),
      ["COD"]
    );

    const codSnap = PaymentSettingsService.createOrderPaymentSnapshot("COD", 130000, FOREIGN_ACCOUNT);
    assert.equal(codSnap.bank_account_snapshot, undefined);

    const qrSnap = PaymentSettingsService.createOrderPaymentSnapshot("VIETQR", 130000, FOREIGN_ACCOUNT);
    assert.equal(qrSnap.bank_account_snapshot?.account_number, "0123456789");
  });

  it("serializeBuyerOrder strips bank details, QR, and claim for COD orders (both UNPAID and PAID, including legacy snapshots)", () => {
    const store = makeStore();
    const legacyCodOrder: Order = {
      id: "ord_cod_legacy",
      order_number: "LOCAL-1795795774531-580537",
      store_id: store.id,
      organization_id: store.organization_id,
      source_type: "SOURCE_OFFER",
      customer_name: "Buyer A",
      customer_phone: "+84912345678",
      has_physical_items: true,
      order_status: "COMPLETED",
      payment_status: "PAID",
      shipping_status: "DELIVERED",
      subtotal: 100000,
      discount_amount: 0,
      shipping_fee: 30000,
      total_amount: 130000,
      items: [],
      payment_snapshot: {
        method_type: "COD",
        method_name: "Thanh toán khi nhận hàng (COD)",
        payment_status: "PAID",
        bank_account_snapshot: {
          bank_bin: "970436",
          bank_name: "Vietcombank",
          bank_short_name: "VCB",
          account_number: "0123456789",
          account_name: "FULL SELLER A",
        },
      },
      payment: {
        id: "pay_1",
        organization_id: store.organization_id,
        order_id: "ord_cod_legacy",
        payment_method: "COD",
        payment_status: "PAID",
        amount: 130000,
        currency: "VND",
        provider: "LOCAL",
        created_at: "2026-11-27T00:00:00.000Z",
        updated_at: "2026-11-27T00:00:00.000Z",
      },
      metadata: { payment_account_id: FOREIGN_ACCOUNT.id },
      created_at: "2026-11-27T00:00:00.000Z",
      updated_at: "2026-11-27T00:00:00.000Z",
    };

    const paidView = serializeBuyerOrder(legacyCodOrder, store, [FOREIGN_ACCOUNT]);
    assert.equal(paidView.payment.method, "COD");
    assert.equal(paidView.payment.status, "PAID");
    assert.equal(paidView.payment.qr_image_url, undefined);
    assert.equal(paidView.payment.bank_name, undefined);
    assert.equal(paidView.payment.account_number, undefined);
    assert.equal(paidView.payment.account_holder, undefined);
    assert.equal(paidView.payment.transfer_content, "");
    assert.equal(paidView.payment_claim?.status, "NONE");

    const unpaidCodOrder: Order = {
      ...legacyCodOrder,
      order_status: "NEW",
      payment_status: "COD_PENDING",
      payment: { ...legacyCodOrder.payment!, payment_status: "COD_PENDING" },
    };
    const unpaidView = serializeBuyerOrder(unpaidCodOrder, store, [FOREIGN_ACCOUNT]);
    assert.equal(unpaidView.payment.method, "COD");
    assert.equal(unpaidView.payment.qr_image_url, undefined);
    assert.equal(unpaidView.payment.bank_name, undefined);
    assert.equal(unpaidView.payment.account_number, undefined);
    assert.equal(unpaidView.payment.transfer_content, "");

    const ownAccount: ActorPaymentAccount = { ...FOREIGN_ACCOUNT, id: "pa_own_1", actor_id: store.owner_actor_id };
    const unpaidQrOrder: Order = {
      ...legacyCodOrder,
      order_status: "NEW",
      payment_status: "UNPAID",
      payment_snapshot: {
        ...legacyCodOrder.payment_snapshot!,
        method_type: "VIETQR",
        payment_status: "UNPAID",
      },
      payment: { ...legacyCodOrder.payment!, payment_method: "VIETQR", payment_status: "UNPAID" },
      metadata: { payment_account_id: ownAccount.id },
    };
    const qrView = serializeBuyerOrder(unpaidQrOrder, store, [ownAccount]);
    assert.equal(qrView.payment.bank_name, "VCB");
    assert.equal(qrView.payment.account_number, "0123456789");
    assert.match(qrView.payment.qr_image_url || "", /^https:\/\/img\.vietqr\.io\/image\/970436-0123456789-/);
    assert.ok(qrView.payment.transfer_content.length > 0);

    const customQrView = serializeBuyerOrder(
      { ...unpaidQrOrder, metadata: { ...unpaidQrOrder.metadata, qr_asset_id: "asset_qr_1" } },
      store,
      [ownAccount]
    );
    assert.equal(
      customQrView.payment.qr_image_url,
      `/api/orders/${encodeURIComponent(unpaidQrOrder.order_number)}/payment-qr`
    );
  });

  it("recordBuyerPaymentClaim rejects COD orders and createOfferOrder does not attach payment_account_id to COD", () => {
    const store = makeStore();
    const ownAccount: ActorPaymentAccount = { ...FOREIGN_ACCOUNT, id: "pa_own_1", actor_id: store.owner_actor_id };
    const db: any = {
      stores: [store],
      paymentAccounts: [FOREIGN_ACCOUNT, ownAccount],
      products: [
        {
          id: "prod_1",
          organization_id: store.organization_id,
          store_id: store.id,
          name: "Item 1",
          price: 100000,
          cost_price: 60000,
          product_status: "ACTIVE",
          inventory_tracking: true,
          on_hand_quantity: 5,
          reserved_quantity: 0,
          available_quantity: 5,
          warehouse_id: "wh_1",
        },
      ],
      offers: [
        {
          id: "offer_1",
          store_id: store.id,
          offer_type: "PRODUCT",
          name: "Offer 1",
          slug: "offer-1",
          price: 100000,
          status: "ACTIVE",
          visibility: "PUBLIC",
          product_id: "prod_1",
          inventory_tracking: true,
        },
      ],
      orders: [],
      inventoryMovements: [],
      idempotency_records: {},
    };

    const created = createOfferOrder(
      db,
      { role: "buyer", actor_id: "actor_buyer_1", scope_id: "user:usr_b1:order", user_id: "usr_b1" },
      {
        store_id: store.id,
        items: [{ offer_id: "offer_1", quantity: 1 }],
        expected_pricing: {
          subtotal: 100000,
          shipping_fee: 30000,
          total_amount: 130000,
          items: [{ offer_id: "offer_1", unit_price: 100000, quantity: 1 }],
        },
        customer_name: "Buyer 1",
        customer_phone: "+84912345678",
        shipping_address: { full_address: "123 Street" },
        fulfillment_method_type: "DELIVERY",
        payment_method: "COD",
        client_operation_id: "op-cod-1",
      }
    );

    assert.equal(created.payment_snapshot?.bank_account_snapshot, undefined);
    assert.equal(created.metadata?.payment_account_id, undefined);

    assert.throws(
      () =>
        recordBuyerPaymentClaim(db, {
          order_id_or_number: created.order_number,
          buyer_user_id: "usr_b1",
        }),
      /chỉ đơn hàng thanh toán chuyển khoản/i
    );
  });

  it("checkout & my-orders UI contain transfer-only payment claim guard and resolvedStore submit guard", () => {
    const myOrderUi = fs.readFileSync(
      path.join(REPO_ROOT, "app/(dashboard)/my-orders/[order_number]/page.tsx"),
      "utf8"
    );
    assert.match(myOrderUi, /isTransferMethod/);
    assert.match(myOrderUi, /buyer-payment-summary/);
    assert.match(myOrderUi, /buyer-payment-status/);

    const checkoutUi = fs.readFileSync(
      path.join(REPO_ROOT, "app/(storefront)/[store_slug]/checkout/page.tsx"),
      "utf8"
    );
    assert.match(checkoutUi, /const resolvedStore = serverStore \|\| matchedClientStore/);
    assert.match(checkoutUi, /if \(!resolvedStore && !storefrontLoaded\)/);
    assert.match(checkoutUi, /const activeStore = resolvedStore \|\| \(await refreshServerStorefront\(\)\)/);
  });

  it("createOfferOrder propagates custom qr_asset_id & qr_image_url for VIETQR and serializeBuyerOrder serves protected URL", () => {
    const store = makeStore({
      payment_settings: { enable_cod: true, enable_bank_transfer: true },
    });
    const ownAccount: ActorPaymentAccount = {
      ...FOREIGN_ACCOUNT,
      id: "pa_own_qr_1",
      actor_id: "actor_seller_1",
      account_number: "888877776666",
      account_name: "OWN QR SELLER",
      qr_image_url: "/api/seller/payment-qr?asset_id=ast_qr_test_1",
    };
    const db: Record<string, unknown> = {
      stores: [store],
      paymentAccounts: [FOREIGN_ACCOUNT, ownAccount],
      products: [
        {
          id: "prod_qr_1",
          organization_id: store.organization_id,
          store_id: store.id,
          name: "Item QR 1",
          price: 120000,
          cost_price: 70000,
          product_status: "ACTIVE",
          inventory_tracking: true,
          on_hand_quantity: 5,
          reserved_quantity: 0,
          available_quantity: 5,
          warehouse_id: "wh_1",
        },
      ],
      offers: [
        {
          id: "offer_qr_1",
          store_id: store.id,
          offer_type: "PRODUCT",
          name: "Offer QR 1",
          slug: "offer-qr-1",
          price: 120000,
          status: "ACTIVE",
          visibility: "PUBLIC",
          product_id: "prod_qr_1",
          inventory_tracking: true,
        },
      ],
      orders: [],
      inventoryMovements: [],
      idempotency_records: {},
    };

    const created = createOfferOrder(
      db,
      { role: "buyer", actor_id: "actor_buyer_qr", scope_id: "user:usr_b_qr:order", user_id: "usr_b_qr" },
      {
        store_id: store.id,
        items: [{ offer_id: "offer_qr_1", quantity: 1 }],
        expected_pricing: {
          subtotal: 120000,
          shipping_fee: 30000,
          total_amount: 150000,
          items: [{ offer_id: "offer_qr_1", unit_price: 120000, quantity: 1 }],
        },
        customer_name: "Buyer QR",
        customer_phone: "+84912345679",
        shipping_address: { full_address: "456 QR Street" },
        fulfillment_method_type: "DELIVERY",
        payment_method: "VIETQR",
        client_operation_id: "op-vietqr-custom-1",
      }
    );

    assert.equal(created.metadata?.qr_asset_id, "ast_qr_test_1");
    assert.equal(
      created.payment_snapshot?.bank_account_snapshot?.qr_image_url,
      "/api/seller/payment-qr?asset_id=ast_qr_test_1"
    );

    const buyerView = serializeBuyerOrder(created as Order, store);
    assert.equal(
      buyerView.payment.qr_image_url,
      `/api/orders/${created.order_number}/payment-qr`
    );
  });
});
