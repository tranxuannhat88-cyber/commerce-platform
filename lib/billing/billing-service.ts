import type {
  BillingOrder,
  BillingOrderItem,
  BillingOrderType,
  BillingPeriod,
  BillingPlanCode,
  BillingInvoice,
  Subscription,
  SubscriptionItem,
} from "./types.ts";
import { BILLING_CONFIG, BILLING_PLANS } from "./plans-config.ts";
import { BILLING_ADDONS } from "./addons-config.ts";

export const BILLING_PLAN_RANK: Record<BillingPlanCode, number> = {
  FREE: 0,
  STARTER: 1,
  PRO: 2,
  BUSINESS: 3,
  ENTERPRISE: 4,
};

export function isPlanAtLeast(current: BillingPlanCode, required?: BillingPlanCode): boolean {
  if (!required) return true;
  return (BILLING_PLAN_RANK[current] ?? 0) >= (BILLING_PLAN_RANK[required] ?? 0);
}

export class BillingService {
  /**
   * Authoritative Server-side Order Calculation & Creation
   * Prevents any client price tampering by looking up real prices from plans-config & addons-config.
   */
  public static createBillingOrder({
    actorId,
    actorType,
    actorName,
    orderType,
    planCode,
    billingPeriod = "MONTHLY",
    addonSelections = [],
    promoCode,
  }: {
    actorId: string;
    actorType: "PERSONAL" | "ORGANIZATION";
    actorName: string;
    orderType: BillingOrderType;
    planCode?: BillingPlanCode;
    billingPeriod?: BillingPeriod;
    addonSelections?: { addonCode: string; quantity: number }[];
    promoCode?: string;
  }): BillingOrder {
    if (planCode === "ENTERPRISE") {
      throw new Error("Gói Enterprise vui lòng sử dụng mục Liên hệ tư vấn.");
    }
    const orderItems: BillingOrderItem[] = [];
    let subtotal = 0;

    // 1. Calculate Base Plan if applicable
    if (planCode && planCode !== "FREE") {
      const plan = BILLING_PLANS[planCode];
      if (plan) {
        const price = plan.prices[billingPeriod].amount;
        orderItems.push({
          id: `item-plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          billing_order_id: "",
          item_type: "PLAN",
          reference_id: plan.id,
          description: `Gói ${plan.name} (${
            billingPeriod === "ANNUAL" ? "12 Tháng - Tiết kiệm 2 tháng" : "Hàng Tháng"
          })`,
          quantity: 1,
          unit_price: price,
          amount: price,
        });
        subtotal += price;
      }
    }

    // 2. Calculate Add-ons
    addonSelections.forEach((sel) => {
      const addon = BILLING_ADDONS.find((a) => a.code === sel.addonCode);
      if (addon && sel.quantity > 0) {
        const itemAmount = addon.price * sel.quantity;
        orderItems.push({
          id: `item-addon-${addon.code}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          billing_order_id: "",
          item_type: "ADDON",
          reference_id: addon.id,
          description: `${addon.name} (x${sel.quantity})`,
          quantity: sel.quantity,
          unit_price: addon.price,
          amount: itemAmount,
        });
        subtotal += itemAmount;
      }
    });

    // 3. Discount calculation (Promo Code)
    let discountAmount = 0;
    if (promoCode) {
      const cleanCode = promoCode.trim().toUpperCase();
      if (cleanCode === "WELCOME2026" || cleanCode === "TESTVIP") {
        discountAmount = Math.round(subtotal * 0.1); // 10% discount
      } else if (cleanCode === "FREEPRO") {
        discountAmount = subtotal; // 100% demo
      }
    }

    const taxAmount = 0; // Tax standard 0% for test, configurable
    const totalAmount = Math.max(0, subtotal - discountAmount + taxAmount);

    const now = new Date();
    const dateStr = now.toISOString().slice(2, 10).replace(/-/g, "");
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const orderNumber = `BILL${dateStr}-${randomSuffix}`;
    const paymentRef = `COMMERCE ${orderNumber}`;

    const bank = BILLING_CONFIG.DEFAULT_PAYMENT_BANK;
    const qrUrl = `https://img.vietqr.io/image/${bank.BANK_BIN}-${
      bank.ACCOUNT_NUMBER
    }-compact2.png?amount=${totalAmount}&addInfo=${encodeURIComponent(
      paymentRef
    )}&accountName=${encodeURIComponent(bank.ACCOUNT_NAME)}`;

    const billingOrder: BillingOrder = {
      id: `order-bill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      order_number: orderNumber,
      actor_id: actorId,
      actor_type: actorType,
      actor_name: actorName,
      order_type: orderType,
      plan_code: planCode,
      billing_period: billingPeriod,
      items: orderItems,
      subtotal,
      discount_amount: discountAmount,
      promo_code: promoCode,
      tax_amount: taxAmount,
      total_amount: totalAmount,
      currency: "VND",
      payment_method: "VIETQR",
      payment_reference: paymentRef,
      qr_code_url: qrUrl,
      account_number: bank.ACCOUNT_NUMBER,
      account_name: bank.ACCOUNT_NAME,
      bank_name: bank.BANK_NAME,
      bank_bin: bank.BANK_BIN,
      status: "PENDING",
      created_at: now.toISOString(),
      paid_at: undefined,
    };

    return billingOrder;
  }

  /**
   * Process Webhook Confirmation & Activate/Extend Subscription
   */
  public static processPaymentWebhook(
    order: BillingOrder,
    currentSubscription: Subscription | null,
    existingInvoices: BillingInvoice[] = []
  ): {
    updatedOrder: BillingOrder;
    updatedSubscription: Subscription;
    invoice: BillingInvoice;
  } {
    const now = new Date();
    const paidAt = now.toISOString();
    const matchingSubscription =
      currentSubscription && currentSubscription.actor_id === order.actor_id
        ? currentSubscription
        : null;
    const existingInvoice = existingInvoices.find((inv) => inv.billing_order_id === order.id);
    const deterministicSubId = matchingSubscription?.id || `sub-${order.id}`;

    const buildAddonItemId = (item: BillingOrderItem, addonCode: string) =>
      `sub-item-addon-${order.id}-${item.id || addonCode}`;

    const alreadyInSubscription = Boolean(
      matchingSubscription?.items?.some(
        (it) =>
          it.id === `sub-item-base-${order.id}` ||
          it.id.startsWith(`sub-item-addon-${order.id}-`)
      )
    );
    const alreadyFulfilled = Boolean(existingInvoice) || alreadyInSubscription;

    if (alreadyFulfilled) {
      const originalPaidAt = order.paid_at || existingInvoice?.issued_at || paidAt;
      const updatedOrder: BillingOrder = {
        ...order,
        status: "PAID",
        paid_at: originalPaidAt,
      };
      const invoice: BillingInvoice = existingInvoice || {
        id: `inv-${order.id}`,
        invoice_number: `INV-${order.order_number}`,
        billing_order_id: order.id,
        actor_id: order.actor_id,
        actor_name: order.actor_name,
        amount: order.total_amount,
        tax_amount: order.tax_amount,
        total_amount: order.total_amount,
        status: "PAID",
        issued_at: originalPaidAt,
        description: `Thanh toán ${
          order.plan_code ? `Gói ${order.plan_code}` : "Dịch vụ mở rộng"
        } (${order.billing_period === "ANNUAL" ? "Hàng năm" : "Hàng tháng"})`,
      };
      const fallbackSubscription: Subscription = matchingSubscription || {
        id: deterministicSubId,
        actor_id: order.actor_id,
        actor_type: order.actor_type,
        actor_name: order.actor_name,
        plan_id: BILLING_PLANS[order.plan_code || "FREE"]?.id || "plan-free",
        plan_code: order.plan_code || "FREE",
        status: "ACTIVE",
        billing_period: order.billing_period || "MONTHLY",
        current_period_start: originalPaidAt,
        current_period_end: originalPaidAt,
        cancel_at_period_end: false,
        scheduled_downgrade_plan_id: null,
        items: [],
        activated_at: originalPaidAt,
        updated_at: originalPaidAt,
      };
      return {
        updatedOrder,
        updatedSubscription: matchingSubscription || fallbackSubscription,
        invoice,
      };
    }

    // 1. Mark Order as PAID
    const updatedOrder: BillingOrder = {
      ...order,
      status: "PAID",
      paid_at: paidAt,
    };

    // 2. Calculate Period End Date
    const periodMonths = order.billing_period === "ANNUAL" ? 12 : 1;
    const endDate = new Date(now);
    endDate.setMonth(endDate.getMonth() + periodMonths);

    // 3. Build Subscription Items (deterministic IDs)
    const newItems: SubscriptionItem[] = [];

    if (order.plan_code && order.plan_code !== "FREE") {
      newItems.push({
        id: `sub-item-base-${order.id}`,
        subscription_id: deterministicSubId,
        item_type: "BASE_PLAN",
        quantity: 1,
        unit_price: order.subtotal,
        total_amount: order.subtotal,
        effective_from: paidAt,
      });
    }

    order.items
      .filter((i) => i.item_type === "ADDON")
      .forEach((item) => {
        const addon = BILLING_ADDONS.find((a) => a.id === item.reference_id);
        if (addon) {
          newItems.push({
            id: buildAddonItemId(item, addon.code),
            subscription_id: deterministicSubId,
            item_type: "ADDON",
            addon_id: addon.id,
            addon_code: addon.code,
            addon_name: addon.name,
            metric: addon.metric,
            increment_value: addon.increment_value,
            quantity: item.quantity,
            unit_price: item.unit_price,
            total_amount: item.amount,
            effective_from: paidAt,
          });
        }
      });

    const isAddonPurchaseOnExisting =
      order.order_type === "ADDON_PURCHASE" && Boolean(matchingSubscription);

    const existingItems = matchingSubscription?.items || [];
    const preservedAddonItems = existingItems.filter((ex) => ex.item_type === "ADDON");
    const mergedAddonItems = newItems.filter(
      (item) => !existingItems.some((ex) => ex.id === item.id)
    );
    const mergedUpgradeItems = newItems.filter(
      (item) => !preservedAddonItems.some((ex) => ex.id === item.id)
    );

    const finalItems = isAddonPurchaseOnExisting
      ? [...existingItems, ...mergedAddonItems]
      : [...preservedAddonItems, ...mergedUpgradeItems];

    // 4. Update or Create Subscription (preserve base plan/period/cancel/downgrade on ADDON_PURCHASE)
    const updatedSubscription: Subscription = isAddonPurchaseOnExisting && matchingSubscription
      ? {
          ...matchingSubscription,
          items: finalItems,
          updated_at: paidAt,
        }
      : {
          id: deterministicSubId,
          actor_id: order.actor_id,
          actor_type: order.actor_type,
          actor_name: order.actor_name,
          plan_id: BILLING_PLANS[order.plan_code || "FREE"]?.id || "plan-free",
          plan_code: order.plan_code || "FREE",
          status: "ACTIVE",
          billing_period: order.billing_period || "MONTHLY",
          current_period_start: paidAt,
          current_period_end: endDate.toISOString(),
          cancel_at_period_end: false,
          scheduled_downgrade_plan_id: null,
          items: finalItems,
          activated_at: matchingSubscription?.activated_at || paidAt,
          updated_at: paidAt,
        };

    // 5. Generate Deterministic Invoice
    const invoice: BillingInvoice = {
      id: `inv-${order.id}`,
      invoice_number: `INV-${order.order_number}`,
      billing_order_id: order.id,
      actor_id: order.actor_id,
      actor_name: order.actor_name,
      amount: order.total_amount,
      tax_amount: order.tax_amount,
      total_amount: order.total_amount,
      status: "PAID",
      issued_at: paidAt,
      description: `Thanh toán ${
        order.plan_code ? `Gói ${order.plan_code}` : "Dịch vụ mở rộng"
      } (${order.billing_period === "ANNUAL" ? "Hàng năm" : "Hàng tháng"})`,
    };

    return {
      updatedOrder,
      updatedSubscription,
      invoice,
    };
  }

  /**
   * Resolve the latest Subscription record for a specific actor_id across both activeSub and subsList.
   * Prefers activeSub when timestamps are equal.
   */
  public static resolveLatestActorSubscription(
    actorId: string,
    activeSub: Subscription | null | undefined,
    subsList: Subscription[] | null | undefined
  ): Subscription | null {
    const matchingActive = activeSub && activeSub.actor_id === actorId ? activeSub : null;
    const matchingInList = (subsList || []).find((s) => s.actor_id === actorId) || null;
    if (matchingActive && matchingInList) {
      const activeTs = Date.parse(matchingActive.updated_at || "") || 0;
      const listTs = Date.parse(matchingInList.updated_at || "") || 0;
      return activeTs >= listTs ? matchingActive : matchingInList;
    }
    return matchingActive || matchingInList || null;
  }

  /**
   * Upsert a Subscription into a list by actor_id without mutating the input array.
   */
  public static upsertSubscriptionInList(subsList: Subscription[], updatedSub: Subscription): Subscription[] {
    const exists = subsList.some((s) => s.actor_id === updatedSub.actor_id);
    if (exists) {
      return subsList.map((s) => (s.actor_id === updatedSub.actor_id ? updatedSub : s));
    }
    return [...subsList, updatedSub];
  }

  /**
   * Mutate the resolved Subscription for a specific actorId; fail-closed if no matching subscription exists.
   */
  public static mutateActorSubscription(
    actorId: string,
    activeSub: Subscription | null | undefined,
    subsList: Subscription[] | null | undefined,
    transform: (sub: Subscription) => Subscription
  ): {
    updatedSubscription: Subscription;
    updatedSubscriptions: Subscription[];
  } {
    const resolved = BillingService.resolveLatestActorSubscription(actorId, activeSub, subsList);
    if (!resolved) {
      throw new Error("Không tìm thấy thuê bao cho chủ thể " + actorId);
    }
    const updatedSubscription = transform(resolved);
    const updatedSubscriptions = BillingService.upsertSubscriptionInList(subsList || [], updatedSubscription);
    return { updatedSubscription, updatedSubscriptions };
  }

  /**
   * Cancel Subscription at period end
   */
  public static cancelSubscription(subscription: Subscription): Subscription {
    return {
      ...subscription,
      cancel_at_period_end: true,
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * Reactivate cancelled subscription
   */
  public static reactivateSubscription(subscription: Subscription): Subscription {
    return {
      ...subscription,
      cancel_at_period_end: false,
      scheduled_downgrade_plan_id: null,
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * Schedule Downgrade at period end (applies cleanly to both MONTHLY & ANNUAL)
   */
  public static scheduleDowngrade(subscription: Subscription, targetPlanCode: BillingPlanCode): Subscription {
    if (targetPlanCode === "ENTERPRISE") {
      throw new Error("Không thể hạ gói sang Enterprise.");
    }
    return {
      ...subscription,
      scheduled_downgrade_plan_id: BILLING_PLANS[targetPlanCode]?.id || targetPlanCode,
      ...(targetPlanCode === "FREE" ? { cancel_at_period_end: true } : {}),
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * Cancel auto-renewal for a recurring capacity add-on; item stays active until period end (CD-03 PA B).
   */
  public static setAddonAutoRenew(
    subscription: Subscription,
    addonItemIdOrCode: string,
    autoRenew: boolean
  ): Subscription {
    const now = new Date().toISOString();
    return {
      ...subscription,
      items: subscription.items.map((item) => {
        if (item.item_type !== "ADDON") return item;
        if (item.id === addonItemIdOrCode || item.addon_code === addonItemIdOrCode) {
          return {
            ...item,
            auto_renew: autoRenew,
            effective_to: autoRenew ? undefined : subscription.current_period_end,
          };
        }
        return item;
      }),
      updated_at: now,
    };
  }

  /**
   * Lifecycle transition helper enforcing 5-day grace period (QD-11 B1) and scheduled downgrades (QD-04).
   */
  public static evaluateSubscriptionLifecycle(
    subscription: Subscription,
    now: Date = new Date()
  ): Subscription {
    if (subscription.plan_code === "FREE") return subscription;
    const periodEndMs = Date.parse(subscription.current_period_end);
    if (!Number.isFinite(periodEndMs) || now.getTime() <= periodEndMs) {
      return subscription;
    }

    const graceEndMs = periodEndMs + BILLING_CONFIG.GRACE_PERIOD_DAYS * 86400000;
    const nowIso = now.toISOString();

    if (subscription.cancel_at_period_end || subscription.scheduled_downgrade_plan_id) {
      const targetPlan = Object.values(BILLING_PLANS).find(
        (p) => p.id === subscription.scheduled_downgrade_plan_id || p.code === subscription.scheduled_downgrade_plan_id
      );
      const nextCode: BillingPlanCode = subscription.cancel_at_period_end
        ? "FREE"
        : targetPlan?.code || "FREE";
      return {
        ...subscription,
        plan_id: BILLING_PLANS[nextCode].id,
        plan_code: nextCode,
        status: "ACTIVE",
        cancel_at_period_end: false,
        scheduled_downgrade_plan_id: null,
        items: subscription.items.filter((it) => it.item_type === "ADDON" && it.auto_renew !== false),
        updated_at: nowIso,
      };
    }

    if (now.getTime() <= graceEndMs) {
      return {
        ...subscription,
        status: "GRACE_PERIOD",
        updated_at: nowIso,
      };
    }

    return {
      ...subscription,
      plan_id: BILLING_PLANS.FREE.id,
      plan_code: "FREE",
      status: "EXPIRED",
      updated_at: nowIso,
    };
  }
}
