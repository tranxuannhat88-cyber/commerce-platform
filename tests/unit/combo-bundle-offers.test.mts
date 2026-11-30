import test from "node:test";
import assert from "node:assert/strict";
import { withAuthoritativeOfferAvailability } from "../../lib/server/offer-mapping.ts";
import { CommandError, createOfferOrder, transitionOrder } from "../../lib/server/order-commands.ts";
import { formatSellerErrorMessage } from "../../lib/client/seller-error-messages.ts";

const seller = { actor_id: "seller_combo", role: "seller" as const, scope_id: "seller:seller_combo" };
const buyer = { actor_id: "buyer_combo", role: "buyer" as const, scope_id: "buyer:buyer_combo", user_id: "usr_buyer_combo" };

function makeComboDb() {
  return {
    stores: [
      {
        id: "store_combo",
        organization_id: "org_combo",
        owner_actor_id: "seller_combo",
        slug: "combo-shop",
        store_name: "Combo Shop",
        is_active: true,
        payment_settings: {
          enable_cod: true,
          enable_bank_transfer: false,
        },
        shipping_settings: {
          shipping_enabled: true,
          enable_store_pickup: true,
          default_fixed_fee: 0,
        },
      },
    ],
    products: [
      {
        id: "prod_1",
        organization_id: "org_combo",
        store_id: "store_combo",
        warehouse_id: "warehouse_local_default",
        name: "San pham A",
        price: 300000,
        cost_price: 180000,
        inventory_tracking: true,
        on_hand_quantity: 5,
        reserved_quantity: 0,
        available_quantity: 5,
        product_status: "ACTIVE",
        availability_status: "LOW_STOCK",
        is_available: true,
        variants: [],
      },
      {
        id: "prod_2",
        organization_id: "org_combo",
        store_id: "store_combo",
        warehouse_id: "warehouse_local_default",
        name: "San pham B",
        price: 200000,
        cost_price: 110000,
        inventory_tracking: true,
        on_hand_quantity: 10,
        reserved_quantity: 0,
        available_quantity: 10,
        product_status: "ACTIVE",
        availability_status: "IN_STOCK",
        is_available: true,
        variants: [],
      },
    ],
    offers: [
      {
        id: "offer_combo_1",
        store_id: "store_combo",
        store_slug: "combo-shop",
        organization_id: "org_combo",
        offer_type: "PRODUCT",
        offer_structure: "MENU_CATALOG",
        is_combo: true,
        combo_original_total: 700000, // 1*300k + 2*200k
        combo_discount_percent: 20,
        combo_discount_mode: "PERCENT",
        name: "Combo Tiet Kiem AB",
        slug: "combo-tiet-kiem-ab",
        price: 560000, // 700k * 0.8
        compare_at_price: 700000,
        status: "ACTIVE",
        inventory_tracking: true,
        items: [
          {
            id: "c_item_1",
            name: "San pham A",
            offer_type: "PRODUCT",
            product_id: "prod_1",
            bundle_quantity: 1,
            inventory_tracking: true,
            price: 300000,
          },
          {
            id: "c_item_2",
            name: "San pham B",
            offer_type: "PRODUCT",
            product_id: "prod_2",
            bundle_quantity: 2,
            inventory_tracking: true,
            price: 200000,
          },
        ],
      },
    ],
    orders: [],
    paymentAccounts: [],
    inventoryMovements: [],
    ledger: [],
    idempotency_records: {},
  };
}

test("withAuthoritativeOfferAvailability computes bundle stock across combo components", () => {
  const db = makeComboDb();
  // prod_1 has 5 (bundle_qty 1 -> 5 combos), prod_2 has 10 (bundle_qty 2 -> 5 combos)
  const projected = withAuthoritativeOfferAvailability(db as any, db.offers[0] as any);
  assert.equal(projected.is_available, true);
  assert.equal(projected.available_quantity, 5);

  // If prod_2 drops to 3 (bundle_qty 2 -> max 1 combo)
  db.products[1].on_hand_quantity = 3;
  db.products[1].available_quantity = 3;
  const projectedLimited = withAuthoritativeOfferAvailability(db as any, db.offers[0] as any);
  assert.equal(projectedLimited.is_available, true);
  assert.equal(projectedLimited.available_quantity, 1);

  // If prod_2 drops to 0 -> whole combo is OUT_OF_STOCK
  db.products[1].on_hand_quantity = 0;
  db.products[1].available_quantity = 0;
  const projectedEmpty = withAuthoritativeOfferAvailability(db as any, db.offers[0] as any);
  assert.equal(projectedEmpty.is_available, false);
  assert.equal(projectedEmpty.available_quantity, 0);
  assert.equal(projectedEmpty.availability_status, "OUT_OF_STOCK");
});

test("Combo order rejects splitting individual items and reserves/deducts/releases all components atomically", () => {
  const db = makeComboDb();

  // 1. Rejects partial purchase by offer_item_id
  assert.throws(
    () =>
      createOfferOrder(db as any, buyer as any, {
        client_operation_id: "op_split_combo",
        store_id: "store_combo",
        items: [{ offer_id: "offer_combo_1", offer_item_id: "c_item_1", quantity: 1 }],
        expected_pricing: {
          subtotal: 300000,
          shipping_fee: 0,
          total_amount: 300000,
          items: [{ offer_id: "offer_combo_1", offer_item_id: "c_item_1", unit_price: 300000, quantity: 1 }],
        },
        customer_name: "Khach Mua Combo",
        customer_phone: "0987654321",
        fulfillment_method_type: "STORE_PICKUP",
        payment_method: "COD",
      }),
    (err: any) => err instanceof CommandError && err.code === "COMBO_WHOLE_BUNDLE_REQUIRED" && err.status === 409
  );

  // 2. Rejects ordering 6 combos (needs 6 of prod_1 & 12 of prod_2, only 5 & 10 available)
  assert.throws(
    () =>
      createOfferOrder(db as any, buyer as any, {
        client_operation_id: "op_over_combo",
        store_id: "store_combo",
        items: [{ offer_id: "offer_combo_1", quantity: 6 }],
        expected_pricing: {
          subtotal: 3360000,
          shipping_fee: 0,
          total_amount: 3360000,
          items: [{ offer_id: "offer_combo_1", unit_price: 560000, quantity: 6 }],
        },
        customer_name: "Khach Mua Combo",
        customer_phone: "0987654321",
        fulfillment_method_type: "STORE_PICKUP",
        payment_method: "COD",
      }),
    (err: any) => err instanceof CommandError && err.code === "INSUFFICIENT_STOCK" && err.status === 409
  );
  assert.equal(db.products[0].reserved_quantity, 0);
  assert.equal(db.products[1].reserved_quantity, 0);

  // 3. Ordering 2 whole combos reserves 2 of prod_1 and 4 of prod_2 at combo price 560,000 * 2 = 1,120,000
  const order = createOfferOrder(db as any, buyer as any, {
    client_operation_id: "op_buy_2_combos",
    store_id: "store_combo",
    items: [{ offer_id: "offer_combo_1", quantity: 2 }],
    expected_pricing: {
      subtotal: 1120000,
      shipping_fee: 0,
      total_amount: 1120000,
      items: [{ offer_id: "offer_combo_1", unit_price: 560000, quantity: 2 }],
    },
    customer_name: "Khach Mua Combo",
    customer_phone: "0987654321",
    shipping_address: { full_address: "123 Duong Combo, Ha Noi" },
    fulfillment_method_type: "DELIVERY",
    payment_method: "COD",
  });
  assert.equal(order.subtotal, 1120000);
  assert.equal(order.total_amount, 1120000);
  assert.equal(order.items[0].cost_price, 400000); // 1*180k + 2*110k per combo
  assert.equal(db.products[0].reserved_quantity, 2);
  assert.equal(db.products[0].available_quantity, 3);
  assert.equal(db.products[1].reserved_quantity, 4);
  assert.equal(db.products[1].available_quantity, 6);

  // 4. Transition to DELIVERING -> COMPLETED deducts on_hand & reserved across BOTH products
  const conf = transitionOrder(db as any, seller as any, {
    order_id: order.id,
    target_status: "CONFIRMED",
    expected_version: 1,
    client_operation_id: "op_conf_combo",
  });
  const prep = transitionOrder(db as any, seller as any, {
    order_id: order.id,
    target_status: "PREPARING",
    expected_version: conf.version,
    client_operation_id: "op_prep_combo",
  });
  const deliv = transitionOrder(db as any, seller as any, {
    order_id: order.id,
    target_status: "DELIVERING",
    expected_version: prep.version,
    client_operation_id: "op_deliv_combo",
  });
  transitionOrder(db as any, seller as any, {
    order_id: order.id,
    target_status: "COMPLETED",
    expected_version: deliv.version,
    client_operation_id: "op_comp_combo",
  });
  assert.equal(db.products[0].on_hand_quantity, 3);
  assert.equal(db.products[0].reserved_quantity, 0);
  assert.equal(db.products[1].on_hand_quantity, 6);
  assert.equal(db.products[1].reserved_quantity, 0);

  // 5. Place 1 more combo and CANCEL -> releases reserved back cleanly
  const order2 = createOfferOrder(db as any, buyer as any, {
    client_operation_id: "op_buy_1_cancel",
    store_id: "store_combo",
    items: [{ offer_id: "offer_combo_1", quantity: 1 }],
    expected_pricing: {
      subtotal: 560000,
      shipping_fee: 0,
      total_amount: 560000,
      items: [{ offer_id: "offer_combo_1", unit_price: 560000, quantity: 1 }],
    },
    customer_name: "Khach Huy Combo",
    customer_phone: "0987654321",
    shipping_address: { full_address: "123 Duong Combo, Ha Noi" },
    fulfillment_method_type: "DELIVERY",
    payment_method: "COD",
  });
  assert.equal(db.products[0].reserved_quantity, 1);
  assert.equal(db.products[1].reserved_quantity, 2);
  transitionOrder(db as any, seller as any, {
    order_id: order2.id,
    target_status: "CANCELLED",
    expected_version: order2.version,
    client_operation_id: "op_cancel_combo",
  });
  assert.equal(db.products[0].reserved_quantity, 0);
  assert.equal(db.products[0].available_quantity, 3);
  assert.equal(db.products[1].reserved_quantity, 0);
  assert.equal(db.products[1].available_quantity, 6);
});

test("formatSellerErrorMessage translates CANONICAL_PRODUCT_REQUIRED and uppercase codes into clear Vietnamese", () => {
  const canonicalMsg = formatSellerErrorMessage(new Error("CANONICAL_PRODUCT_REQUIRED"));
  assert.match(canonicalMsg, /Thư viện sản phẩm gốc/);
  assert.doesNotMatch(canonicalMsg, /CANONICAL_PRODUCT_REQUIRED/);

  const stockMsg = formatSellerErrorMessage(new Error("UNKNOWN_STOCK_MAPPING"));
  assert.match(stockMsg, /liên kết sản phẩm gốc/i);
  assert.doesNotMatch(stockMsg, /UNKNOWN_STOCK_MAPPING/);

  const immutableMsg = formatSellerErrorMessage({ code: "OFFER_MAPPING_IMMUTABLE", message: "raw" });
  assert.match(immutableMsg, /Không thể thay đổi liên kết sản phẩm gốc/);

  const unknownCodeMsg = formatSellerErrorMessage(new Error("SOME_NEW_ERROR_CODE"));
  assert.match(unknownCodeMsg, /Thao tác chưa hoàn tất/);
});
