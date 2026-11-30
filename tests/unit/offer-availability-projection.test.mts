import test from "node:test";
import assert from "node:assert/strict";
import { withAuthoritativeOfferAvailability } from "../../lib/server/offer-mapping.ts";

function makeBaseDb() {
  return {
    stores: [
      { id: "store_1", organization_id: "org_1", owner_actor_id: "org_1", slug: "s1", is_active: true },
      { id: "store_inactive", organization_id: "org_1", owner_actor_id: "org_1", slug: "s2", is_active: false },
    ],
    products: [
      {
        id: "prod_var",
        organization_id: "org_1",
        store_id: "store_1",
        inventory_tracking: true,
        product_status: "ACTIVE",
        variants: [
          { id: "pv_in", name: "Co hang", on_hand_quantity: 10, reserved_quantity: 3, available_quantity: 7 },
          { id: "pv_out", name: "Het hang", on_hand_quantity: 2, reserved_quantity: 2, available_quantity: 0 },
          { id: "pv_bad", name: "Loi counter", on_hand_quantity: 1, reserved_quantity: 5, available_quantity: -4 },
        ],
      },
      {
        id: "prod_simple",
        organization_id: "org_1",
        store_id: "store_1",
        inventory_tracking: true,
        product_status: "ACTIVE",
        on_hand_quantity: 12,
        reserved_quantity: 2,
        available_quantity: 10,
      },
      {
        id: "prod_draft",
        organization_id: "org_1",
        store_id: "store_1",
        inventory_tracking: true,
        product_status: "DRAFT",
        on_hand_quantity: 50,
        reserved_quantity: 0,
        available_quantity: 50,
      },
    ],
  };
}

test("fail-closed when store missing, store inactive, offer inactive, or offer_type invalid", () => {
  const db = makeBaseDb();
  const baseOffer: any = {
    id: "off_1",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "PRODUCT",
    product_id: "prod_simple",
    inventory_tracking: true,
    status: "ACTIVE",
    name: "SP",
    slug: "sp",
    price: 10000,
    variants: [{ id: "ov_1", name: "V1", price: 10000 }],
  };

  for (const badOffer of [
    { ...baseOffer, store_id: "missing_store" },
    { ...baseOffer, store_id: "store_inactive" },
    { ...baseOffer, status: "PAUSED" },
    { ...baseOffer, offer_type: "BUNDLE" },
  ]) {
    const res = withAuthoritativeOfferAvailability(db as any, badOffer);
    assert.equal(res.available_quantity, 0);
    assert.equal(res.availability_status, "OUT_OF_STOCK");
    assert.equal(res.is_available, false);
    assert.equal(res.variants?.[0]?.is_available, false);
    assert.equal(res.variants?.[0]?.available_quantity, 0);
  }
});

test("SERVICE and DIGITAL_PRODUCT are UNLIMITED only when unlinked and untracked, otherwise fail-closed", () => {
  const db = makeBaseDb();
  const goodService = withAuthoritativeOfferAvailability(db as any, {
    id: "off_svc",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "SERVICE",
    inventory_tracking: false,
    status: "ACTIVE",
    name: "Bao tri",
    slug: "svc",
    price: 100000,
  } as any);
  assert.equal(goodService.available_quantity, undefined);
  assert.equal(goodService.availability_status, "UNLIMITED");
  assert.equal(goodService.is_available, true);
  assert.equal(goodService.inventory_tracking, false);

  const badDigital = withAuthoritativeOfferAvailability(db as any, {
    id: "off_dig_bad",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "DIGITAL_PRODUCT",
    product_id: "prod_simple",
    inventory_tracking: false,
    status: "ACTIVE",
    name: "Ebook",
    slug: "dig",
    price: 50000,
  } as any);
  assert.equal(badDigital.available_quantity, 0);
  assert.equal(badDigital.availability_status, "OUT_OF_STOCK");
  assert.equal(badDigital.is_available, false);
});

test("tracked PRODUCT with variants projects each variant individually and closes broken/empty variants", () => {
  const db = makeBaseDb();
  const offer: any = {
    id: "off_var",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "PRODUCT",
    product_id: "prod_var",
    inventory_tracking: true,
    status: "ACTIVE",
    name: "Ao",
    slug: "ao",
    price: 100000,
    variants: [
      { id: "ov_in", product_variant_id: "pv_in", name: "Size M", price: 100000 },
      { id: "ov_out", product_variant_id: "pv_out", name: "Size L", price: 100000 },
      { id: "ov_bad", product_variant_id: "pv_bad", name: "Size XL", price: 100000 },
      { id: "ov_missing", product_variant_id: "pv_none", name: "Size S", price: 100000 },
    ],
  };

  const res = withAuthoritativeOfferAvailability(db as any, offer);
  assert.equal(res.is_available, true);
  assert.equal(res.available_quantity, 7);
  assert.equal(res.variants?.[0]?.is_available, true);
  assert.equal(res.variants?.[0]?.available_quantity, 7);
  assert.equal(res.variants?.[0]?.availability_status, "IN_STOCK");
  assert.equal(res.variants?.[1]?.is_available, false);
  assert.equal(res.variants?.[1]?.available_quantity, 0);
  assert.equal(res.variants?.[1]?.availability_status, "OUT_OF_STOCK");
  assert.equal(res.variants?.[2]?.is_available, false);
  assert.equal(res.variants?.[3]?.is_available, false);
});

test("catalog offer keeps Offer open when >= 1 item is available and closes individual broken/draft items", () => {
  const db = makeBaseDb();
  const catalogOffer: any = {
    id: "off_cat",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "PRODUCT",
    status: "ACTIVE",
    name: "Catalog",
    slug: "cat",
    price: 100000,
    items: [
      {
        id: "it_ok",
        offer_type: "PRODUCT",
        product_id: "prod_simple",
        inventory_tracking: true,
        name: "SP OK",
        price: 100000,
      },
      {
        id: "it_draft",
        offer_type: "PRODUCT",
        product_id: "prod_draft",
        inventory_tracking: true,
        name: "SP Draft",
        price: 100000,
      },
    ],
  };

  const res = withAuthoritativeOfferAvailability(db as any, catalogOffer);
  assert.equal(res.is_available, true);
  assert.equal(res.items?.[0]?.is_available, true);
  assert.equal(res.items?.[0]?.available_quantity, 10);
  assert.equal(res.items?.[1]?.is_available, false);
  assert.equal(res.items?.[1]?.available_quantity, 0);
  assert.equal(res.items?.[1]?.availability_status, "OUT_OF_STOCK");

  // All items unavailable -> Offer is OUT_OF_STOCK
  const allBad = withAuthoritativeOfferAvailability(db as any, {
    ...catalogOffer,
    items: [catalogOffer.items[1]],
  });
  assert.equal(allBad.is_available, false);
  assert.equal(allBad.available_quantity, 0);
  assert.equal(allBad.availability_status, "OUT_OF_STOCK");
});


test("untracked PRODUCT with variants fails closed OUT_OF_STOCK if variant links are missing or mismatched", () => {
  const db: any = makeBaseDb();
  db.products.push({
    id: "prod_untracked_var",
    organization_id: "org_1",
    store_id: "store_1",
    inventory_tracking: false,
    product_status: "ACTIVE",
    variants: [{ id: "pv_u1", name: "V1" }],
  });

  const missingVarLink = withAuthoritativeOfferAvailability(db, {
    id: "off_uv_bad",
    organization_id: "org_1",
    store_id: "store_1",
    offer_type: "PRODUCT",
    product_id: "prod_untracked_var",
    inventory_tracking: false,
    status: "ACTIVE",
    name: "Untracked Var",
    slug: "uv",
    price: 10000,
    variants: [{ id: "ov_1", product_variant_id: "wrong_id", name: "V1", price: 10000 }],
  } as any);

  assert.equal(missingVarLink.availability_status, "OUT_OF_STOCK");
  assert.equal(missingVarLink.available_quantity, 0);
  assert.equal(missingVarLink.is_available, false);
});
