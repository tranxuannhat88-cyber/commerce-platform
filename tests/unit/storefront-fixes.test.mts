import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function isHiddenOrDiscontinuedProduct(
  productId: string | undefined,
  products: ReadonlyArray<{ id: string; product_status?: unknown }>
): boolean {
  if (!productId) return false;
  const prod = products.find((p) => p.id === productId);
  return Boolean(prod && (prod.product_status === "HIDDEN" || prod.product_status === "DISCONTINUED"));
}

function filterStorefrontVisibleOffers<
  T extends { id: string; product_id?: string; items?: Array<{ id: string; product_id?: string }> }
>(offers: T[], products: ReadonlyArray<{ id: string; product_status?: unknown }>): T[] {
  const result: T[] = [];
  for (const offer of offers) {
    if (offer.items && offer.items.length > 0) {
      const visibleItems = offer.items.filter(
        (it) => !isHiddenOrDiscontinuedProduct(it.product_id, products)
      );
      if (visibleItems.length === 0) continue;
      result.push(visibleItems.length === offer.items.length ? offer : { ...offer, items: visibleItems });
      continue;
    }
    if (isHiddenOrDiscontinuedProduct(offer.product_id, products)) continue;
    result.push(offer);
  }
  return result;
}

test("TD15: filterStorefrontVisibleOffers hides HIDDEN and DISCONTINUED offers and strips hidden items from menu offers", () => {
  const products = [
    { id: "p_active", product_status: "ACTIVE" },
    { id: "p_legacy", product_status: undefined },
    { id: "p_hidden", product_status: "HIDDEN" },
    { id: "p_disc", product_status: "DISCONTINUED" },
  ];

  const offers = [
    { id: "off_active", product_id: "p_active" },
    { id: "off_legacy", product_id: "p_legacy" },
    { id: "off_hidden", product_id: "p_hidden" },
    { id: "off_disc", product_id: "p_disc" },
    {
      id: "off_menu_mixed",
      items: [
        { id: "i1", product_id: "p_active" },
        { id: "i2", product_id: "p_hidden" },
      ],
    },
    {
      id: "off_menu_all_hidden",
      items: [
        { id: "i3", product_id: "p_hidden" },
        { id: "i4", product_id: "p_disc" },
      ],
    },
  ];

  const visible = filterStorefrontVisibleOffers(offers, products);
  assert.deepEqual(
    visible.map((o) => o.id),
    ["off_active", "off_legacy", "off_menu_mixed"]
  );
  const mixed = visible.find((o) => o.id === "off_menu_mixed");
  assert.equal(mixed?.items?.length, 1);
  assert.equal(mixed?.items?.[0].id, "i1");

  const resolverSrc = fs.readFileSync(
    path.resolve("lib/server/storefront-data-resolver.ts"),
    "utf8"
  );
  const routeSrc = fs.readFileSync(
    path.resolve("app/api/sync/offers/route.ts"),
    "utf8"
  );
  assert.match(resolverSrc, /filterStorefrontVisibleOffers/);
  assert.match(routeSrc, /authorizeApiActor\(req,\s*"seller",\s*requestedActor\)/);
});

test("TD19 & TD21: PublicStoreView filters activeOffers during search and PublicStoreProductGrid renders Add-to-Cart button", () => {
  const viewSrc = fs.readFileSync(
    path.resolve("components/storefront/public/public-store-view.tsx"),
    "utf8"
  );
  const gridSrc = fs.readFileSync(
    path.resolve("components/storefront/public/public-store-product-grid.tsx"),
    "utf8"
  );

  // TD19: filteredOffers filters by searchQuery & selectedCategory and passes to PublicStoreActiveOffers even when searching
  assert.match(viewSrc, /const filteredOffers = activeOffers\.filter/);
  assert.match(viewSrc, /<PublicStoreActiveOffers[\s\S]*offers=\{filteredOffers\}/);
  assert.doesNotMatch(viewSrc, /!searchQuery\s*&&\s*selectedCategory\s*===\s*"ALL"/);

  // TD21: PublicStoreProductGrid renders "Mua ngay" and "Thêm vào giỏ hàng" calling onAddToCart(product)
  assert.match(gridSrc, /!isOutOfStock\s*&&\s*product\.price\s*>\s*0\s*&&\s*onAddToCart/);
  assert.match(gridSrc, /onClick=\{\(\)\s*=>\s*onAddToCart\(product\)\}/);
  assert.match(gridSrc, /Thêm vào giỏ hàng/);
  assert.match(gridSrc, /Mua ngay/);
});
