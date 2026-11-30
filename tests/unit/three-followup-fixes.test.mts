import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("1. sell/orders/page.tsx hides quick Thu COD / Test Pay button when order_status === CANCELLED", () => {
  const src = fs.readFileSync(path.resolve("app/(dashboard)/sell/orders/page.tsx"), "utf8");
  assert.match(
    src,
    /order\.order_status\s*!==\s*"CANCELLED"\s*&&[\s\S]*?order\.payment\?\.payment_status\s*!==\s*"PAID"[\s\S]*?Thu COD/
  );
  assert.match(
    src,
    /selectedOrder\.order_status\s*!==\s*"CANCELLED"/
  );
});

test("2. Storefront resolver and PublicStoreView hide zaloPhone when show_business_phone === false and prefer public_contact_phone", () => {
  const resolverSrc = fs.readFileSync(path.resolve("lib/server/storefront-data-resolver.ts"), "utf8");
  const viewSrc = fs.readFileSync(path.resolve("components/storefront/public/public-store-view.tsx"), "utf8");

  assert.match(resolverSrc, /const contactPhone = pubSettings\?\.show_business_phone !== false \? \(pubSettings\?\.public_contact_phone \|\| store\.phone \|\| undefined\) : undefined/);
  assert.match(resolverSrc, /zaloPhone:\s*contactPhone/);

  assert.match(
    viewSrc,
    /zaloPhone:\s*pubSettings\?\.show_business_phone !== false \? \(pubSettings\?\.public_contact_phone \|\| clientStore\.phone \|\| undefined\) : undefined/
  );
});

test("3. settings/billing/page.tsx scopes billingOrders and billingInvoices to currentContext.actor_id", () => {
  const src = fs.readFileSync(path.resolve("app/(dashboard)/settings/billing/page.tsx"), "utf8");
  assert.match(src, /const contextBillingOrders = billingOrders\.filter\(\(order\) => order\.actor_id === currentContext\.actor_id\)/);
  assert.match(src, /const contextBillingInvoices = billingInvoices\.filter\(\(invoice\) => invoice\.actor_id === currentContext\.actor_id\)/);
  assert.match(src, /\{contextBillingOrders\.length\} giao dịch/);
  assert.match(src, /contextBillingOrders\.map\(/);
});
