import fs from "node:fs";

const envText = fs.readFileSync(new URL("../../.env.local", import.meta.url), "utf8");
const env = Object.fromEntries(envText.split(/\r?\n/).filter((line) => line && !line.startsWith("#")).map((line) => {
  const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1)];
}));
const base = "http://127.0.0.1:3000";
const origin = base;
async function post(path, body, cookie, extraHeaders = {}) {
  return fetch(`${base}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders }, body: JSON.stringify(body) });
}
function assert(value, message) { if (!value) throw new Error(message); }

const escalation = await post("/api/local/session", { role: "seller" });
assert(escalation.status === 401, `seller role bootstrap without proof should fail closed: ${escalation.status}`);
const guestResponse = await post("/api/local/session", { role: "guest" });
assert(guestResponse.status === 200, `guest session failed: ${guestResponse.status}`);
const guestCookie = guestResponse.headers.get("set-cookie")?.split(";")[0];
assert(guestCookie, "guest cookie missing");
const sellerDenied = await post("/api/local/session", { role: "seller" }, undefined, { Origin: origin });
assert(sellerDenied.status === 401, `seller bootstrap without proof should fail: ${sellerDenied.status}`);
const sellerResponse = await post("/api/local/session", { role: "seller" }, undefined, { "x-local-seller-bootstrap": env.HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET });
assert(sellerResponse.status === 200, `seller bootstrap failed: ${sellerResponse.status}`);
const sellerCookie = sellerResponse.headers.get("set-cookie")?.split(";")[0];
assert(sellerCookie, "seller cookie missing");

const rfqResponse = await post("/api/rfq/requests", { client_operation_id: `rfq-${Date.now()}`, request: { request_type: "PRODUCT_REQUEST", visibility: "PUBLIC_LINK", title: "Synthetic RFQ part", slug: "synthetic-rfq-part", description: "Synthetic test request", buyer_name: "Local Buyer", buyer_phone: "000000", status: "OPEN", items: [{ name: "RFQ Part", quantity: 2, unit: "pcs", specification: "Test" }] } }, guestCookie);
const rfqText = await rfqResponse.text();
assert(rfqResponse.status === 201, `RFQ create failed: ${rfqResponse.status} ${rfqText}`);
const rfq = JSON.parse(rfqText).request;
const publicRfq = await fetch(`${base}/api/rfq/requests?request_number=${encodeURIComponent(rfq.request_number)}`);
assert(publicRfq.status === 200 && (await publicRfq.json()).request.id === rfq.id, "public RFQ lookup failed");
const quoteResponse = await post("/api/rfq/quotations", { client_operation_id: `quote-${Date.now()}`, quotation: { request_id: rfq.id, store_id: "store_local_test", guest_seller_name: "Local Seller", guest_phone: "000000", currency: "VND", discount: 0, tax: 0, shipping_fee: 0, items: [{ request_item_id: rfq.items[0].id, unit_price: 90, offer_type: "PRODUCT", product_id: "product_local_single" }] } }, sellerCookie);
const quoteText = await quoteResponse.text();
assert(quoteResponse.status === 201, `RFQ quote failed: ${quoteResponse.status} ${quoteText}`);
const quote = JSON.parse(quoteText).quotation;
const acceptBody = { client_operation_id: `rfq-accept-${Date.now()}`, quotation_id: quote.id };
const acceptResponse = await post("/api/rfq/quotations/accept", acceptBody, guestCookie);
const acceptText = await acceptResponse.text();
assert(acceptResponse.status === 201, `RFQ accept failed: ${acceptResponse.status} ${acceptText}`);
const rfqOrder = JSON.parse(acceptText).order;
assert(rfqOrder.order_status === "NEW" && rfqOrder.source_type === "SOURCE_QUOTATION", "RFQ acceptance must create a NEW quotation order");
assert(rfqOrder.metadata.created_by_scope_id, "RFQ order lacks guest ownership scope for reload/payment access");
const rfqReplay = await post("/api/rfq/quotations/accept", acceptBody, guestCookie);
assert(rfqReplay.status === 201 && (await rfqReplay.json()).order.id === rfqOrder.id, "RFQ accept replay created a second order");
const rfqGuestRead = await fetch(`${base}/api/orders/lookup?order_number=${encodeURIComponent(rfqOrder.order_number)}`, { headers: { Cookie: guestCookie } });
assert(rfqGuestRead.status === 200, "buyer could not reload accepted RFQ order");
const serviceRequestResponse = await post("/api/rfq/requests", { client_operation_id: `rfq-service-${Date.now()}`, request: { request_type: "SERVICE_REQUEST", visibility: "PUBLIC_LINK", title: "Synthetic service RFQ", slug: "synthetic-service-rfq", description: "Synthetic service request", status: "OPEN", items: [{ name: "Repair service", quantity: 1, unit: "job" }] } }, guestCookie);
const serviceRequest = (await serviceRequestResponse.json()).request;
const serviceQuoteResponse = await post("/api/rfq/quotations", { client_operation_id: `quote-service-${Date.now()}`, quotation: { request_id: serviceRequest.id, store_id: "store_local_test", guest_seller_name: "Local Seller", guest_phone: "000000", discount: 0, tax: 0, shipping_fee: 0, items: [{ request_item_id: serviceRequest.items[0].id, unit_price: 250, offer_type: "SERVICE" }] } }, sellerCookie);
assert(serviceQuoteResponse.status === 201, `explicit service RFQ quote failed: ${serviceQuoteResponse.status}`);
const serviceQuote = (await serviceQuoteResponse.json()).quotation;
const serviceAcceptResponse = await post("/api/rfq/quotations/accept", { client_operation_id: `accept-service-${Date.now()}`, quotation_id: serviceQuote.id }, guestCookie);
assert(serviceAcceptResponse.status === 201, `service RFQ acceptance failed: ${serviceAcceptResponse.status}`);
const serviceOrder = (await serviceAcceptResponse.json()).order;
assert(serviceOrder.order_status === "NEW" && serviceOrder.has_physical_items === false, "service RFQ must create a NEW no-stock order");
let serviceConfirmed = await post(`/api/orders/${serviceOrder.id}/transition`, { target_status: "CONFIRMED", expected_version: 1, client_operation_id: `service-confirm-${Date.now()}` }, sellerCookie);
assert(serviceConfirmed.status === 200, `service confirm failed: ${serviceConfirmed.status}`);
let servicePreparing = await post(`/api/orders/${serviceOrder.id}/transition`, { target_status: "PREPARING", expected_version: 2, client_operation_id: `service-prepare-${Date.now()}` }, sellerCookie);
assert(servicePreparing.status === 200, `service preparing failed: ${servicePreparing.status}`);
const serviceComplete = await post(`/api/orders/${serviceOrder.id}/transition`, { target_status: "COMPLETED", expected_version: 3, client_operation_id: `service-complete-${Date.now()}` }, sellerCookie);
assert(serviceComplete.status === 200, `service completion failed: ${serviceComplete.status}`);

const pollResponse = await fetch(`${base}/api/sync/orders`, { headers: { Cookie: sellerCookie } });
assert(pollResponse.status === 200, `same-origin seller poll without Origin failed: ${pollResponse.status}`);
const fixtureDb = JSON.parse(fs.readFileSync(new URL("../../data/api-test/server-db.json", import.meta.url), "utf8"));
const mappedOffer = fixtureDb.offers.find((offer) => offer.id === "offer_local_single");
const canonicalProduct = fixtureDb.products.find((product) => product.id === mappedOffer.product_id);
const offerSync = await post("/api/sync/offers", { client_operation_id: `offer-sync-${Date.now()}`, offer: { ...mappedOffer, available_quantity: 999 } }, sellerCookie);
const offerSyncText = await offerSync.text();
assert(offerSync.status === 200, `canonical offer update failed: ${offerSync.status} ${offerSyncText}`);
const offerSyncResult = JSON.parse(offerSyncText);
assert(offerSyncResult.offer.available_quantity === canonicalProduct.available_quantity, "offer sync trusted client stock counter");
const mappingMutation = await post("/api/sync/offers", { client_operation_id: `offer-map-${Date.now()}`, offer: { ...mappedOffer, product_id: "foreign-product" } }, sellerCookie);
assert(mappingMutation.status === 409, `offer canonical mapping mutation should be blocked: ${mappingMutation.status}`);

const productBody = { client_operation_id: `product-${Date.now()}`, store_id: "store_local_test", name: "Synthetic canonical product", price: 500, variants: [{ name: "Blue", price: 500 }] };
const productResponse = await post("/api/inventory/products", productBody, sellerCookie);
const productText = await productResponse.text();
assert(productResponse.status === 200, `canonical product create failed: ${productResponse.status} ${productText}`);
const product = JSON.parse(productText).product;
assert(product.on_hand_quantity === 0 && product.reserved_quantity === 0 && product.available_quantity === 0, "new canonical product must start with zero stock");
assert(product.variants?.length === 1 && product.variants[0].on_hand_quantity === 0 && product.variants[0].id !== productBody.variants[0].id, "canonical variant ID/counters were not server-owned");
const productReplay = await post("/api/inventory/products", productBody, sellerCookie);
assert(productReplay.status === 200 && (await productReplay.json()).product.id === product.id, "product operation replay created another product");
const restockResponse = await post("/api/inventory/restock", { product_id: product.id, product_variant_id: product.variants[0].id, quantity: 3, client_operation_id: `restock-${Date.now()}` }, sellerCookie);
const restockText = await restockResponse.text();
assert(restockResponse.status === 200, `canonical variant restock failed: ${restockResponse.status} ${restockText}`);

const suffix = `api-${Date.now()}`;
const createBody = { client_operation_id: `${suffix}-create`, store_id: "store_local_test", items: [{ offer_id: "offer_local_single", quantity: 2 }], customer_name: "Synthetic Test", customer_phone: "000000", fulfillment_method: "DELIVERY", shipping_address: { full_address: "Synthetic local address" }, payment_method: "COD" };
let createResponse = await post("/api/orders/create", createBody, guestCookie);
let createText = await createResponse.text();
assert(createResponse.status === 201, `create failed: ${createResponse.status} ${createText}`);
const first = JSON.parse(createText).order;
const guestOrderRead = await fetch(`${base}/api/orders/lookup?order_number=${encodeURIComponent(first.order_number)}`, { headers: { Cookie: guestCookie } });
assert(guestOrderRead.status === 200 && (await guestOrderRead.json()).order.id === first.id, "guest owner could not read own persisted order");
const foreignOrderRead = await fetch(`${base}/api/orders/lookup?order_number=${encodeURIComponent(first.order_number)}`);
assert(foreignOrderRead.status === 401, `order read without guest session should be denied: ${foreignOrderRead.status}`);
createResponse = await post("/api/orders/create", createBody, guestCookie);
assert(createResponse.status === 201, `create replay failed: ${createResponse.status}`);
createText = await createResponse.text();
const replay = JSON.parse(createText).order;
assert(first.id === replay.id, "create replay returned a different order");
const guestTransition = await post(`/api/orders/${first.id}/transition`, { target_status: "CONFIRMED", expected_version: 1, client_operation_id: `${suffix}-guest-transition` }, guestCookie);
assert(guestTransition.status === 403, `guest transition should be denied: ${guestTransition.status}`);
let confirmed = await post(`/api/orders/${first.id}/transition`, { target_status: "CONFIRMED", expected_version: 1, client_operation_id: `${suffix}-confirm` }, sellerCookie);
assert(confirmed.status === 200, `seller confirmation failed: ${confirmed.status}`);
let preparing = await post(`/api/orders/${first.id}/transition`, { target_status: "PREPARING", expected_version: 2, client_operation_id: `${suffix}-prepare` }, sellerCookie);
assert(preparing.status === 200, `preparing failed: ${preparing.status}`);
let delivering = await post(`/api/orders/${first.id}/transition`, { target_status: "DELIVERING", expected_version: 3, client_operation_id: `${suffix}-deliver` }, sellerCookie);
assert(delivering.status === 200, `delivery handover failed: ${delivering.status}`);
const completed = await post(`/api/orders/${first.id}/transition`, { target_status: "COMPLETED", expected_version: 4, client_operation_id: `${suffix}-complete` }, sellerCookie);
assert(completed.status === 200, `completion failed: ${completed.status}`);

const secondBody = { ...createBody, fulfillment_method: "STORE_PICKUP", shipping_method_id: "sm-pickup", shipping_address: undefined, payment_method: "PAY_AT_STORE", client_operation_id: `${suffix}-create-cancel` };
const secondResponse = await post("/api/orders/create", secondBody, guestCookie);
const secondText = await secondResponse.text();
assert(secondResponse.status === 201, `second create failed: ${secondResponse.status} ${secondText}`);
const secondOrder = JSON.parse(secondText).order;
const cancelledResponse = await post(`/api/orders/${secondOrder.id}/transition`, { target_status: "CANCELLED", expected_version: 1, client_operation_id: `${suffix}-cancel` }, sellerCookie);
assert(cancelledResponse.status === 200, `cancel failed: ${cancelledResponse.status}`);
const guestConfirmBlocked = await post("/api/orders/confirm-payment", { order_id: secondOrder.id, amount: secondOrder.total_amount, payment_method: "COD", provider_reference: `${suffix}-provider-guest`, idempotency_key: `${suffix}-payment-guest` }, guestCookie);
assert(guestConfirmBlocked.status === 403, `buyer must not self-confirm payment: ${guestConfirmBlocked.status}`);
const paymentResponse = await post("/api/orders/confirm-payment", { order_id: secondOrder.id, amount: secondOrder.total_amount, payment_method: "COD", provider_reference: `${suffix}-provider`, idempotency_key: `${suffix}-payment` }, sellerCookie);
const paymentText = await paymentResponse.text();
assert(paymentResponse.status === 200, `late payment failed: ${paymentResponse.status} ${paymentText}`);
const paymentResult = JSON.parse(paymentText);
assert(paymentResult.order.order_status === "CANCELLED", "late payment reopened cancelled order");
assert(paymentResult.order.metadata.payment_reconciliation_required === true, "late payment lacks reconciliation marker");
assert(paymentResult.order.payment_status === "PAID", "payment status was not recorded");

const fullStateResponse = await fetch(`${base}/api/sync/full-state`, { headers: { Cookie: sellerCookie } });
assert(fullStateResponse.status === 200, `seller full-state read failed: ${fullStateResponse.status}`);
const fullState = await fullStateResponse.json();
const projectedInventory = fullState.inventory.find((item) => item.offer_id === product.id && item.variant_id === product.variants[0].id);
assert(projectedInventory && projectedInventory.on_hand === 3 && projectedInventory.reserved === 0 && projectedInventory.available === 3, "server full-state did not project canonical variant counters");
const productMovements = fullState.inventoryMovements.filter((item) => item.product_id === product.id);
assert(productMovements.length === 1 && productMovements[0].movement_type === "PURCHASE" && productMovements[0].quantity === 3, "server full-state did not project one restock history event");
assert(productMovements[0].before_qty === 0 && productMovements[0].after_qty === 3, "restock history before/after counters are missing or fabricated");
assert(new Set(fullState.inventoryMovements.map((item) => item.business_event_key)).size === fullState.inventoryMovements.length, "duplicate business event appears in projected movement history");


// --- Batch 1 HTTP checks (Items 1-5) ---
// Item 2 (RFQ physical -> READY, not QUOTE_LATER)
assert(rfqOrder.shipping_status === "READY" && rfqOrder.fulfillment_snapshot?.method_type === "DELIVERY", "physical RFQ order should be READY / DELIVERY");

// Item 2 (QUOTE_LATER -> quote 0d -> pay -> locked)
const storeSyncRes = await post("/api/sync/store", { store: { id: "store_local_test", shipping_settings: { ...fullState.store.shipping_settings, shipping_enabled: true, enable_quote_later: true } } }, sellerCookie);
assert(storeSyncRes.status === 200, `store sync failed: ${storeSyncRes.status}`);
await post("/api/inventory/restock", { product_id: "product_local_single", quantity: 2, client_operation_id: `${suffix}-ql-restock` }, sellerCookie);
const qlCreate = await post("/api/orders/create", {
  client_operation_id: `${suffix}-ql-create`,
  store_id: "store_local_test",
  items: [{ offer_id: "offer_local_single", quantity: 1 }],
  customer_name: "Quote Later Buyer",
  customer_phone: "0900000001",
  fulfillment_method_type: "SHIPPING_QUOTE_LATER",
  payment_method: "COD",
  shipping_address: { full_address: "123 Quote Later St", province: "TP.HCM" },
}, guestCookie);
const qlCreateText = await qlCreate.text();
assert(qlCreate.status === 201, `quote-later create failed: ${qlCreate.status} ${qlCreateText}`);
const qlOrder = JSON.parse(qlCreateText).order;
assert(qlOrder.shipping_status === "QUOTING", "quote-later order must start QUOTING");
const payWhileQuoting = await post("/api/orders/confirm-payment", { order_id: qlOrder.id, amount: qlOrder.total_amount, payment_method: "COD", provider_reference: `${suffix}-ql-pay-blocked`, idempotency_key: `${suffix}-ql-pay-blocked` }, sellerCookie);
assert(payWhileQuoting.status === 409, `payment while QUOTING must be blocked 409: ${payWhileQuoting.status}`);
const quoteZeroRes = await post(`/api/orders/${qlOrder.id}/shipping-quote`, { shipping_fee: 0, quote_notes: "Freeship B2B", expected_version: qlOrder.version, client_operation_id: `${suffix}-ql-quote-0` }, sellerCookie);
assert(quoteZeroRes.status === 200, `shipping-quote 0d failed: ${quoteZeroRes.status}`);
const quotedOrder = (await quoteZeroRes.json()).order;
assert(quotedOrder.shipping_status === "QUOTED" && quotedOrder.shipping_fee === 0, "quoted 0d order must be QUOTED");
const payAfterQuote = await post("/api/orders/confirm-payment", { order_id: qlOrder.id, amount: quotedOrder.total_amount, payment_method: "COD", provider_reference: `${suffix}-ql-pay-ok`, idempotency_key: `${suffix}-ql-pay-ok` }, sellerCookie);
assert(payAfterQuote.status === 200, `payment after quote failed: ${payAfterQuote.status}`);
const quoteAfterPaid = await post(`/api/orders/${qlOrder.id}/shipping-quote`, { shipping_fee: 30000, expected_version: quotedOrder.version + 1, client_operation_id: `${suffix}-ql-quote-locked` }, sellerCookie);
assert(quoteAfterPaid.status === 409, `quote after PAID must be locked 409: ${quoteAfterPaid.status}`);

// Item 3 (ProductStatus DRAFT + preserve on update without product_status)
const draftProdRes = await post("/api/inventory/products", { client_operation_id: `${suffix}-draft-prod`, store_id: "store_local_test", name: "Draft Product", price: 10000, product_status: "DRAFT" }, sellerCookie);
assert(draftProdRes.status === 200, `draft product create failed: ${draftProdRes.status}`);
const draftProd = (await draftProdRes.json()).product;
assert(draftProd.product_status === "DRAFT", "product_status DRAFT not persisted");
const updWithoutStatus = await post("/api/inventory/products", { client_operation_id: `${suffix}-draft-upd`, product_id: draftProd.id, store_id: "store_local_test", name: "Draft Product Renamed", price: 12000 }, sellerCookie);
assert(updWithoutStatus.status === 200 && (await updWithoutStatus.json()).product.product_status === "DRAFT", "updating product without product_status must preserve DRAFT");

// Item 4 (Storefront offer projection)
const sfOfferRes = await fetch(`${base}/api/storefront/offer?store_slug=${encodeURIComponent(fullState.store.slug)}&offer_slug=${encodeURIComponent(mappedOffer.slug)}`);
assert(sfOfferRes.status === 200, `storefront offer fetch failed: ${sfOfferRes.status}`);
const sfOfferData = await sfOfferRes.json();
assert(sfOfferData.offer && typeof sfOfferData.offer.is_available === "boolean" && typeof sfOfferData.offer.available_quantity === "number", "storefront offer must return projected availability");

// Item 5 (Expenses atomic create + replay + full-state)
const expBody = { client_operation_id: `${suffix}-exp-1`, category: "DELIVERY", amount: 150000, paid_at: "2026-11-18", description: "Smoke test shipping expense" };
const expRes = await post("/api/finance/expenses", expBody, sellerCookie);
assert(expRes.status === 201, `expense create failed: ${expRes.status}`);
const expData = await expRes.json();
assert(expData.expense?.amount === 150000 && expData.ledger_entry?.direction === "DEBIT" && expData.ledger_entry?.entry_type === "EXPENSE_LOGGED", "expense must create DEBIT ledger entry");
const expReplay = await post("/api/finance/expenses", expBody, sellerCookie);
assert(expReplay.status === 201 && (await expReplay.json()).expense.id === expData.expense.id, "expense replay duplicated");
const fullStateAfter = await (await fetch(`${base}/api/sync/full-state`, { headers: { Cookie: sellerCookie } })).json();
assert(Array.isArray(fullStateAfter.expenses) && fullStateAfter.expenses.some((e) => e.id === expData.expense.id), "full-state missing persisted expense");

console.log("PASS Batch 1 HTTP smoke: Items 1-5 verified via real HTTP endpoints + /api/sync/full-state + /api/storefront/offer.");


// --- Batch 2 HTTP smoke (F05 & F11) ---
const guestTplApply = await post("/api/templates/apply", { storeId: "store_local_test", templateId: "tpl_free_minimal" }, guestCookie);
assert(guestTplApply.status === 403, `guest template apply must be 403: ${guestTplApply.status}`);
const guestTplPurchase = await post("/api/templates/purchase", { templateId: "tpl_premium_corporate_pro" }, guestCookie);
assert(guestTplPurchase.status === 403, `guest template purchase must be 403: ${guestTplPurchase.status}`);
const missingStoreApply = await post("/api/templates/apply", { storeId: "store_does_not_exist", templateId: "tpl_free_minimal" }, sellerCookie);
assert(missingStoreApply.status === 404, `missing store template apply must be 404: ${missingStoreApply.status}`);
const unpaidApply = await post("/api/templates/apply", { storeId: "store_local_test", templateId: "tpl_premium_corporate_pro" }, sellerCookie);
assert(unpaidApply.status === 403, `unlicensed PAID template apply must be 403: ${unpaidApply.status}`);
const unpaidSyncStore = await post("/api/sync/store", { store: { id: "store_local_test", active_template_id: "tpl_premium_corporate_pro" } }, sellerCookie);
assert(unpaidSyncStore.status === 403, `unlicensed PAID template via /api/sync/store must be 403: ${unpaidSyncStore.status}`);

const purchaseRes = await post("/api/templates/purchase", { templateId: "tpl_premium_corporate_pro" }, sellerCookie);
assert(purchaseRes.status === 200, `simulated template purchase failed: ${purchaseRes.status}`);
const purchaseData = await purchaseRes.json();
assert(purchaseData.simulation_only === true && purchaseData.license?.status === "ACTIVE", "purchase must return simulation_only + ACTIVE license");

const paidApply = await post("/api/templates/apply", { storeId: "store_local_test", templateId: "tpl_premium_corporate_pro" }, sellerCookie);
assert(paidApply.status === 200, `licensed PAID template apply failed: ${paidApply.status}`);

const syncCustomAndPublic = await post("/api/sync/store", {
  store: {
    id: "store_local_test",
    active_template_id: "tpl_free_minimal",
    customization: {
      brand_color: "#FF0000",
      accent_color: "#111111",
      visible_sections: { about: false, categories: true },
    },
    public_settings: {
      ...fullState.store.public_settings,
      show_phone: false,
    },
    policy_settings: {
      ...fullState.store.policy_settings,
      warranty_policy: "Bao hanh 24 thang chinh hang",
    },
  },
}, sellerCookie);
assert(syncCustomAndPublic.status === 200, `sync store custom+public failed: ${syncCustomAndPublic.status}`);

const fullStateBatch2 = await (await fetch(`${base}/api/sync/full-state`, { headers: { Cookie: sellerCookie } })).json();
assert(fullStateBatch2.store.active_template_id === "tpl_free_minimal", "full-state did not keep active_template_id");
assert(fullStateBatch2.store.customization?.brand_color === "#FF0000", "full-state did not keep custom brand_color #FF0000");
assert(fullStateBatch2.store.customization?.visible_sections?.about === false, "full-state did not keep visible_sections.about=false");
assert(fullStateBatch2.store.public_settings?.show_phone === false, "full-state did not keep public_settings.show_phone=false");
assert(fullStateBatch2.store.policy_settings?.warranty_policy === "Bao hanh 24 thang chinh hang", "full-state did not keep policy_settings");
assert(Array.isArray(fullStateBatch2.templateLicenses) && fullStateBatch2.templateLicenses.some((l) => l.template_id === "tpl_premium_corporate_pro"), "full-state missing seller templateLicenses");
console.log("PASS Batch 2 HTTP smoke: F05 public/policy settings & F11 template entitlement + customization verified.");

console.log("PASS local API smoke: session boundaries, Origin-free seller poll, canonical product/offer mapping, checkout replay, physical and service RFQ acceptance/replay/reload, seller transitions, pickup/cancel, delivery completion, and late payment after cancel.");
