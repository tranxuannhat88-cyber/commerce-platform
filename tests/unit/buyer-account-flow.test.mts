import test from "node:test";
import assert from "node:assert/strict";
import {
  clearCartsOnNormalLogout,
  mergeCartItems,
  prepareAccountSwitchTransfer,
  readCheckoutFormDraft,
  readStoreCart,
  readSwitchTransfer,
  syncCartWithServerOffers,
  writeCheckoutFormDraft,
  writeStoreCart,
  type StorageLike,
  type StoredCartItem,
} from "../../lib/client/buyer-cart-storage.ts";
import { createOfferOrder } from "../../lib/server/order-commands.ts";
import { isOrderOwnedByBuyerUser, serializeBuyerOrder } from "../../lib/server/buyer-order-serializer.ts";
import type { Offer } from "../../types/index.ts";

function makeStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; },
  };
}

function makeOffer(id: string, price: number): Offer {
  return {
    id,
    organization_id: "actor_seller_1",
    store_id: "store_1",
    offer_type: "PRODUCT",
    name: `San pham ${id}`,
    slug: `sp-${id}`,
    price,
    status: "ACTIVE",
    inventory_tracking: true,
    product_id: `prod_${id}`,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

test("DEC-MUA-02: carts are isolated per store and account switch strips PII", () => {
  const storage = makeStorage();
  const itemA: StoredCartItem = { offer: makeOffer("off_a", 100000), quantity: 2 };
  const itemB: StoredCartItem = { offer: makeOffer("off_b", 50000), quantity: 1 };

  writeStoreCart(storage, "shop-a", "usr_a", [itemA]);
  writeStoreCart(storage, "shop-b", "usr_a", [itemB]);
  assert.equal(readStoreCart(storage, "shop-a", "usr_a").length, 1);
  assert.equal(readStoreCart(storage, "shop-a", "usr_a")[0].offer.id, "off_a");
  assert.equal(readStoreCart(storage, "shop-b", "usr_a")[0].offer.id, "off_b");

  writeCheckoutFormDraft(storage, "usr_a", "shop-a", {
    customerName: "Nguyen Van A",
    customerPhone: "0901111111",
    customerEmail: "a@example.com",
    shippingAddress: "123 Le Loi",
    customerNotes: "Ghi chu rieng A",
  });

  prepareAccountSwitchTransfer(storage, "shop-a", "usr_a", true, [itemA]);
  assert.equal(readCheckoutFormDraft(storage, "usr_a", "shop-a"), null);
  const transfer = readSwitchTransfer(storage, "shop-a");
  assert.ok(transfer);
  assert.equal(transfer.items.length, 1);
  assert.equal(transfer.items[0].quantity, 2);

  // Merge with existing cart of usr_b sums duplicate quantities
  const merged = mergeCartItems([{ offer: makeOffer("off_a", 100000), quantity: 3 }], transfer.items);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].quantity, 5);

  // Normal logout clears user carts & drafts
  writeStoreCart(storage, "shop-a", "usr_b", merged);
  clearCartsOnNormalLogout(storage, "usr_b");
  assert.equal(readStoreCart(storage, "shop-a", "usr_b").length, 0);
});

test("DEC-MUA-02C: syncCartWithServerOffers detects price changes and keeps unavailable items", () => {
  const oldItem: StoredCartItem = { offer: makeOffer("off_1", 100000), quantity: 1 };
  const missingItem: StoredCartItem = { offer: makeOffer("off_gone", 80000), quantity: 1 };
  const freshOffer = makeOffer("off_1", 125000);

  const { updatedItems, priceChanges } = syncCartWithServerOffers([oldItem, missingItem], [freshOffer]);
  assert.equal(updatedItems.length, 2);
  assert.equal(priceChanges.length, 1);
  assert.equal(priceChanges[0].old_price, 100000);
  assert.equal(priceChanges[0].new_price, 125000);
  assert.equal(updatedItems[1].offer.is_available, false);
});

test("DEC-MUA-02C & DEC-MUA-08A: server attaches buyer_user_id, rejects PRICE_CHANGED, and replays committed order even after price change", () => {
  const db: any = {
    stores: [
      {
        id: "store_1",
        owner_actor_id: "actor_seller_1",
        organization_id: "actor_seller_1",
        store_name: "Shop Test",
        slug: "shop-test",
        is_active: true,
        shipping_settings: { shipping_enabled: true, default_fixed_fee: 30000 },
        payment_settings: { enable_cod: true },
      },
    ],
    products: [
      {
        id: "prod_1",
        store_id: "store_1",
        organization_id: "actor_seller_1",
        warehouse_id: "wh_1",
        name: "SP 1",
        price: 100000,
        cost_price: 60000,
        product_status: "ACTIVE",
        is_available: true,
        availability_status: "IN_STOCK",
        inventory_tracking: true,
        on_hand_quantity: 10,
        reserved_quantity: 0,
        available_quantity: 10,
      },
    ],
    offers: [
      {
        id: "off_1",
        store_id: "store_1",
        organization_id: "actor_seller_1",
        offer_type: "PRODUCT",
        name: "SP 1",
        slug: "sp-1",
        price: 100000,
        status: "ACTIVE",
        inventory_tracking: true,
        product_id: "prod_1",
      },
    ],
    orders: [],
    idempotency_records: {},
    inventoryMovements: [],
    ledger: [],
    paymentAccounts: [],
    shippingMethods: [],
    shippingZones: [],
  };

  const buyerActor = {
    actor_id: "actor_usr_buyer1",
    role: "buyer" as const,
    scope_id: "user:usr_buyer1:order",
    user_id: "usr_buyer1",
  };

  // 0. Missing expected_pricing or invalid types -> 400 EXPECTED_PRICING_REQUIRED, 0 orders, 0 stock reserved
  assert.throws(
    () =>
      createOfferOrder(db, buyerActor, {
        client_operation_id: "op_missing_pricing",
        store_id: "store_1",
        items: [{ offer_id: "off_1", quantity: 1 }],
        customer_name: "Khach A",
        customer_phone: "0901234567",
        fulfillment_method_type: "DELIVERY",
        shipping_address: { full_address: "123 Le Loi, Q1" },
        payment_method: "COD",
      }),
    (err: any) => err?.code === "EXPECTED_PRICING_REQUIRED" && err?.status === 400
  );
  assert.equal(db.orders.length, 0);
  assert.equal(db.products[0].reserved_quantity, 0);

  // 1. Price mismatch before creation -> 409 PRICE_CHANGED, 0 orders created, stock untouched
  assert.throws(
    () =>
      createOfferOrder(db, buyerActor, {
        client_operation_id: "op_price_mismatch",
        store_id: "store_1",
        items: [{ offer_id: "off_1", quantity: 1 }],
        expected_pricing: {
          subtotal: 90000,
          shipping_fee: 30000,
          total_amount: 120000,
          items: [{ offer_id: "off_1", unit_price: 90000, quantity: 1 }],
        },
        customer_name: "Khach A",
        customer_phone: "0901234567",
        fulfillment_method_type: "DELIVERY",
        shipping_address: { full_address: "123 Le Loi, Q1" },
        payment_method: "COD",
      }),
    (err: any) => err?.code === "PRICE_CHANGED" && err?.status === 409
  );
  assert.equal(db.orders.length, 0);
  assert.equal(db.products[0].reserved_quantity, 0);

  // 2. Valid order attaches buyer_user_id
  const validInput = {
    client_operation_id: "op_valid_1",
    store_id: "store_1",
    items: [{ offer_id: "off_1", quantity: 2 }],
    expected_pricing: {
      subtotal: 200000,
      shipping_fee: 30000,
      total_amount: 230000,
      items: [{ offer_id: "off_1", unit_price: 100000, quantity: 2 }],
    },
    customer_name: "Khach A",
    customer_phone: "0901234567",
    fulfillment_method_type: "DELIVERY" as const,
    shipping_address: { full_address: "123 Le Loi, Q1" },
    payment_method: "COD" as const,
  };
  const created = createOfferOrder(db, buyerActor, validInput);
  assert.equal(created.buyer_user_id, "usr_buyer1");
  assert.equal(created.total_amount, 230000);
  assert.equal(db.products[0].reserved_quantity, 2);

  // 3. Even if shop changes price AFTER order committed, replaying same client_operation_id recovers committed order without duplicate
  db.offers[0].price = 150000;
  const replayed = createOfferOrder(db, buyerActor, validInput);
  assert.equal(replayed.id, created.id);
  assert.equal(db.orders.length, 1);
  assert.equal(db.products[0].reserved_quantity, 2);

  // 3b. Same client_operation_id with DIFFERENT payload -> 409 ERR_IDEMPOTENCY_PAYLOAD_MISMATCH
  assert.throws(
    () =>
      createOfferOrder(db, buyerActor, {
        ...validInput,
        customer_name: "Different Name",
      }),
    (err: any) => err?.code === "ERR_IDEMPOTENCY_PAYLOAD_MISMATCH" && err?.status === 409
  );

  // 4. Buyer-safe serializer strips cost_price and internal_notes, and ownership ignores customer_id fallback
  const buyerView = serializeBuyerOrder({ ...created, internal_notes: "bi mat shop" }, db.stores[0], []);
  assert.equal("internal_notes" in buyerView, false);
  assert.equal("cost_price" in buyerView.items[0], false);
  assert.equal(isOrderOwnedByBuyerUser(created, "usr_buyer1"), true);
  assert.equal(isOrderOwnedByBuyerUser({ ...created, buyer_user_id: undefined, customer_id: "usr_buyer1" }, "usr_buyer1"), false);
});
