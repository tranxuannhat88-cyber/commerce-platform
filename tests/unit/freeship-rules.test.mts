import test from "node:test";
import assert from "node:assert/strict";
import { isFreeShippingThresholdEnabled, FulfillmentService } from "../../lib/services/fulfillment-service.ts";
import { ShippingCalculationService } from "../../lib/shipping/engine.ts";
import { createOfferOrder } from "../../lib/server/order-commands.ts";

test("isFreeShippingThresholdEnabled handles false, true, and undefined consistently", () => {
  assert.equal(
    isFreeShippingThresholdEnabled({
      enable_free_threshold: false,
      fee_rule_type: "FREE_THRESHOLD",
      free_shipping_threshold: 500000,
    }),
    false
  );
  assert.equal(
    isFreeShippingThresholdEnabled({
      enable_free_threshold: true,
      fee_rule_type: "FIXED",
      free_shipping_threshold: 500000,
    }),
    true
  );
  assert.equal(
    isFreeShippingThresholdEnabled({
      enable_free_threshold: true,
      fee_rule_type: "FIXED",
      free_shipping_threshold: 0,
    }),
    false
  );
  assert.equal(
    isFreeShippingThresholdEnabled({
      enable_free_threshold: undefined,
      fee_rule_type: "FIXED",
      free_shipping_threshold: 500000,
    }),
    false
  );
  assert.equal(
    isFreeShippingThresholdEnabled({
      enable_free_threshold: undefined,
      fee_rule_type: "FREE_THRESHOLD",
      free_shipping_threshold: 500000,
    }),
    true
  );
});

test("ShippingCalculationService and FulfillmentService agree when fee_rule_type is FIXED or enable_free_threshold is false", () => {
  const store: any = {
    id: "store_1",
    organization_id: "org_1",
    owner_actor_id: "org_1",
    store_name: "Test Store",
    is_active: true,
    shipping_settings: {
      shipping_enabled: true,
      default_fixed_fee: 30000,
      free_shipping_threshold: 500000,
    },
    fulfillment_settings: {
      store_id: "store_1",
      enabled_methods: ["DELIVERY"],
      default_method: "DELIVERY",
      fee_rule_type: "FIXED",
      fixed_fee: 30000,
      free_shipping_threshold: 500000,
      enable_free_threshold: false,
      zones: [],
    },
    advanced_fulfillment_settings: {
      store_id: "store_1",
      enabled_methods: ["DELIVERY"],
      default_method: "DELIVERY",
      fee_rule_type: "FIXED",
      fixed_fee: 30000,
      free_shipping_threshold: 500000,
      enable_free_threshold: false,
      zones: [],
    },
  };

  const subtotal = 600000;
  const engineRes = ShippingCalculationService.calculate({
    store,
    items: [{ id: "off_1", name: "SP", price: 600000, quantity: 1, offer_type: "PRODUCT" }],
    subtotal,
  });
  const fulfillmentRes = FulfillmentService.getEffectiveFulfillmentMethods(store, undefined, subtotal);
  const deliveryMethod = fulfillmentRes.methods.find((m) => m.type === "DELIVERY");

  assert.equal(engineRes.final_shipping_fee, 30000);
  assert.equal(deliveryMethod?.shipping_fee, 30000);
});

test("createOfferOrder passes subtotal (not subtotal + shippingFee) to FulfillmentService.createOrderFulfillmentSnapshot", () => {
  const db: any = {
    stores: [
      {
        id: "store_1",
        owner_actor_id: "seller_1",
        organization_id: "seller_1",
        store_name: "Store 1",
        is_active: true,
        shipping_settings: {
          shipping_enabled: true,
          default_fixed_fee: 30000,
          free_shipping_threshold: 500000,
        },
        advanced_fulfillment_settings: {
          store_id: "store_1",
          enabled_methods: ["DELIVERY"],
          default_method: "DELIVERY",
          fee_rule_type: "FREE_THRESHOLD",
          enable_free_threshold: true,
          fixed_fee: 30000,
          free_shipping_threshold: 500000,
          zones: [],
        },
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
        name: "SP 480k",
        price: 480000,
        cost_price: 200000,
      },
    ],
    products: [
      {
        id: "prod_1",
        organization_id: "seller_1",
        store_id: "store_1",
        warehouse_id: "wh_1",
        name: "SP 480k",
        inventory_tracking: false,
      },
    ],
    orders: [],
    idempotency_records: {},
    inventoryMovements: [],
    ledger: [],
    paymentAccounts: [],
  };

  const order = createOfferOrder(
    db,
    { actor_id: "guest_1", role: "guest", scope_id: "guest:guest_1" },
    {
      client_operation_id: "op_fs_1",
      store_id: "store_1",
      items: [{ offer_id: "off_1", quantity: 1 }],
      customer_name: "Khach",
      customer_phone: "0901112223",
      fulfillment_method_type: "DELIVERY",
      payment_method: "VIETQR",
      shipping_address: { full_address: "123 ABC", province: "TP.HCM" },
    }
  );

  // Subtotal 480,000 < 500,000 threshold -> shipping_fee is 30,000.
  // Fulfillment snapshot must ALSO record final_shipping_fee = 30,000 (not 0!).
  assert.equal(order.shipping_fee, 30000);
  assert.equal(order.total_amount, 510000);
  assert.equal(order.fulfillment_snapshot?.final_shipping_fee, 30000);
});


test("store with only shipping_settings defaults to FIXED (30,000d) in both ShippingCalculationService and FulfillmentService", () => {
  const storeOnlyShipping: any = {
    id: "store_only_ship",
    organization_id: "org_1",
    owner_actor_id: "org_1",
    store_name: "Only Shipping",
    is_active: true,
    shipping_settings: {
      shipping_enabled: true,
      default_fixed_fee: 30000,
      free_shipping_threshold: 500000,
    },
  };
  const subtotal = 600000;
  const eng = ShippingCalculationService.calculate({
    store: storeOnlyShipping,
    items: [{ id: "o1", name: "SP", price: 600000, quantity: 1, offer_type: "PRODUCT" }],
    subtotal,
  });
  const ff = FulfillmentService.getEffectiveFulfillmentMethods(storeOnlyShipping, undefined, subtotal);
  const deliv = ff.methods.find((m) => m.type === "DELIVERY");
  assert.equal(eng.final_shipping_fee, 30000);
  assert.equal(deliv?.shipping_fee, 30000);
});

test("store with fee_rule_type FREE returns 0 in both services and FREE in fulfillment snapshot", () => {
  const storeFree: any = {
    id: "store_free",
    organization_id: "org_1",
    owner_actor_id: "org_1",
    store_name: "Free Ship Store",
    is_active: true,
    shipping_settings: { shipping_enabled: true, default_fixed_fee: 30000 },
    advanced_fulfillment_settings: {
      store_id: "store_free",
      enabled_methods: ["DELIVERY"],
      default_method: "DELIVERY",
      fee_rule_type: "FREE",
      fixed_fee: 30000,
      free_shipping_threshold: 500000,
      zones: [],
    },
  };
  const eng = ShippingCalculationService.calculate({
    store: storeFree,
    items: [{ id: "o1", name: "SP", price: 100000, quantity: 1, offer_type: "PRODUCT" }],
    subtotal: 100000,
  });
  const ff = FulfillmentService.getEffectiveFulfillmentMethods(storeFree, undefined, 100000);
  const snap = FulfillmentService.createOrderFulfillmentSnapshot("DELIVERY", storeFree, undefined, 100000);
  assert.equal(eng.final_shipping_fee, 0);
  assert.equal(ff.methods.find((m) => m.type === "DELIVERY")?.shipping_fee, 0);
  assert.equal(snap.fee_rule_type, "FREE");
  assert.equal(snap.final_shipping_fee, 0);
});
