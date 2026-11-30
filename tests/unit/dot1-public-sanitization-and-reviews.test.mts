import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  sanitizePublicAttributes,
  sanitizePublicFulfillmentOverride,
  sanitizePublicOffer,
  sanitizePublicPaymentAccounts,
  sanitizePublicPaymentOverride,
  sanitizePublicProduct,
  sanitizePublicSellerProfile,
  sanitizePublicStore,
} from "../../lib/server/public-storefront-serializer.ts";
import type { ActorPaymentAccount, Offer, Product, Store } from "../../types/index.ts";

test("sanitizePublicStore strips internal IDs, private contact, and private payment flags", () => {
  const rawStore = {
    id: "store_1",
    slug: "demo-store",
    store_name: "Demo Store",
    owner_actor_id: "actor_secret_owner",
    organization_id: "org_secret",
    business_phone: "0999888777",
    business_email: "priv@hinex.test",
    address: "123 Secret St",
    public_settings: {
      show_business_phone: false,
      show_business_email: false,
      show_full_address: false,
    },
    payment_settings: {
      enable_cod: true,
      enable_bank_transfer: false,
      bank_name: "MBBank",
      bank_bin: "970422",
      bank_account_no: "99123456",
      bank_account_name: "SECRET",
      auto_confirm_bank_transfer: true,
    },
    advanced_payment_settings: {
      allow_cod: true,
      allow_vietqr: false,
      secret_api_key: "sk_live_xxx",
    },
  } as unknown as Store;

  const pub = sanitizePublicStore(rawStore, {});
  assert.equal("owner_actor_id" in pub, false);
  assert.equal("organization_id" in pub, false);
  assert.equal("business_phone" in pub, false);
  assert.equal("business_email" in pub, false);
  assert.equal(pub.phone, undefined);
  assert.equal(pub.email, undefined);
  assert.equal(pub.address, undefined);
  assert.equal("auto_confirm_bank_transfer" in (pub.payment_settings || {}), false);
  assert.equal((pub.payment_settings as Record<string, unknown>)?.bank_account_no, undefined);
  assert.equal("secret_api_key" in (pub.advanced_payment_settings || {}), false);
});

test("sanitizePublicProduct and sanitizePublicOffer strip cost_price, reserved_quantity, and actor IDs", () => {
  const rawProduct = {
    id: "prod_1",
    store_id: "store_1",
    organization_id: "org_secret",
    owner_actor_id: "actor_secret",
    name: "Coffee",
    price: 50000,
    cost_price: 25000,
    margin_percent: 50,
    stock_quantity: 100,
    reserved_quantity: 12,
    available_quantity: 88,
    is_available: true,
    variants: [
      {
        id: "var_1",
        name: "500g",
        price: 50000,
        cost_price: 25000,
        stock_quantity: 100,
        reserved_quantity: 12,
        available_quantity: 88,
        is_available: true,
      },
    ],
  } as unknown as Product;

  const pubProd = sanitizePublicProduct(rawProduct);
  assert.equal("cost_price" in pubProd, false);
  assert.equal("margin_percent" in pubProd, false);
  assert.equal("reserved_quantity" in pubProd, false);
  assert.equal("stock_quantity" in pubProd, false);
  assert.equal("owner_actor_id" in pubProd, false);
  assert.equal("organization_id" in pubProd, false);
  assert.equal(pubProd.available_quantity, 88);
  const v0 = (pubProd.variants as Array<Record<string, unknown>>)[0];
  assert.equal("cost_price" in v0, false);
  assert.equal("reserved_quantity" in v0, false);
  assert.equal(v0.available_quantity, 88);

  const rawOffer = {
    id: "offer_1",
    slug: "coffee-deal",
    store_id: "store_1",
    store_slug: "demo-store",
    owner_actor_id: "actor_secret",
    organization_id: "org_secret",
    title: "Coffee Deal",
    status: "ACTIVE",
    visibility: "PUBLIC",
    items: [
      {
        id: "item_1",
        product_id: "prod_1",
        name: "Coffee",
        price: 50000,
        cost_price: 25000,
        reserved_quantity: 12,
        available_quantity: 88,
        is_available: true,
      },
    ],
  } as unknown as Offer;

  const pubOffer = sanitizePublicOffer(rawOffer);
  assert.equal("owner_actor_id" in pubOffer, false);
  assert.equal("organization_id" in pubOffer, false);
  const item0 = (pubOffer.items as Array<Record<string, unknown>>)[0];
  assert.equal("cost_price" in item0, false);
  assert.equal("reserved_quantity" in item0, false);
  assert.equal(item0.available_quantity, 88);
});

test("sanitizePublicPaymentAccounts hides accounts when allow_vietqr=false and strips actor_id", () => {
  const storeAllow = {
    id: "store_1",
    owner_actor_id: "actor_1",
    advanced_payment_settings: { allow_vietqr: true },
  } as unknown as Store;
  const storeDisallow = {
    id: "store_1",
    owner_actor_id: "actor_1",
    advanced_payment_settings: { allow_vietqr: false },
  } as unknown as Store;
  const accounts = [
    {
      id: "pa_1",
      actor_id: "actor_1",
      actor_type: "PERSONAL",
      bank_bin: "970422",
      bank_name: "MBBank",
      bank_short_name: "MB",
      account_number: "99123456",
      account_name: "NGUYEN VAN A",
      qr_template: "compact",
      is_default: true,
      status: "ACTIVE",
      verification_status: "VERIFIED",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "pa_2",
      actor_id: "actor_1",
      actor_type: "PERSONAL",
      bank_bin: "970422",
      bank_name: "MBBank",
      bank_short_name: "MB",
      account_number: "88123456",
      account_name: "SUSPENDED",
      qr_template: "compact",
      is_default: false,
      status: "ACTIVE",
      verification_status: "SUSPENDED",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ] as ActorPaymentAccount[];

  const pub = sanitizePublicPaymentAccounts(accounts, storeAllow);
  assert.equal(pub.length, 1);
  assert.equal("actor_id" in pub[0], false);
  assert.equal("verification_status" in pub[0], false);
  assert.equal(pub[0].account_number, "99123456");

  const blocked = sanitizePublicPaymentAccounts(accounts, storeDisallow);
  assert.equal(blocked.length, 0);
});

test("sanitizePublicSellerProfile strips phone, email, and actor_id", () => {
  const profile = sanitizePublicSellerProfile(
    {
      actor_id: "actor_secret",
      display_name: "Shop A",
      phone: "0999888777",
      email: "priv@hinex.test",
    },
    "Shop A",
    true
  );
  assert.deepEqual(profile, { display_name: "Shop A", verification_status: "VERIFIED" });
});

test("reviews and storefront offer routes enforce allowlist, auth, and pg persistence", () => {
  const reviewsSrc = fs.readFileSync("app/api/reviews/route.ts", "utf8");
  assert.match(reviewsSrc, /toPublicSafeReview/);
  assert.match(reviewsSrc, /GuestIdentityService\.maskCustomerName/);
  assert.match(reviewsSrc, /verifyWriteOrigin\(req\)/);
  assert.match(reviewsSrc, /requireAuthUser\(req\)/);
  assert.match(reviewsSrc, /assertActorAccess\(auth\.user/);
  assert.match(reviewsSrc, /runTransactionAsync/);

  const offerSrc = fs.readFileSync("app/api/storefront/offer/route.ts", "utf8");
  assert.match(offerSrc, /rawOffer\.status\s*!==\s*"ACTIVE"/);
  assert.match(offerSrc, /rawOffer\.visibility\s*!==\s*"PUBLIC"/);
  assert.match(offerSrc, /sanitizePublicOffer/);
  assert.match(offerSrc, /sanitizePublicStore/);
  assert.match(offerSrc, /sanitizePublicSellerProfile/);
  assert.match(offerSrc, /sanitizePublicPaymentAccounts/);

  const pgSrc = fs.readFileSync("lib/server/pg-db-adapter.ts", "utf8");
  assert.match(pgSrc, /INSERT INTO reviews/);
  assert.match(pgSrc, /app_status/);
});

test("sanitizePublicAttributes strips nested objects and sensitive keys while keeping primitives", () => {
  const attrs = sanitizePublicAttributes({
    color: "Red",
    weight_g: 500,
    organic: true,
    tags: ["arabica", "roast", { nested: "bad" }],
    nested_obj: { secret: 123 },
    cost_price_vnd: 10000,
    internal_note: "secret",
    supplier_phone: "0999",
    owner_actor_id: "actor_1",
  });
  assert.deepEqual(attrs, {
    color: "Red",
    weight_g: 500,
    organic: true,
    tags: ["arabica", "roast"],
  });
});

test("sanitizePublicPaymentOverride and sanitizePublicFulfillmentOverride filter nested leaks", () => {
  const allowed = new Set(["pa_ok"]);
  const blockedOverride = sanitizePublicPaymentOverride(
    {
      mode: "CUSTOM",
      enabled_methods: ["COD", "VIETQR"],
      custom_payment_account_id: "pa_suspended",
      deposit_percentage: 30,
      secret_gateway_key: "sk_xxx",
    },
    true,
    allowed
  );
  assert.equal(blockedOverride?.custom_payment_account_id, undefined);
  assert.equal("secret_gateway_key" in (blockedOverride || {}), false);

  const disabledBankOverride = sanitizePublicPaymentOverride(
    { mode: "CUSTOM", custom_payment_account_id: "pa_ok" },
    false,
    allowed
  );
  assert.equal(disabledBankOverride?.custom_payment_account_id, undefined);

  const okOverride = sanitizePublicPaymentOverride(
    { mode: "CUSTOM", custom_payment_account_id: "pa_ok", deposit_percentage: 20 },
    true,
    allowed
  );
  assert.equal(okOverride?.custom_payment_account_id, "pa_ok");

  const ful = sanitizePublicFulfillmentOverride({
    mode: "CUSTOM",
    fixed_fee: 25000,
    zone_overrides: [{ zone_id: "z1", fee: 15000, internal_cost: 5000 }],
    warehouse_secret: "wh_1",
  });
  assert.deepEqual(ful?.zone_overrides, [{ zone_id: "z1", fee: 15000 }]);
  assert.equal("warehouse_secret" in (ful || {}), false);
});

test("sanitizePublicStore strips nested leaks in public_settings, customization, and shipping_settings", () => {
  const store = {
    id: "st_1",
    slug: "st-1",
    store_name: "Store 1",
    public_settings: {
      show_business_phone: false,
      show_business_email: false,
      show_website: false,
      public_contact_phone: "0999888777",
      public_business_email: "priv@hinex.test",
      website_url: "https://priv.example.com",
      tagline: "Fresh",
      internal_flag: true,
    },
    customization: {
      brand_color: "#223344",
      primary_color: "#111111",
      visible_sections: { hero: true, reviews: true },
      secret_admin_token: "tok_123",
    },
    shipping_settings: {
      shipping_enabled: true,
      default_fixed_fee: 30000,
      enable_delivery: true,
      enable_store_pickup: false,
      enable_pickup: false,
      pickup_address: "Secret Warehouse",
      zones: [{ id: "z1", name: "HCM", shipping_fee: 20000, provinces: ["79"], store_id: "st_1", cost: 10000 }],
    },
  } as unknown as Store;

  const pub = sanitizePublicStore(store, {});
  const ps = pub.public_settings as Record<string, unknown>;
  assert.equal(ps.public_contact_phone, undefined);
  assert.equal(ps.public_business_email, undefined);
  assert.equal(ps.website_url, undefined);
  assert.equal("internal_flag" in ps, false);
  assert.equal(ps.tagline, "Fresh");

  const cust = pub.customization as Record<string, unknown>;
  assert.equal(cust.brand_color, "#223344");
  assert.equal(cust.primary_color, "#111111");
  assert.deepEqual(cust.visible_sections, { hero: true, reviews: true });
  assert.equal("secret_admin_token" in cust, false);

  const ship = pub.shipping_settings as Record<string, unknown>;
  assert.equal(ship.shipping_enabled, true);
  assert.equal(ship.default_fixed_fee, 30000);
  assert.equal(ship.enable_store_pickup, false);
  assert.equal(ship.pickup_address, undefined);
  assert.deepEqual(ship.zones, [{ id: "z1", name: "HCM", shipping_fee: 20000, provinces: ["79"] }]);
});

test("GET /api/sync/offers and POST /api/reviews enforce seller scope and transaction-party guards", () => {
  const syncOffersSrc = fs.readFileSync("app/api/sync/offers/route.ts", "utf8");
  assert.match(syncOffersSrc, /authorizeApiActor\(req,\s*"seller",\s*requestedActor\)/);
  assert.match(syncOffersSrc, /ownedStoreIds/);
  assert.match(syncOffersSrc, /OFFER_FORBIDDEN/);
  assert.match(syncOffersSrc, /status:\s*403/);

  const reviewsSrc = fs.readFileSync("app/api/reviews/route.ts", "utf8");
  assert.match(reviewsSrc, /FORBIDDEN_REVIEW_TRANSACTION/);
  assert.match(reviewsSrc, /REVIEW_NOT_ELIGIBLE/);
  assert.match(reviewsSrc, /FORBIDDEN_REVIEW_PARTY/);
  assert.match(reviewsSrc, /FORBIDDEN_REVIEW_UPDATE/);
  assert.match(reviewsSrc, /INVALID_REVIEWER_ROLE/);
  assert.match(reviewsSrc, /REVIEW_NOT_FOUND/);
});
