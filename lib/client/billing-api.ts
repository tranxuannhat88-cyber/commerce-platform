import { BILLING_CONFIG, BILLING_PLANS } from "../billing/plans-config.ts";
import { BILLING_ADDONS } from "../billing/addons-config.ts";
import type {
  BillingInvoice,
  BillingOrder,
  BillingOrderItem,
  BillingOrderType,
  BillingPeriod,
  BillingPlanCode,
  Subscription,
  SubscriptionItem,
  SubscriptionStatus,
} from "@/lib/billing/types";

function mapServerOrderToClientOrder(raw: Record<string, unknown>): BillingOrder {
  if (typeof raw.order_number === "string" && typeof raw.total_amount === "number") {
    return raw as unknown as BillingOrder;
  }
  const meta = (raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {}) as Record<string, unknown>;
  const bank = BILLING_CONFIG.DEFAULT_PAYMENT_BANK;
  const orderCode = String(raw.order_code || raw.id || "BIL-000");
  const totalAmount = Number(raw.amount ?? raw.total_amount ?? 0);
  const subtotal = Number(meta.subtotal ?? totalAmount);
  const discountAmount = Number(meta.discount_amount ?? 0);
  const paymentRef = String(meta.payment_reference || `COMMERCE ${orderCode}`);
  const qrCodeUrl =
    typeof meta.qr_code_url === "string"
      ? meta.qr_code_url
      : `https://img.vietqr.io/image/${bank.BANK_BIN}-${bank.ACCOUNT_NUMBER}-compact2.png?amount=${totalAmount}&addInfo=${encodeURIComponent(paymentRef)}&accountName=${encodeURIComponent(bank.ACCOUNT_NAME)}`;
  const rawItems = Array.isArray(meta.items) ? (meta.items as BillingOrderItem[]) : [];

  return {
    ...raw,
    id: String(raw.id),
    order_number: orderCode,
    actor_id: String(raw.actor_id || ""),
    actor_type: "ORGANIZATION",
    actor_name: String(raw.actor_id || ""),
    order_type: (raw.order_type as BillingOrderType) || "BASE_PLAN",
    plan_code: (raw.plan_code as BillingPlanCode) || undefined,
    billing_period: meta.billing_cycle === "YEARLY" ? "ANNUAL" : "MONTHLY",
    items: rawItems.length > 0
      ? rawItems
      : [
          {
            id: `item-${raw.id}`,
            billing_order_id: String(raw.id),
            item_type: raw.order_type === "ADDON_PURCHASE" ? "ADDON" : "PLAN",
            reference_id: String(raw.plan_code || raw.addon_code || "BILLING"),
            description: String(raw.plan_code ? `Gói ${raw.plan_code}` : raw.addon_code || "Dịch vụ Billing"),
            quantity: 1,
            unit_price: totalAmount,
            amount: totalAmount,
          },
        ],
    subtotal,
    discount_amount: discountAmount,
    promo_code: typeof meta.promo_code === "string" ? meta.promo_code : undefined,
    tax_amount: 0,
    total_amount: totalAmount,
    currency: "VND",
    payment_method: "VIETQR",
    payment_reference: paymentRef,
    qr_code_url: qrCodeUrl,
    account_number: bank.ACCOUNT_NUMBER,
    account_name: bank.ACCOUNT_NAME,
    bank_name: bank.BANK_NAME,
    bank_bin: bank.BANK_BIN,
    status: (raw.payment_status as BillingOrder["status"]) || "PENDING",
    created_at: String(raw.created_at || new Date().toISOString()),
    paid_at: typeof raw.paid_at === "string" ? raw.paid_at : undefined,
  };
}

function mapServerInvoiceToClientInvoice(raw: Record<string, unknown>): BillingInvoice {
  const amount = Number(raw.amount ?? raw.total_amount ?? 0);
  const taxAmount = Number(raw.tax_amount ?? 0);
  const totalAmount = Number(raw.total_amount ?? raw.amount ?? 0);
  return {
    ...raw,
    id: String(raw.id || ""),
    invoice_number: String(raw.invoice_number || ""),
    billing_order_id: String(raw.billing_order_id || ""),
    actor_id: String(raw.actor_id || ""),
    actor_name: String(raw.actor_name || raw.actor_id || ""),
    tax_code: typeof raw.tax_code === "string" ? raw.tax_code : undefined,
    amount,
    tax_amount: taxAmount,
    total_amount: totalAmount,
    status: raw.status === "PAID" ? "PAID" : "ISSUED",
    issued_at: String(raw.issued_at || new Date().toISOString()),
    description: String(raw.description || ""),
  };
}

function mapServerSubscriptionToClientSubscription(raw: Record<string, unknown>): Subscription {
  const planCode = (String(raw.plan_code || "FREE").toUpperCase() as BillingPlanCode) in BILLING_PLANS
    ? (String(raw.plan_code || "FREE").toUpperCase() as BillingPlanCode)
    : "FREE";
  const planMeta = BILLING_PLANS[planCode];
  const billingPeriod: BillingPeriod =
    raw.billing_period === "ANNUAL" || raw.billing_cycle === "YEARLY" ? "ANNUAL" : "MONTHLY";
  const updatedAt = String(raw.updated_at || new Date().toISOString());
  const startDate =
    typeof raw.current_period_start === "string" && raw.current_period_start
      ? raw.current_period_start
      : updatedAt;
  const startMs = Date.parse(startDate);
  const fallbackEndMs = (Number.isFinite(startMs) ? startMs : Date.now()) + (billingPeriod === "ANNUAL" ? 365 : 30) * 86_400_000;
  const endDate =
    typeof raw.current_period_end === "string" && raw.current_period_end
      ? raw.current_period_end
      : new Date(fallbackEndMs).toISOString();

  let items: SubscriptionItem[] = [];
  if (Array.isArray(raw.items)) {
    items = raw.items as SubscriptionItem[];
  } else if (Array.isArray(raw.addons)) {
    items = (raw.addons as Array<Record<string, unknown>>)
      .filter((a) => a && a.active !== false && typeof a.code === "string")
      .map((a) => {
        const code = String(a.code).toUpperCase();
        const catalog = BILLING_ADDONS.find((c) => c.code === code);
        return {
          id: `sub-item-${String(raw.id || "sub")}-${code}`,
          subscription_id: String(raw.id || ""),
          item_type: "ADDON" as const,
          addon_id: catalog?.id || code,
          addon_code: code,
          addon_name: catalog?.name || code,
          quantity: 1,
          unit_price: catalog?.price || 0,
          total_amount: catalog?.price || 0,
          effective_from: typeof a.effective_from === "string" ? a.effective_from : startDate,
          effective_to: typeof a.effective_to === "string" ? a.effective_to : undefined,
          auto_renew: typeof a.auto_renew === "boolean" ? a.auto_renew : true,
        };
      });
  }

  const scheduledCode = typeof raw.scheduled_plan_code === "string" ? raw.scheduled_plan_code.toUpperCase() : null;
  const scheduledDowngradePlanId =
    typeof raw.scheduled_downgrade_plan_id === "string"
      ? raw.scheduled_downgrade_plan_id
      : scheduledCode && scheduledCode in BILLING_PLANS
        ? BILLING_PLANS[scheduledCode as BillingPlanCode].id
        : null;

  return {
    ...raw,
    id: String(raw.id || `sub-${String(raw.actor_id || "actor")}`),
    actor_id: String(raw.actor_id || ""),
    actor_type: raw.actor_type === "ORGANIZATION" ? "ORGANIZATION" : "PERSONAL",
    actor_name: String(raw.actor_name || raw.actor_id || ""),
    plan_id: String(raw.plan_id || planMeta.id),
    plan_code: planCode,
    status: (typeof raw.status === "string" ? raw.status : "ACTIVE") as SubscriptionStatus,
    billing_period: billingPeriod,
    current_period_start: startDate,
    current_period_end: endDate,
    cancel_at_period_end: Boolean(raw.cancel_at_period_end),
    scheduled_downgrade_plan_id: scheduledDowngradePlanId,
    items,
    activated_at: typeof raw.activated_at === "string" ? raw.activated_at : startDate,
    updated_at: updatedAt,
  };
}

export class BillingApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface BillingStateSnapshot {
  actor_id: string;
  subscription: Subscription | null;
  orders: BillingOrder[];
  invoices: BillingInvoice[];
}

const BILLING_CACHE_TTL_MS = 12_000;
const billingSnapshotCache = new Map<string, { at: number; snapshot: BillingStateSnapshot }>();
const billingInFlightRequests = new Map<string, Promise<BillingStateSnapshot>>();

export function invalidateBillingStateCache(actorId?: string): void {
  if (actorId) {
    billingSnapshotCache.delete(actorId);
    billingInFlightRequests.delete(actorId);
    return;
  }
  billingSnapshotCache.clear();
  billingInFlightRequests.clear();
}

export async function fetchActorBillingState(
  actorId: string,
  fetchImpl: typeof fetch = fetch
): Promise<BillingStateSnapshot> {
  const useSharedCache = fetchImpl === fetch;
  if (useSharedCache) {
    const cached = billingSnapshotCache.get(actorId);
    if (cached && Date.now() - cached.at < BILLING_CACHE_TTL_MS) {
      return cached.snapshot;
    }
    const existing = billingInFlightRequests.get(actorId);
    if (existing) return existing;
  }

  const runFetch = async (): Promise<BillingStateSnapshot> => {
    const res = await fetchImpl(
      `/api/billing?actor_id=${encodeURIComponent(actorId)}`,
      { cache: "no-store" }
    );
    const data = await res.json();
    if (!res.ok || !data?.success) {
      throw new BillingApiError(
        data?.code || "BILLING_FETCH_FAILED",
        data?.error || "Không thể tải dữ liệu Billing từ máy chủ.",
        res.status
      );
    }
    const snapshot: BillingStateSnapshot = {
      actor_id: String(data.actor_id || actorId),
      subscription: data.subscription ? mapServerSubscriptionToClientSubscription(data.subscription as Record<string, unknown>) : null,
      orders: Array.isArray(data.orders) ? data.orders.map((o: Record<string, unknown>) => mapServerOrderToClientOrder(o)) : [],
      invoices: Array.isArray(data.invoices) ? data.invoices.map((i: Record<string, unknown>) => mapServerInvoiceToClientInvoice(i)) : [],
    };
    if (useSharedCache) {
      billingSnapshotCache.set(actorId, { at: Date.now(), snapshot });
    }
    return snapshot;
  };

  if (!useSharedCache) {
    return runFetch();
  }

  const promise = runFetch().finally(() => {
    billingInFlightRequests.delete(actorId);
  });
  billingInFlightRequests.set(actorId, promise);
  return promise;
}

export async function createBillingOrderOnServer(
  params: {
    actorId: string;
    orderType: BillingOrderType;
    planCode?: BillingPlanCode;
    billingPeriod?: BillingPeriod;
    addonCode?: string;
    addonSelections?: { addonCode: string; quantity: number }[];
    promoCode?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<BillingOrder> {
  const payload: Record<string, unknown> = {
    actor_id: params.actorId,
    order_type: params.orderType,
    billing_period: params.billingPeriod || "MONTHLY",
  };
  if (params.planCode) payload.plan_code = params.planCode;
  if (params.addonCode) payload.addon_code = params.addonCode;
  if (params.addonSelections && params.addonSelections.length > 0) {
    payload.addon_selections = params.addonSelections;
  }
  if (params.promoCode) payload.promo_code = params.promoCode;

  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data?.success || !data?.order) {
    throw new BillingApiError(
      data?.code || "BILLING_ORDER_CREATE_FAILED",
      data?.error || "Không thể tạo yêu cầu thanh toán gói dịch vụ.",
      res.status
    );
  }
  invalidateBillingStateCache(params.actorId);
  return mapServerOrderToClientOrder(data.order as Record<string, unknown>);
}

export async function confirmBillingOrderOnServer(
  actorId: string,
  billingOrderId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{
  order: BillingOrder;
  invoice: BillingInvoice;
  subscription: Subscription;
}> {
  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: actorId,
      action: "CONFIRM_PAID",
      billing_order_id: billingOrderId,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new BillingApiError(
      data?.code || "FORBIDDEN_BILLING_WRITE",
      data?.error || "Không có quyền xác nhận thanh toán gói dịch vụ.",
      res.status
    );
  }
  invalidateBillingStateCache(actorId);
  return {
    order: mapServerOrderToClientOrder((data.order || {}) as Record<string, unknown>),
    invoice: mapServerInvoiceToClientInvoice((data.invoice || {}) as Record<string, unknown>),
    subscription: mapServerSubscriptionToClientSubscription((data.subscription || {}) as Record<string, unknown>),
  };
}

export async function cancelBillingRenewalOnServer(
  actorId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ subscription: Subscription }> {
  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ actor_id: actorId, action: "CANCEL_RENEWAL" }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new BillingApiError(
      data?.code || "BILLING_CANCEL_FAILED",
      data?.error || "Không thể hủy tự động gia hạn.",
      res.status
    );
  }
  return { subscription: mapServerSubscriptionToClientSubscription((data.subscription || {}) as Record<string, unknown>) };
}

export async function reactivateBillingRenewalOnServer(
  actorId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ subscription: Subscription }> {
  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ actor_id: actorId, action: "REACTIVATE_RENEWAL" }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new BillingApiError(
      data?.code || "BILLING_REACTIVATE_FAILED",
      data?.error || "Không thể tiếp tục gia hạn gói.",
      res.status
    );
  }
  return { subscription: mapServerSubscriptionToClientSubscription((data.subscription || {}) as Record<string, unknown>) };
}

export async function switchBillingPlanOnServer(
  actorId: string,
  targetPlanCode: BillingPlanCode,
  billingPeriod: BillingPeriod = "MONTHLY",
  fetchImpl: typeof fetch = fetch
): Promise<{ subscription?: Subscription; order?: BillingOrder; scheduled_downgrade?: boolean }> {
  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: actorId,
      action: "SWITCH_PLAN",
      plan_code: targetPlanCode,
      billing_period: billingPeriod,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new BillingApiError(
      data?.code || "BILLING_SWITCH_PLAN_FAILED",
      data?.error || "Không thể chuyển đổi gói dịch vụ.",
      res.status
    );
  }
  return {
    subscription: data.subscription ? mapServerSubscriptionToClientSubscription(data.subscription as Record<string, unknown>) : undefined,
    order: data.order ? mapServerOrderToClientOrder(data.order as Record<string, unknown>) : undefined,
    scheduled_downgrade: Boolean(data.scheduled_downgrade),
  };
}

export async function cancelAddonRenewalOnServer(
  actorId: string,
  addonCode: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ subscription: Subscription }> {
  const res = await fetchImpl("/api/billing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: actorId,
      action: "CANCEL_ADDON_RENEWAL",
      addon_code: addonCode,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new BillingApiError(
      data?.code || "ADDON_CANCEL_FAILED",
      data?.error || "Không thể hủy gia hạn Add-on.",
      res.status
    );
  }
  return { subscription: mapServerSubscriptionToClientSubscription((data.subscription || {}) as Record<string, unknown>) };
}
