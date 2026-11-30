import test from "node:test";
import assert from "node:assert/strict";
import { assertCanonicalOfferMapping, canonicalOfferMapping, withAuthoritativeOfferAvailability } from "../../lib/server/offer-mapping.ts";

const actor = { actor_id: "seller-test" };
function fixture() {
  const store = { id: "store-test", organization_id: "org-test", owner_actor_id: actor.actor_id, slug: "test" };
  const product = { id: "product-a", organization_id: "org-test", store_id: "store-test", inventory_tracking: true, on_hand_quantity: 9, reserved_quantity: 5, available_quantity: 4, variants: [{ id: "variant-a", on_hand_quantity: 9, reserved_quantity: 5, available_quantity: 4 }] };
  const offer = { id: "offer-a", organization_id: "org-test", store_id: "store-test", offer_type: "PRODUCT", product_id: product.id, inventory_tracking: true, variants: [{ id: "offer-variant-a", product_variant_id: "variant-a", name: "A", price: 10 }], name: "A", slug: "a", price: 10, status: "ACTIVE", created_at: "", updated_at: "" };
  return { db: { stores: [store], products: [product] }, offer };
}

test("physical offers require canonical product and variant links owned by the seller", () => {
  const { db, offer } = fixture();
  assert.doesNotThrow(() => assertCanonicalOfferMapping(db as never, actor, offer as never));
  assert.throws(() => assertCanonicalOfferMapping(db as never, actor, { ...offer, product_id: "missing" } as never), /canonical product/);
});

test("availability is projected from canonical stock and mapping changes are detectable", () => {
  const { db, offer } = fixture();
  const projected = withAuthoritativeOfferAvailability(db as never, { ...offer, available_quantity: 999, availability_status: "IN_STOCK" } as never);
  assert.equal(projected.available_quantity, 4);
  assert.equal(projected.availability_status, "LOW_STOCK");
  assert.notEqual(canonicalOfferMapping(offer as never), canonicalOfferMapping({ ...offer, variants: [{ ...offer.variants[0], product_variant_id: "foreign" }] } as never));
});
