import test from "node:test";
import assert from "node:assert/strict";
import { BillingService } from "../../lib/billing/billing-service.ts";
import type { BillingInvoice, Subscription } from "../../lib/billing/types.ts";

test("ADDON_PURCHASE on annual PRO subscription preserves base plan, period, cancel flag, and scheduled downgrade", () => {
  const activeProSub: Subscription = {
    id: "sub_pro_1",
    actor_id: "org_1",
    actor_type: "ORGANIZATION",
    actor_name: "Org 1",
    plan_id: "plan-pro",
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "ANNUAL",
    current_period_start: "2026-01-01T00:00:00.000Z",
    current_period_end: "2027-01-01T00:00:00.000Z",
    cancel_at_period_end: true,
    scheduled_downgrade_plan_id: "plan-growth",
    items: [
      {
        id: "sub-item-base-init",
        subscription_id: "sub_pro_1",
        item_type: "BASE_PLAN",
        quantity: 1,
        unit_price: 2000000,
        total_amount: 2000000,
        effective_from: "2026-01-01T00:00:00.000Z",
      },
    ],
    activated_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };

  const addonOrder = BillingService.createBillingOrder({
    actorId: "org_1",
    actorType: "ORGANIZATION",
    actorName: "Org 1",
    orderType: "ADDON_PURCHASE",
    addonSelections: [{ addonCode: "TX_100", quantity: 1 }],
  });

  const { updatedOrder, updatedSubscription, invoice } = BillingService.processPaymentWebhook(
    addonOrder,
    activeProSub,
    []
  );

  assert.equal(updatedOrder.status, "PAID");
  assert.equal(updatedSubscription.id, "sub_pro_1");
  assert.equal(updatedSubscription.plan_id, "plan-pro");
  assert.equal(updatedSubscription.plan_code, "PRO");
  assert.equal(updatedSubscription.billing_period, "ANNUAL");
  assert.equal(updatedSubscription.current_period_start, "2026-01-01T00:00:00.000Z");
  assert.equal(updatedSubscription.current_period_end, "2027-01-01T00:00:00.000Z");
  assert.equal(updatedSubscription.cancel_at_period_end, true);
  assert.equal(updatedSubscription.scheduled_downgrade_plan_id, "plan-growth");
  assert.equal(updatedSubscription.activated_at, "2026-01-01T00:00:00.000Z");
  assert.equal(updatedSubscription.items.length, 2);
  assert.equal(invoice.id, `inv-${addonOrder.id}`);
});

test("re-confirming Add-on A after buying Add-on B keeps both A and B and preserves A's original paid_at and issued_at", () => {
  const baseSub: Subscription = {
    id: "sub_1",
    actor_id: "org_1",
    actor_type: "ORGANIZATION",
    actor_name: "Org 1",
    plan_id: "plan-pro",
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "MONTHLY",
    current_period_start: "2026-11-01T00:00:00.000Z",
    current_period_end: "2026-12-01T00:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [],
    activated_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };

  const orderA = BillingService.createBillingOrder({
    actorId: "org_1",
    actorType: "ORGANIZATION",
    actorName: "Org 1",
    orderType: "ADDON_PURCHASE",
    addonSelections: [{ addonCode: "TX_100", quantity: 1 }],
  });
  const orderB = BillingService.createBillingOrder({
    actorId: "org_1",
    actorType: "ORGANIZATION",
    actorName: "Org 1",
    orderType: "ADDON_PURCHASE",
    addonSelections: [{ addonCode: "PROD_100", quantity: 1 }],
  });
  assert.notEqual(orderA.id, orderB.id);

  const resA = BillingService.processPaymentWebhook(orderA, baseSub, []);
  const resB = BillingService.processPaymentWebhook(orderB, resA.updatedSubscription, [resA.invoice]);

  assert.equal(resB.updatedSubscription.items.length, 2);

  // Re-confirm orderA (already PAID) against subscription that now has A and B
  const invoices: BillingInvoice[] = [resB.invoice, resA.invoice];
  const replayA = BillingService.processPaymentWebhook(resA.updatedOrder, resB.updatedSubscription, invoices);

  assert.equal(replayA.updatedSubscription.items.length, 2, "must still keep both A and B");
  assert.equal(replayA.updatedOrder.paid_at, resA.updatedOrder.paid_at);
  assert.equal(replayA.invoice.issued_at, resA.invoice.issued_at);
  assert.equal(replayA.invoice.id, resA.invoice.id);
});

test("ADDON_PURCHASE for org_B when only org_A subscription is passed does NOT mutate org_A and creates org_B subscription", () => {
  const orgASub: Subscription = {
    id: "sub_org_A",
    actor_id: "org_A",
    actor_type: "ORGANIZATION",
    actor_name: "Org A",
    plan_id: "plan-pro",
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "ANNUAL",
    current_period_start: "2026-01-01T00:00:00.000Z",
    current_period_end: "2027-01-01T00:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [],
    activated_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  const orgASubSnapshot = JSON.stringify(orgASub);

  const orderB = BillingService.createBillingOrder({
    actorId: "org_B",
    actorType: "ORGANIZATION",
    actorName: "Org B",
    orderType: "ADDON_PURCHASE",
    addonSelections: [{ addonCode: "TX_100", quantity: 1 }],
  });

  const resB = BillingService.processPaymentWebhook(orderB, orgASub, []);
  assert.equal(JSON.stringify(orgASub), orgASubSnapshot, "org_A subscription must remain untouched");
  assert.equal(resB.updatedSubscription.actor_id, "org_B");
  assert.equal(resB.updatedSubscription.plan_code, "FREE");
  assert.equal(resB.updatedSubscription.items.length, 1);
  assert.equal(resB.updatedSubscription.items[0].addon_code, "TX_100");
});

test("0d order (FREEPRO) starts PENDING, fulfills on first webhook returning PAID, and replay is idempotent", () => {
  const zeroOrder = BillingService.createBillingOrder({
    actorId: "org_freepro",
    actorType: "ORGANIZATION",
    actorName: "Org FreePro",
    orderType: "NEW_SUBSCRIPTION",
    planCode: "PRO",
    billingPeriod: "MONTHLY",
    addonSelections: [{ addonCode: "TX_100", quantity: 1 }],
    promoCode: "FREEPRO",
  });

  assert.equal(zeroOrder.total_amount, 0);
  assert.equal(zeroOrder.status, "PENDING");
  assert.equal(zeroOrder.paid_at, undefined);

  const first = BillingService.processPaymentWebhook(zeroOrder, null, []);
  assert.equal(first.updatedOrder.status, "PAID");
  assert.ok(first.updatedOrder.paid_at);
  assert.equal(first.updatedSubscription.plan_code, "PRO");
  assert.equal(first.updatedSubscription.items.length, 2); // BASE_PLAN + TX_100
  assert.equal(first.invoice.total_amount, 0);

  const replay = BillingService.processPaymentWebhook(first.updatedOrder, first.updatedSubscription, [first.invoice]);
  assert.equal(replay.updatedSubscription.items.length, 2, "replay must not duplicate base or addon items");
  assert.equal(replay.invoice.id, first.invoice.id);
  assert.equal(replay.invoice.issued_at, first.invoice.issued_at);
  assert.equal(replay.updatedOrder.paid_at, first.updatedOrder.paid_at);
});

test("resolveLatestActorSubscription & upsertSubscriptionInList pick newer cancel/downgrade state and preserve it across Add-on B", () => {
  const olderInList: Subscription = {
    id: "sub_actor_1",
    actor_id: "actor_1",
    actor_type: "ORGANIZATION",
    actor_name: "Org 1",
    plan_id: "plan-pro",
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "ANNUAL",
    current_period_start: "2026-01-01T00:00:00.000Z",
    current_period_end: "2027-01-01T00:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [],
    activated_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-02-01T00:00:00.000Z",
  };
  const otherActorSub: Subscription = {
    ...olderInList,
    id: "sub_actor_2",
    actor_id: "actor_2",
    actor_name: "Org 2",
  };
  const newerActiveSub: Subscription = {
    ...olderInList,
    cancel_at_period_end: true,
    scheduled_downgrade_plan_id: "plan-starter",
    updated_at: "2026-03-01T00:00:00.000Z",
  };

  const resolved = BillingService.resolveLatestActorSubscription("actor_1", newerActiveSub, [olderInList, otherActorSub]);
  assert.ok(resolved);
  assert.equal(resolved.cancel_at_period_end, true);
  assert.equal(resolved.scheduled_downgrade_plan_id, "plan-starter");

  const orderB = BillingService.createBillingOrder({
    actorId: "actor_1",
    actorType: "ORGANIZATION",
    actorName: "Org 1",
    orderType: "ADDON_PURCHASE",
    addonSelections: [{ addonCode: "PROD_100", quantity: 1 }],
  });
  const resB = BillingService.processPaymentWebhook(orderB, resolved, []);
  assert.equal(resB.updatedSubscription.cancel_at_period_end, true);
  assert.equal(resB.updatedSubscription.scheduled_downgrade_plan_id, "plan-starter");
  assert.equal(resB.updatedSubscription.plan_code, "PRO");

  const updatedList = BillingService.upsertSubscriptionInList([olderInList, otherActorSub], resB.updatedSubscription);
  assert.equal(updatedList.length, 2);
  assert.equal(updatedList.find((s) => s.actor_id === "actor_1")?.cancel_at_period_end, true);
  assert.equal(updatedList.find((s) => s.actor_id === "actor_1")?.scheduled_downgrade_plan_id, "plan-starter");
  assert.equal(updatedList.find((s) => s.actor_id === "actor_2")?.cancel_at_period_end, false);
});

test("mutateActorSubscription rejects actor_B when only actor_A exists and leaves actor_A 100% untouched", () => {
  const actorASub: Subscription = {
    id: "sub_actor_A",
    actor_id: "actor_A",
    actor_type: "ORGANIZATION",
    actor_name: "Actor A",
    plan_id: "plan-pro",
    plan_code: "PRO",
    status: "ACTIVE",
    billing_period: "MONTHLY",
    current_period_start: "2026-01-01T00:00:00.000Z",
    current_period_end: "2026-02-01T00:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [],
    activated_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  const snapshotA = JSON.stringify(actorASub);

  assert.throws(
    () => BillingService.mutateActorSubscription("actor_B", actorASub, [actorASub], (s) => BillingService.cancelSubscription(s)),
    /Không tìm thấy thuê bao cho chủ thể actor_B/
  );
  assert.throws(
    () => BillingService.mutateActorSubscription("actor_B", actorASub, [actorASub], (s) => BillingService.reactivateSubscription(s)),
    /Không tìm thấy thuê bao cho chủ thể actor_B/
  );
  assert.throws(
    () => BillingService.mutateActorSubscription("actor_B", actorASub, [actorASub], (s) => BillingService.scheduleDowngrade(s, "STARTER")),
    /Không tìm thấy thuê bao cho chủ thể actor_B/
  );
  assert.equal(JSON.stringify(actorASub), snapshotA);
});

test("upgrading BASE_PLAN (STARTER -> PRO) preserves existing ADDON items and their original effective_from, replay is idempotent", () => {
  const originalEffectiveFrom = "2026-01-15T10:00:00.000Z";
  const starterSubWithAddon: Subscription = {
    id: "sub_upgrade_1",
    actor_id: "org_upgrade",
    actor_type: "ORGANIZATION",
    actor_name: "Org Upgrade",
    plan_id: "plan-starter",
    plan_code: "STARTER",
    status: "ACTIVE",
    billing_period: "MONTHLY",
    current_period_start: "2026-01-15T10:00:00.000Z",
    current_period_end: "2026-02-15T10:00:00.000Z",
    cancel_at_period_end: false,
    scheduled_downgrade_plan_id: null,
    items: [
      {
        id: "sub-item-base-old",
        subscription_id: "sub_upgrade_1",
        item_type: "BASE_PLAN",
        quantity: 1,
        unit_price: 99000,
        total_amount: 99000,
        effective_from: originalEffectiveFrom,
      },
      {
        id: "sub-item-addon-old-1",
        subscription_id: "sub_upgrade_1",
        item_type: "ADDON",
        addon_id: "addon_prod_100",
        addon_code: "PROD_100",
        addon_name: "Gói +100 Sản Phẩm",
        metric: "products_limit",
        increment_value: 100,
        quantity: 1,
        unit_price: 49000,
        total_amount: 49000,
        effective_from: originalEffectiveFrom,
      },
    ],
    activated_at: originalEffectiveFrom,
    updated_at: originalEffectiveFrom,
  };

  const upgradeOrder = BillingService.createBillingOrder({
    actorId: "org_upgrade",
    actorType: "ORGANIZATION",
    actorName: "Org Upgrade",
    orderType: "NEW_SUBSCRIPTION",
    planCode: "PRO",
    billingPeriod: "MONTHLY",
    addonSelections: [],
  });

  const first = BillingService.processPaymentWebhook(upgradeOrder, starterSubWithAddon, []);
  assert.equal(first.updatedSubscription.plan_code, "PRO");
  const baseItems = first.updatedSubscription.items.filter((i) => i.item_type === "BASE_PLAN");
  const addonItems = first.updatedSubscription.items.filter((i) => i.item_type === "ADDON");
  assert.equal(baseItems.length, 1, "must have exactly 1 BASE_PLAN item");
  assert.equal(baseItems[0].id, `sub-item-base-${upgradeOrder.id}`);
  assert.equal(addonItems.length, 1, "must preserve existing PROD_100 addon");
  assert.equal(addonItems[0].addon_code, "PROD_100");
  assert.equal(addonItems[0].effective_from, originalEffectiveFrom);

  // Replay upgrade order -> no duplicate BASE_PLAN or ADDON
  const replay = BillingService.processPaymentWebhook(first.updatedOrder, first.updatedSubscription, [first.invoice]);
  assert.equal(replay.updatedSubscription.items.filter((i) => i.item_type === "BASE_PLAN").length, 1);
  assert.equal(replay.updatedSubscription.items.filter((i) => i.item_type === "ADDON").length, 1);
});
