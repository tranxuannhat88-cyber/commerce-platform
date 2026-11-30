import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  hydrateBuyerCartLines,
  normalizeBuyerCartLines,
} from "../../lib/server/buyer-cart-helpers.ts";
import {
  CommandError,
  issueReplacementPaymentInstruction,
  recordBuyerPaymentClaim,
  recordPayment,
} from "../../lib/server/order-commands.ts";
import { serializeBuyerOrder } from "../../lib/server/buyer-order-serializer.ts";
import { sanitizePublicPaymentAccounts } from "../../lib/server/public-storefront-serializer.ts";
import { BILLING_CONFIG, BILLING_PLANS } from "../../lib/billing/plans-config.ts";
import { BILLING_ADDONS } from "../../lib/billing/addons-config.ts";
import { BillingService } from "../../lib/billing/billing-service.ts";
import { computeBillingUsageMetrics } from "../../lib/billing/usage-calculator.ts";
import {
  BillingGuardError,
  handleBillingMutation,
  MemoryBillingStore,
} from "../../lib/server/billing-guard.ts";
import { MemoryAuthStore } from "../../lib/server/auth-store.ts";
import { registerUser, resetRateLimiterForTests } from "../../lib/server/auth-service.ts";
import type { ActorPaymentAccount, Order, Store } from "../../types/index.ts";
import type { Subscription } from "../../lib/billing/types.ts";

test("Part 1: normalizeBuyerCartLines merges quantities, hydrateBuyerCartLines strips cost_price and warns on unavailable items", () => {
  const merged = normalizeBuyerCartLines([
    { offer_id: "offer_c1", quantity: 2 },
    { offer_id: "offer_c1", quantity: 3 },
    { offer_id: "offer_deleted", quantity: 1 },
    { offer_id: "offer_bad_qty", quantity: 0 },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].quantity, 5);

  const db = {
    stores: [
      {
        id: "store_cart_1",
        owner_actor_id: "org_cart_1",
        owner_actor_type: "ORGANIZATION" as const,
        organization_id: "org_cart_1",
        store_name: "Shop Cart Test",
        slug: "shop-cart-test",
        is_active: true,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    products: [
      {
        id: "prod_c1",
        organization_id: "org_cart_1",
        store_id: "store_cart_1",
        name: "Thep ong",
        product_type: "PHYSICAL" as const,
        inventory_tracking: true,
        cost_price: 80000,
        on_hand_quantity: 10,
        reserved_quantity: 0,
        available_quantity: 10,
        product_status: "ACTIVE" as const,
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    offers: [
      {
        id: "offer_c1",
        organization_id: "org_cart_1",
        store_id: "store_cart_1",
        store_slug: "shop-cart-test",
        offer_type: "PRODUCT" as const,
        name: "Thep ong 6m",
        slug: "thep-ong-6m",
        price: 120000,
        cost_price: 80000,
        status: "ACTIVE" as const,
        inventory_tracking: true,
        product_id: "prod_c1",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  const hydrated = hydrateBuyerCartLines(merged, db, "store_cart_1");
  assert.equal(hydrated.length, 2);
  assert.equal(hydrated[0].quantity, 5);
  assert.equal(hydrated[0].offer.price, 120000);
  assert.equal("cost_price" in hydrated[0].offer, false);
  // Unavailable/deleted offer stays visible for warning instead of silent removal
  assert.equal(hydrated[1].offer.is_available, false);
});

import { classifyRoute, isPublicPath } from "../../middleware.ts";

test("Part 1: middleware gates /[store_slug]/checkout as PROTECTED while keeping public storefront and /register public", () => {
  assert.equal(isPublicPath("/s/shop-a"), true);
  assert.equal(isPublicPath("/register"), true);
  assert.equal(isPublicPath("/login"), true);
  assert.equal(isPublicPath("/verify/document"), true);
  assert.equal(isPublicPath("/verify-shop/checkout"), false);
  assert.equal(isPublicPath("/shop-a/o/thep-ong"), true);
  assert.equal(isPublicPath("/shop-a/checkout"), false);
  assert.equal(classifyRoute("/shop-a/checkout"), "PROTECTED");
});

test("Part 2: separates buyer payment_claim, seller-only PAID confirm, immutable snapshot + QD-08 replacement, and private QR sanitization", () => {
  const store: Store = {
    id: "store_p2",
    owner_actor_id: "seller_p2",
    owner_actor_type: "ORGANIZATION",
    organization_id: "seller_p2",
    store_name: "Shop P2",
    slug: "shop-p2",
    is_active: true,
    payment_settings: { enable_bank_transfer: true, enable_cod: true, allow_bank_display_on_public_page: true } as any,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };

  const accounts: ActorPaymentAccount[] = [
    {
      id: "pa_orig",
      actor_id: "seller_p2",
      actor_type: "ORGANIZATION",
      bank_bin: "970422",
      bank_name: "MBBank",
      bank_short_name: "MBBank",
      account_number: "1111222233",
      account_name: "SHOP P2",
      qr_image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      is_default: true,
      verification_status: "SUSPENDED",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "pa_new",
      actor_id: "seller_p2",
      actor_type: "ORGANIZATION",
      bank_bin: "970436",
      bank_name: "Vietcombank",
      bank_short_name: "VCB",
      account_number: "9999888877",
      account_name: "SHOP P2 NEW",
      qr_image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      is_default: false,
      verification_status: "UNVERIFIED",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    },
  ];

  // Public storefront never exposes qr_image_url or SUSPENDED accounts
  const pubAccs = sanitizePublicPaymentAccounts(accounts, store);
  assert.equal(pubAccs.length, 1);
  assert.equal("qr_image_url" in pubAccs[0], false);

  const origSnap = {
    method_type: "VIETQR" as const,
    method_name: "VietQR",
    payment_status: "UNPAID" as const,
    bank_account_snapshot: {
      bank_bin: "970422",
      bank_name: "MBBank",
      bank_short_name: "MBBank",
      account_number: "1111222233",
      account_name: "SHOP P2",
    },
  };
  const db: any = {
    stores: [store],
    paymentAccounts: accounts,
    products: [],
    offers: [],
    ledger: [],
    idempotency_records: {},
    orders: [
      {
        id: "ord_p2",
        organization_id: "seller_p2",
        store_id: "store_p2",
        order_number: "HNX-P2-1",
        source_type: "SOURCE_OFFER",
        buyer_user_id: "buyer_p2",
        customer_name: "Nguyen Van B",
        customer_phone: "0901112223",
        has_physical_items: false,
        order_status: "NEW",
        payment_status: "UNPAID",
        subtotal: 200000,
        discount_amount: 0,
        shipping_fee: 0,
        total_amount: 200000,
        payment_snapshot: structuredClone(origSnap),
        payment: { id: "pay_1", organization_id: "seller_p2", order_id: "ord_p2", payment_method: "VIETQR", payment_status: "UNPAID", amount: 200000, currency: "VND", provider: "LOCAL", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
        version: 1,
        items: [{ id: "i1", order_id: "ord_p2", offer_type: "DIGITAL_PRODUCT", item_name: "Goi Tai Lieu", unit_price: 200000, cost_price: 50000, quantity: 1, total_price: 200000 }],
        metadata: { payment_account_id: "pa_orig", created_by_scope_id: "guest:legacy" },
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      } as Order,
    ],
  };

  // Suspended original account hides old QR & account details before replacement
  const beforeReplacementView = serializeBuyerOrder(db.orders[0], store, accounts);
  assert.equal(beforeReplacementView.payment.account_suspended, true);
  assert.equal(beforeReplacementView.payment.qr_image_url, undefined);
  assert.equal(beforeReplacementView.payment.account_number, undefined);

  // Seller issues replacement payment instruction (QD-08): original snapshot stays immutable!
  const repRes = issueReplacementPaymentInstruction(
    db,
    { actor_id: "seller_p2", role: "seller", scope_id: "seller:store_p2" },
    { order_id: "ord_p2", payment_account_id: "pa_new", reason: "TK cu tam ngung", created_by_user_id: "usr_seller_p2" }
  );
  assert.deepEqual(repRes.order.payment_snapshot.bank_account_snapshot, origSnap.bank_account_snapshot);
  const afterRepView = serializeBuyerOrder(repRes.order, store, accounts);
  assert.equal(afterRepView.payment.is_replacement, true);
  assert.equal(afterRepView.payment.account_number, "9999888877");
  assert.equal(afterRepView.payment.replacement_reason, "TK cu tam ngung");

  // Buyer clicks "Khách báo đã chuyển" -> records payment_claim WITHOUT PAID or Ledger
  const claimRes = recordBuyerPaymentClaim(db, {
    order_id_or_number: "HNX-P2-1",
    buyer_user_id: "buyer_p2",
    note: "FT123456",
  });
  assert.equal(claimRes.order.payment_claim?.status, "CLAIMED");
  assert.equal(claimRes.order.payment_status, "UNPAID");
  assert.equal(db.ledger.length, 0);

  // Buyer / guest cannot self-mark PAID via recordPayment
  assert.throws(
    () =>
      recordPayment(
        db,
        { actor_id: "buyer_p2", role: "guest", scope_id: "guest:legacy" },
        { order_id: "ord_p2", amount: 200000, provider_reference: "SELF-1", payment_method: "VIETQR", client_operation_id: "op_self", is_simulation: true }
      ),
    (err: unknown) => err instanceof CommandError && err.code === "SELLER_ROLE_REQUIRED" && err.status === 403
  );
  assert.equal(db.ledger.length, 0);

  // Only shop owner marks PAID and writes Ledger
  const sellerPaid = recordPayment(
    db,
    { actor_id: "seller_p2", role: "seller", scope_id: "seller:store_p2" },
    { order_id: "ord_p2", amount: 200000, provider_reference: "SHOP-1", payment_method: "VIETQR", client_operation_id: "op_shop", is_simulation: true }
  );
  assert.equal(sellerPaid.order.payment_status, "PAID");
  assert.equal(db.ledger.length, 1);
});

test("Part 3: Billing config (grace 5d, soft lock off), add-on eligibility, 14-day expiry, QD-04/06 switch, and CD-04C PAID check", async () => {
  assert.equal(BILLING_CONFIG.GRACE_PERIOD_DAYS, 5);
  assert.equal(BILLING_CONFIG.PENDING_ORDER_EXPIRY_DAYS, 14);
  assert.equal(BILLING_CONFIG.SOFT_LOCK_ENABLED, false);
  assert.equal(BILLING_ADDONS.find((a) => a.code === "TX_100")?.min_plan_required, "FREE");
  assert.equal(BILLING_ADDONS.find((a) => a.code === "STORE_1")?.min_plan_required, "STARTER");
  assert.equal(BILLING_ADDONS.find((a) => a.code === "USER_1")?.min_plan_required, undefined);

  resetRateLimiterForTests();
  const authStore = new MemoryAuthStore();
  const billingStore = new MemoryBillingStore();
  const { user } = await registerUser({ phone: "0988776655", password: "Password1!" }, undefined, authStore);
  const adminRes = await registerUser({ phone: "0988776600", password: "Password1!" }, undefined, authStore);
  const admin = { ...adminRes.user, platform_role: "PLATFORM_ADMIN" as const };

  // CD-04C: Cannot cancel renewal on FREE / unpaid subscription
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { action: "CANCEL_RENEWAL" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "NO_PAID_SUBSCRIPTION" && err.status === 409
  );

  // BASE_PLAN without or invalid billing_period MUST be rejected clearly (no legacy 199k/499k/1.290k fallback)
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { order_type: "BASE_PLAN", plan_code: "STARTER" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "BILLING_PERIOD_REQUIRED" && err.status === 400
  );
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { order_type: "BASE_PLAN", plan_code: "PRO", billing_period: "WEEKLY" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "BILLING_PERIOD_REQUIRED" && err.status === 400
  );

  // ENTERPRISE cannot be self-ordered with OR without billing_period
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { order_type: "BASE_PLAN", plan_code: "ENTERPRISE", billing_period: "MONTHLY" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "ENTERPRISE_CONTACT_REQUIRED"
  );
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { order_type: "BASE_PLAN", plan_code: "ENTERPRISE" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "ENTERPRISE_CONTACT_REQUIRED"
  );

  // STORE_1 blocked on FREE (requires STARTER+), USER_1 & TX_100 allowed on FREE
  await assert.rejects(
    () => handleBillingMutation(user, user.personal_actor_id, { order_type: "ADDON_PURCHASE", addon_code: "STORE_1" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "ADDON_PLAN_REQUIREMENT_NOT_MET"
  );
  const userFree = await handleBillingMutation(user, user.personal_actor_id, { order_type: "ADDON_PURCHASE", addon_code: "USER_1" }, billingStore);
  assert.equal("order" in userFree && userFree.order.amount, 39000);
  const starterComboStore = await handleBillingMutation(
    user,
    user.personal_actor_id,
    { order_type: "BASE_PLAN", plan_code: "STARTER", billing_period: "MONTHLY", addon_selections: [{ addonCode: "STORE_1", quantity: 1 }] },
    billingStore
  );
  assert.equal("order" in starterComboStore && starterComboStore.order.amount, 99000 + 79000);
  const txFree = await handleBillingMutation(user, user.personal_actor_id, { order_type: "ADDON_PURCHASE", addon_code: "TX_100" }, billingStore);
  assert.equal("order" in txFree && txFree.order.amount, 39000);
  if ("order" in txFree) {
    await handleBillingMutation(admin, user.personal_actor_id, { action: "CONFIRM_PAID", billing_order_id: txFree.order.id }, billingStore);
  }

  // Purchase PRO MONTHLY (249,000) -> Admin confirms -> preserves TX_100 add-on (QD-06) & clears cancel flags (QD-04)
  const proCreate = await handleBillingMutation(user, user.personal_actor_id, { order_type: "BASE_PLAN", plan_code: "PRO", billing_period: "MONTHLY", amount: 1 }, billingStore);
  assert.equal("order" in proCreate && proCreate.order.amount, BILLING_PLANS.PRO.prices.MONTHLY.amount);
  if ("order" in proCreate) {
    const granted = await handleBillingMutation(admin, user.personal_actor_id, { action: "CONFIRM_PAID", billing_order_id: proCreate.order.id }, billingStore);
    assert.equal("subscription" in granted && granted.subscription.plan_code, "PRO");
    assert.equal("subscription" in granted && granted.subscription.addons.some((a) => a.code === "TX_100"), true);
  }

  // Schedule downgrade PRO -> STARTER (QD-04)
  const downRes = await handleBillingMutation(user, user.personal_actor_id, { action: "SWITCH_PLAN", plan_code: "STARTER" }, billingStore);
  assert.equal("subscription" in downRes && downRes.subscription?.scheduled_plan_code, "STARTER");

  // CANCEL_RENEWAL now succeeds because actor has PAID PRO order
  const cancelRes = await handleBillingMutation(user, user.personal_actor_id, { action: "CANCEL_RENEWAL" }, billingStore);
  assert.equal("subscription" in cancelRes && cancelRes.subscription?.cancel_at_period_end, true);

  // CD-04A2: 14-day stale PENDING order auto-expires and cannot be confirmed
  const staleOrder = {
    id: "bo_stale_14d",
    actor_id: user.personal_actor_id,
    owner_user_id: user.id,
    order_code: "BIL-STALE",
    order_type: "ADDON_PURCHASE" as const,
    plan_code: null,
    addon_code: "TX_100",
    amount: 39000,
    payment_status: "PENDING" as const,
    paid_at: null,
    confirmed_by_admin_id: null,
    created_at: new Date(Date.now() - 15 * 86_400_000).toISOString(),
    updated_at: new Date(Date.now() - 15 * 86_400_000).toISOString(),
  };
  await billingStore.createPendingOrder(staleOrder);
  await assert.rejects(
    () => handleBillingMutation(admin, user.personal_actor_id, { action: "CONFIRM_PAID", billing_order_id: "bo_stale_14d" }, billingStore),
    (err: unknown) => err instanceof BillingGuardError && err.code === "BILLING_ORDER_EXPIRED" && err.status === 409
  );
  const stateAfter = await billingStore.getActorBillingState(user.personal_actor_id);
  assert.equal(stateAfter.orders.find((o) => o.id === "bo_stale_14d")?.payment_status, "EXPIRED");

  // Lifecycle 5-day grace period + scheduled downgrade transition (QD-11 B1)
  const subSample: Subscription = {
    id: "sub_grace_1",
    actor_id: "org_g",
    actor_type: "ORGANIZATION",
    actor_name: "Org G",
    plan_id: BILLING_PLANS.PRO.id,
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "ANNUAL",
    current_period_start: "2025-11-01T00:00:00.000Z",
    current_period_end: "2026-11-01T00:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [
      {
        id: "sub-item-addon-1",
        subscription_id: "sub_grace_1",
        item_type: "ADDON",
        addon_code: "PROD_100",
        quantity: 1,
        unit_price: 19000,
        total_amount: 19000,
        effective_from: "2026-01-01T00:00:00.000Z",
        auto_renew: true,
      },
    ],
    activated_at: "2025-11-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  // Day 3 after period_end -> GRACE_PERIOD (<= 5 days)
  const day3 = BillingService.evaluateSubscriptionLifecycle(subSample, new Date("2026-11-04T00:00:00.000Z"));
  assert.equal(day3.status, "GRACE_PERIOD");
  assert.equal(day3.plan_code, "PRO");
  // Day 6 after period_end -> EXPIRED back to FREE (> 5 days)
  const day6 = BillingService.evaluateSubscriptionLifecycle(subSample, new Date("2026-11-07T00:00:00.000Z"));
  assert.equal(day6.status, "EXPIRED");
  assert.equal(day6.plan_code, "FREE");

  // Cancel add-on renewal preserves item until end of period (CD-03 PA B)
  const cancelledAddonSub = BillingService.setAddonAutoRenew(subSample, "PROD_100", false);
  assert.equal(cancelledAddonSub.items[0].auto_renew, false);
  assert.equal(cancelledAddonSub.items[0].effective_to, subSample.current_period_end);

  // Verify combo order (PRO 249,000 + TX_100 39,000 - 10% WELCOME2026 = 259,200) and multi-addon grant
  const comboOrder = await handleBillingMutation(
    user,
    user.personal_actor_id,
    {
      order_type: "BASE_PLAN",
      plan_code: "PRO",
      billing_period: "MONTHLY",
      addon_selections: [{ addonCode: "TX_100", quantity: 1 }],
      promo_code: "WELCOME2026",
    },
    billingStore
  );
  assert.equal("order" in comboOrder && comboOrder.order.amount, 259200);

  // CD-07E check
  const metrics = computeBillingUsageMetrics({
    isPersonal: true,
    organizationId: "org_1",
    storeId: "store_1",
    orders: [],
    products: [
      { organization_id: "org_1", store_id: "store_1", product_status: "ACTIVE" },
      { organization_id: "org_1", store_id: "store_1", product_status: null },
    ],
    organizationMembers: [],
  });
  assert.equal(metrics.productsUsed, 1);
});
