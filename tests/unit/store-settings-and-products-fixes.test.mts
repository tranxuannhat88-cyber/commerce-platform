import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isFreeShippingThresholdEnabled,
  FulfillmentService,
} from "../../lib/services/fulfillment-service.ts";
import { ShippingCalculationService } from "../../lib/shipping/engine.ts";
import type { Offer, Store } from "../../types/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

function makeStore(freeThreshold: number): Store {
  const enabled = freeThreshold > 0;
  const settings = {
    store_id: "store_td43",
    enabled_methods: ["DELIVERY", "STORE_PICKUP"] as Store["advanced_fulfillment_settings"] extends infer T
      ? T extends { enabled_methods: infer M }
        ? M
        : never
      : never,
    default_method: "DELIVERY" as const,
    fee_rule_type: enabled ? ("FREE_THRESHOLD" as const) : ("FIXED" as const),
    fixed_fee: 30000,
    free_shipping_threshold: freeThreshold,
    enable_fixed_fee: true,
    enable_free_threshold: enabled,
    zones: [],
  };

  return {
    id: "store_td43",
    organization_id: "org_td43",
    owner_actor_id: "org_td43",
    store_name: "Store TD43",
    slug: "store-td43",
    is_active: true,
    shipping_settings: {
      shipping_enabled: true,
      default_fixed_fee: 30000,
      free_shipping_threshold: freeThreshold,
    },
    fulfillment_settings: settings,
    advanced_fulfillment_settings: settings,
    created_at: "2026-11-19T00:00:00.000Z",
    updated_at: "2026-11-19T00:00:00.000Z",
  };
}

function makeInheritedOffer(): Offer {
  return {
    id: "off_td43",
    organization_id: "org_td43",
    store_id: "store_td43",
    offer_type: "PRODUCT",
    name: "Sản phẩm kế thừa freeship",
    slug: "san-pham-ke-thua-freeship",
    price: 100000,
    status: "ACTIVE",
    fulfillment_override: {
      mode: "STORE_DEFAULT",
    },
    created_at: "2026-11-19T00:00:00.000Z",
    updated_at: "2026-11-19T00:00:00.000Z",
  };
}

test("TD43: inherited store freeship threshold applies <200k => 30k, =200k => 0, >200k => 0, and 0 => 30k", () => {
  const storeWithFreeship = makeStore(200000);
  const offer = makeInheritedOffer();

  assert.equal(
    isFreeShippingThresholdEnabled(storeWithFreeship.advanced_fulfillment_settings!),
    true
  );

  for (const [subtotal, expectedFee] of [
    [199000, 30000],
    [200000, 0],
    [250000, 0],
  ] as const) {
    const engineRes = ShippingCalculationService.calculate({
      store: storeWithFreeship,
      offer,
      items: [{ id: offer.id, name: offer.name, price: subtotal, quantity: 1, offer_type: "PRODUCT" }],
      subtotal,
    });
    const fulfillmentRes = FulfillmentService.getEffectiveFulfillmentMethods(
      storeWithFreeship,
      offer,
      subtotal
    );
    const delivery = fulfillmentRes.methods.find((m) => m.type === "DELIVERY");
    assert.equal(engineRes.final_shipping_fee, expectedFee, `engine subtotal=${subtotal}`);
    assert.equal(delivery?.shipping_fee, expectedFee, `fulfillment subtotal=${subtotal}`);
  }

  const storeDisabled = makeStore(0);
  assert.equal(
    isFreeShippingThresholdEnabled(storeDisabled.advanced_fulfillment_settings!),
    false
  );
  const disabledEngineRes = ShippingCalculationService.calculate({
    store: storeDisabled,
    offer,
    items: [{ id: offer.id, name: offer.name, price: 300000, quantity: 1, offer_type: "PRODUCT" }],
    subtotal: 300000,
  });
  const disabledFulfillmentRes = FulfillmentService.getEffectiveFulfillmentMethods(
    storeDisabled,
    offer,
    300000
  );
  assert.equal(disabledEngineRes.final_shipping_fee, 30000);
  assert.equal(disabledFulfillmentRes.methods.find((m) => m.type === "DELIVERY")?.shipping_fee, 30000);
});

test("TD33 & TD43 & Dot 2: store-settings removes bank verification badges, wires QR/edit modal, and syncs freeship flags", () => {
  const storeSettingsPath = path.join(REPO_ROOT, "app", "(dashboard)", "store-settings", "page.tsx");
  const source = fs.readFileSync(storeSettingsPath, "utf8");

  // Dot 2: bank verification badges removed
  assert.doesNotMatch(source, /Chưa xác minh/);
  assert.doesNotMatch(source, /Đã Xác Thực/);
  assert.match(source, /Đang tạm ngưng/);

  // TD33: edit bank account button & updatePaymentAccount wiring
  assert.match(source, /updatePaymentAccount/);
  assert.match(source, /handleOpenEditAccount/);
  assert.match(source, /handleUpdateAccount/);
  assert.match(source, /<span>Sửa<\/span>/);

  // TD43: free_shipping_threshold input & save normalize enable_free_threshold and fee_rule_type
  assert.match(source, /enable_free_threshold:\s*nextVal > 0/);
  assert.match(source, /fee_rule_type:\s*nextVal > 0 \? "FREE_THRESHOLD" : "FIXED"/);
  assert.match(source, /enable_free_threshold:\s*hasFreeThreshold/);
});

test("TD12: /api/inventory/products parses and persists product attachments on create and update", () => {
  const productsRoutePath = path.join(REPO_ROOT, "app", "api", "inventory", "products", "route.ts");
  const source = fs.readFileSync(productsRoutePath, "utf8");

  assert.match(source, /attachments\?:\s*ProductAttachmentInput\[\]/);
  assert.match(source, /candidate\.file_url === "string"[\s\S]*candidate\.url === "string"/);
  assert.match(source, /const attachments:\s*OfferAttachment\[\]\s*\|\s*undefined/);
  assert.match(source, /:\s*existing\?\.attachments/);
  assert.match(source, /gallery:\s*input\.gallery,\s*\r?\n\s*attachments,/);

  const offersPagePath = path.join(REPO_ROOT, "app", "(dashboard)", "sell", "offers", "page.tsx");
  const offersSource = fs.readFileSync(offersPagePath, "utf8");
  assert.match(offersSource, /attachments:\s*\(libProdItem\.enable_attachments \|\| libProdItem\.attachments\.length > 0\) \? libProdItem\.attachments : \[\]/);
});
