import test from "node:test";
import assert from "node:assert/strict";
import { projectStoreProducts } from "../../lib/server/order-engine.ts";
import {
  CommandError,
  createOfferOrder,
  quoteOrderShipping,
  recordPayment,
  restockProduct,
  transitionOrder,
} from "../../lib/server/order-commands.ts";
import { syncStoreWithPaymentAccounts } from "../../lib/server/store-sync-commands.ts";

const seller = { actor_id: "seller_core", role: "seller" as const, scope_id: "seller:seller_core" };
const guest = { actor_id: "guest_core", role: "guest" as const, scope_id: "guest:guest_core" };

function makeCoreDb() {
  return {
    stores: [
      {
        id: "store_core",
        organization_id: "org_core",
        owner_actor_id: "seller_core",
        slug: "old-core-shop",
        store_name: "Old Core Shop",
        is_active: true,
        payment_settings: {
          enable_cod: true,
          enable_bank_transfer: false,
        },
        shipping_settings: {
          shipping_enabled: true,
          enable_store_pickup: true,
          default_fixed_fee: 15000,
        },
      },
      {
        id: "store_other",
        organization_id: "org_other",
        owner_actor_id: "seller_other",
        slug: "other-shop",
        store_name: "Other Shop",
        is_active: true,
      },
    ],
    products: [
      {
        id: "prod_a",
        organization_id: "org_core",
        store_id: "store_core",
        warehouse_id: "wh_1",
        name: "Coffee",
        price: 25000,
        inventory_tracking: true,
        product_status: "ACTIVE",
        on_hand_quantity: 0,
        reserved_quantity: 0,
        available_quantity: 0,
        is_available: false,
        availability_status: "OUT_OF_STOCK",
      },
      {
        id: "prod_b",
        organization_id: "org_core",
        store_id: "store_core",
        warehouse_id: "wh_1",
        name: "Cake",
        price: 35000,
        inventory_tracking: true,
        product_status: "ACTIVE",
        on_hand_quantity: 1,
        reserved_quantity: 0,
        available_quantity: 1,
        is_available: true,
        availability_status: "LOW_STOCK",
      },
      {
        id: "prod_foreign",
        organization_id: "org_other",
        store_id: "store_other",
        warehouse_id: "wh_2",
        name: "Foreign Item",
        price: 99000,
        inventory_tracking: true,
        product_status: "ACTIVE",
        on_hand_quantity: 10,
        reserved_quantity: 0,
        available_quantity: 10,
        is_available: true,
        availability_status: "IN_STOCK",
      },
    ],
    offers: [
      {
        id: "offer_phys_menu",
        organization_id: "org_core",
        store_id: "store_core",
        store_slug: "old-core-shop",
        offer_type: "PRODUCT",
        offer_structure: "MENU_CATALOG",
        status: "ACTIVE",
        inventory_tracking: true,
        name: "Physical Menu",
        slug: "physical-menu",
        price: 25000,
        items: [
          {
            id: "item_a",
            name: "Coffee",
            offer_type: "PRODUCT",
            product_id: "prod_a",
            inventory_tracking: true,
            price: 25000,
          },
          {
            id: "item_b",
            name: "Cake",
            offer_type: "PRODUCT",
            product_id: "prod_b",
            inventory_tracking: true,
            price: 35000,
          },
        ],
      },
      {
        id: "offer_svc_menu",
        organization_id: "org_core",
        store_id: "store_core",
        store_slug: "old-core-shop",
        offer_type: "SERVICE",
        offer_structure: "MENU_CATALOG",
        status: "ACTIVE",
        inventory_tracking: false,
        name: "Service Menu",
        slug: "service-menu",
        price: 15000,
        items: [
          {
            id: "svc_1",
            name: "Fast Prep",
            offer_type: "SERVICE",
            inventory_tracking: false,
            price: 15000,
          },
          {
            id: "svc_2",
            name: "Gift Wrap",
            offer_type: "SERVICE",
            inventory_tracking: false,
            price: 20000,
          },
        ],
      },
    ],
    orders: [],
    paymentAccounts: [],
    ledger: [],
    inventoryMovements: [],
    idempotency_records: {},
  };
}

test("restockProduct, reserveTrackedLines, transitionOrder, and projectStoreProducts keep is_available consistent", () => {
  const db = makeCoreDb();

  // Before restock: prod_a has 0 stock -> OUT_OF_STOCK
  const initialProjection = projectStoreProducts(db.products, "store_core", "org_core");
  assert.equal(initialProjection.some((p) => p.id === "prod_foreign"), false, "foreign-store product must be excluded");
  assert.equal(initialProjection.find((p) => p.id === "prod_a")?.is_available, false);

  // Restock prod_a +5 -> is_available flips true, LOW_STOCK
  restockProduct(db as any, seller, { product_id: "prod_a", quantity: 5, client_operation_id: "rs-1" });
  assert.equal(db.products[0].available_quantity, 5);
  assert.equal(db.products[0].is_available, true);
  assert.equal(db.products[0].availability_status, "LOW_STOCK");

  // Restock prod_a +5 -> IN_STOCK (10 > 5)
  restockProduct(db as any, seller, { product_id: "prod_a", quantity: 5, client_operation_id: "rs-2" });
  assert.equal(db.products[0].available_quantity, 10);
  assert.equal(db.products[0].availability_status, "IN_STOCK");

  // Simulate stale product flag in DB -> projectStoreProducts still projects live true/IN_STOCK without mutating DB
  db.products[0].is_available = false;
  db.products[0].availability_status = "OUT_OF_STOCK";
  const liveProjected = projectStoreProducts(db.products, "store_core", "org_core").find((p) => p.id === "prod_a");
  assert.equal(liveProjected?.is_available, true);
  assert.equal(liveProjected?.availability_status, "IN_STOCK");
  assert.equal(db.products[0].is_available, false);

  // Order 1x prod_b (available 1 -> 0 -> OUT_OF_STOCK), then CANCEL (0 -> 1 -> LOW_STOCK)
  const orderB = createOfferOrder(db as any, guest, {
    client_operation_id: "ord-b-1",
    store_id: "store_core",
    customer_name: "Buyer B",
    customer_phone: "0901234567",
    fulfillment_method_type: "DELIVERY",
    shipping_address: { full_address: "123 Street" },
    payment_method: "COD",
    items: [{ offer_id: "offer_phys_menu", offer_item_id: "item_b", quantity: 1 }],
  });
  const reservedB = db.products.find((p) => p.id === "prod_b")!;
  assert.equal(reservedB.available_quantity, 0);
  assert.equal(reservedB.is_available, false);
  assert.equal(reservedB.availability_status, "OUT_OF_STOCK");

  transitionOrder(db as any, seller, {
    order_id: orderB.id,
    target_status: "CANCELLED",
    expected_version: orderB.version,
    client_operation_id: "cancel-b-1",
  });
  assert.equal(reservedB.available_quantity, 1);
  assert.equal(reservedB.is_available, true);
  assert.equal(reservedB.availability_status, "LOW_STOCK");
});

test("createOfferOrder computes non-zero physical menu subtotal and accepts ON_SITE_SERVICE COD service menu", () => {
  const db = makeCoreDb();
  restockProduct(db as any, seller, { product_id: "prod_a", quantity: 5, client_operation_id: "rs-menu" });

  const physOrder = createOfferOrder(db as any, guest, {
    client_operation_id: "menu-phys-1",
    store_id: "store_core",
    customer_name: "Buyer Phys",
    customer_phone: "0901234567",
    fulfillment_method_type: "DELIVERY",
    shipping_address: { full_address: "123 Le Loi" },
    payment_method: "COD",
    items: [
      { offer_id: "offer_phys_menu", offer_item_id: "item_a", quantity: 2 },
      { offer_id: "offer_phys_menu", offer_item_id: "item_b", quantity: 1 },
    ],
  });
  assert.equal(physOrder.subtotal, 85000);
  assert.equal(physOrder.shipping_fee, 15000);
  assert.equal(physOrder.total_amount, 100000);

  const svcOrder = createOfferOrder(db as any, guest, {
    client_operation_id: "menu-svc-1",
    store_id: "store_core",
    customer_name: "Buyer Svc",
    customer_phone: "0901234567",
    fulfillment_method_type: "ON_SITE_SERVICE",
    payment_method: "COD",
    items: [
      { offer_id: "offer_svc_menu", offer_item_id: "svc_1", quantity: 1 },
      { offer_id: "offer_svc_menu", offer_item_id: "svc_2", quantity: 1 },
    ],
  });
  assert.equal(svcOrder.subtotal, 35000);
  assert.equal(svcOrder.shipping_fee, 0);
  assert.equal(svcOrder.total_amount, 35000);
  assert.equal(svcOrder.fulfillment_snapshot?.method_type, "ON_SITE_SERVICE");
});

test("syncStoreWithPaymentAccounts locks existing store slug after creation and rejects empty/changed slugs", () => {
  const db = makeCoreDb();

  // Omitting slug keeps existing slug cleanly
  const noSlugRes = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_core", store_name: "Renamed Without Slug" },
  });
  assert.equal(noSlugRes.store.slug, "old-core-shop");

  // Empty slug -> 400
  assert.throws(
    () => syncStoreWithPaymentAccounts(db as any, seller, { store: { id: "store_core", slug: "   " } }),
    (err: any) => err instanceof CommandError && err.code === "INVALID_STORE_SLUG" && err.status === 400
  );

  // Attempting to change an already-provisioned slug -> 400 STORE_SLUG_LOCKED
  assert.throws(
    () => syncStoreWithPaymentAccounts(db as any, seller, { store: { id: "store_core", slug: "other-shop" } }),
    (err: any) => err instanceof CommandError && err.code === "STORE_SLUG_LOCKED" && err.status === 400
  );

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, seller, {
        store: { id: "store_core", store_name: "Cửa Hàng Cà Phê", slug: "Cửa Hàng Cà Phê 2026" },
      }),
    (err: any) => err instanceof CommandError && err.code === "STORE_SLUG_LOCKED" && err.status === 400
  );

  // Renaming store while sending the same locked slug succeeds cleanly
  const updated = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_core", store_name: "Cửa Hàng Cà Phê", slug: "old-core-shop" },
  });
  assert.equal(updated.store.store_name, "Cửa Hàng Cà Phê");
  assert.equal(updated.store.slug, "old-core-shop");
});

test("createOfferOrder generates VietQR qr_code_url and quoteOrderShipping updates QR amount for SHIPPING_QUOTE_LATER", () => {
  const db: any = makeCoreDb();
  restockProduct(db, seller, { product_id: "prod_a", quantity: 10, client_operation_id: "rs-qr-1" });
  db.stores[0].payment_settings.enable_bank_transfer = true;
  db.stores[0].shipping_settings.enable_quote_later = true;
  db.stores[0].advanced_payment_settings = {
    store_id: "store_core",
    enabled_methods: ["VIETQR", "COD"],
    default_method: "VIETQR",
    active_payment_account_id: "acc_qr_1",
  };
  db.stores[0].advanced_fulfillment_settings = {
    store_id: "store_core",
    enabled_methods: ["DELIVERY", "STORE_PICKUP", "SHIPPING_QUOTE_LATER"],
    default_method: "DELIVERY",
    fee_rule_type: "FIXED",
    fixed_fee: 15000,
    free_shipping_threshold: 500000,
  };
  db.paymentAccounts.push({
    id: "acc_qr_1",
    actor_id: "seller_core",
    actor_type: "PERSONAL",
    bank_bin: "970436",
    bank_name: "Vietcombank",
    bank_short_name: "VCB",
    account_number: "9988776655",
    account_name: "NGUYEN VAN SELLER",
    is_default: true,
    verification_status: "UNVERIFIED",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const order = createOfferOrder(db, guest, {
    client_operation_id: "ord-qr-ql-1",
    store_id: "store_core",
    customer_name: "Buyer QR",
    customer_phone: "0901234567",
    fulfillment_method_type: "SHIPPING_QUOTE_LATER",
    shipping_method_id: "sm-quote-later",
    shipping_address: { full_address: "456 Nguyen Trai" },
    payment_method: "VIETQR",
    items: [{ offer_id: "offer_phys_menu", offer_item_id: "item_a", quantity: 2 }],
  });

  assert.equal(order.subtotal, 50000);
  assert.equal(order.shipping_fee, 0);
  assert.equal(order.total_amount, 50000);
  assert.equal(order.shipping_status, "QUOTING");
  assert.ok(order.payment?.qr_code_url?.includes("970436-9988776655-compact2.png"), "QR URL should target seller VCB account");
  assert.ok(order.payment?.qr_code_url?.includes("amount=50000"), "Initial QR URL should embed subtotal amount=50000");

  const quotedOrder = quoteOrderShipping(db, seller, {
    order_id: order.id,
    shipping_fee: 40000,
    expected_version: order.version,
    client_operation_id: "quote-qr-1",
  });
  assert.equal(quotedOrder.shipping_status, "QUOTED");
  assert.equal(quotedOrder.total_amount, 90000);
  assert.ok(quotedOrder.payment?.qr_code_url?.includes("amount=90000"), "Quoted QR URL should update to amount=90000");
});

test("syncStoreWithPaymentAccounts creates a new store when seller has none, validates name/slug, and blocks foreign modification", () => {
  const emptyDb: any = {
    stores: [],
    paymentAccounts: [],
    offers: [],
    sellerProfiles: {},
    template_licenses: [],
  };

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(emptyDb, seller, {
        store: { id: "store_seller_core", store_name: "   ", slug: "valid-slug" },
      }),
    (err: any) => err instanceof CommandError && err.code === "INVALID_STORE_NAME" && err.status === 400
  );

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(emptyDb, seller, {
        store: { id: "store_seller_core", store_name: "Valid Shop", slug: "!!!" },
      }),
    (err: any) => err instanceof CommandError && err.code === "INVALID_STORE_SLUG" && err.status === 400
  );

  const created = syncStoreWithPaymentAccounts(emptyDb, seller, {
    store: {
      id: "store_seller_core",
      store_name: "Fresh Store Zero",
      slug: "Fresh Store Zero QA",
    },
  });
  assert.equal(emptyDb.stores.length, 1);
  assert.equal(created.store.owner_actor_id, seller.actor_id);
  assert.equal(created.store.organization_id, seller.actor_id);
  assert.equal(created.store.slug, "fresh-store-zero-qa");

  const foreignSeller = { actor_id: "other_seller", role: "seller" as const, scope_id: "seller:other_seller" };
  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(emptyDb, foreignSeller, {
        store: { id: created.store.id, store_name: "Hijack" },
      }),
    (err: any) => err instanceof CommandError && err.code === "STORE_FORBIDDEN" && err.status === 403
  );
});

test("syncStoreWithPaymentAccounts maps fallback store_<actor_id> to existing personal store with legacy id and auto/empty slug", () => {
  const legacyDb: any = {
    stores: [
      {
        id: "store_legacy_999",
        owner_actor_id: seller.actor_id,
        owner_actor_type: "PERSONAL",
        organization_id: seller.actor_id,
        store_name: "",
        slug: "auto",
        is_active: true,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    paymentAccounts: [],
    offers: [],
  };

  const saved = syncStoreWithPaymentAccounts(legacyDb, seller, {
    store: {
      id: `store_${seller.actor_id}`,
      owner_actor_type: "PERSONAL",
      store_name: "ABC",
      slug: "abc",
    },
  });
  assert.equal(legacyDb.stores.length, 1);
  assert.equal(saved.store.id, "store_legacy_999");
  assert.equal(saved.store.store_name, "ABC");
  assert.equal(saved.store.slug, "abc");

  // Once real slug is set, changing slug is still locked
  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(legacyDb, seller, {
        store: { id: "store_legacy_999", slug: "xyz" },
      }),
    (err: any) => err instanceof CommandError && err.code === "STORE_SLUG_LOCKED" && err.status === 400
  );
});

test("recordPayment settles COD_PENDING order to PAID once and replays idempotently without duplicate ledger", () => {
  const db: any = makeCoreDb();
  restockProduct(db, seller, { product_id: "prod_a", quantity: 5, client_operation_id: "rs-cod-1" });
  const codOrder = createOfferOrder(db, guest, {
    client_operation_id: "ord-cod-collect-1",
    store_id: "store_core",
    customer_name: "Buyer COD",
    customer_phone: "0901234567",
    fulfillment_method_type: "DELIVERY",
    shipping_address: { full_address: "100 Le Loi" },
    payment_method: "COD",
    items: [{ offer_id: "offer_phys_menu", offer_item_id: "item_a", quantity: 2 }],
  });
  assert.equal(codOrder.payment?.payment_status, "COD_PENDING");

  const first = recordPayment(db, seller, {
    order_id: codOrder.id,
    amount: codOrder.total_amount,
    provider_reference: `test-pay:${codOrder.id}`,
    payment_method: "COD",
    client_operation_id: "cod-pay-1",
    is_simulation: true,
  });
  assert.equal(first.order.payment_status, "PAID");
  assert.equal(first.order.payment?.payment_status, "PAID");
  assert.equal(db.ledger.length, 1);

  const replay = recordPayment(db, seller, {
    order_id: codOrder.id,
    amount: codOrder.total_amount,
    provider_reference: `test-pay:${codOrder.id}`,
    payment_method: "COD",
    client_operation_id: "cod-pay-2",
    is_simulation: true,
  });
  assert.equal(replay.order.payment_status, "PAID");
  assert.equal(db.ledger.length, 1, "Replaying payment for same order must not create duplicate ledger entry");
});
