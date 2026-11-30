import crypto from "node:crypto";
import type pg from "pg";
import { getPgPool, isPostgresDriverEnabled } from "./pg-pool.ts";
import type { PublicUserView } from "./auth-service.ts";
import { BILLING_CONFIG, BILLING_PLANS } from "../billing/plans-config.ts";
import { BILLING_ADDONS } from "../billing/addons-config.ts";
import { BILLING_PLAN_RANK, isPlanAtLeast } from "../billing/billing-service.ts";
import type { BillingPlanCode } from "../billing/types.ts";

export class BillingGuardError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, message: string, status = 403) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface ServerSubscriptionAddon {
  code: string;
  active: boolean;
  effective_from: string;
  effective_to?: string;
  auto_renew?: boolean;
}

export interface ServerSubscription {
  id: string;
  actor_id: string;
  owner_user_id: string | null;
  plan_code: string;
  billing_cycle: "MONTHLY" | "YEARLY";
  status: string;
  addons: ServerSubscriptionAddon[];
  cancel_at_period_end: boolean;
  scheduled_plan_code: string | null;
  updated_at: string;
}

export interface ServerBillingOrder {
  id: string;
  actor_id: string;
  owner_user_id: string | null;
  order_code: string;
  order_type: "BASE_PLAN" | "ADDON_PURCHASE";
  plan_code: string | null;
  addon_code: string | null;
  amount: number;
  payment_status: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED" | "EXPIRED";
  paid_at: string | null;
  confirmed_by_admin_id: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface BillingSqlClient {
  query<T extends Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface ServerBillingInvoice {
  id: string;
  actor_id: string;
  billing_order_id: string;
  invoice_number: string;
  amount: number;
  status: string;
  issued_at: string;
}

export interface BillingStoreAdapter {
  getActorBillingState(actorId: string): Promise<{
    subscription: ServerSubscription | null;
    orders: ServerBillingOrder[];
    invoices: ServerBillingInvoice[];
  }>;
  createPendingOrder(order: ServerBillingOrder): Promise<ServerBillingOrder>;
  findOrderById(orderId: string): Promise<ServerBillingOrder | null>;
  confirmOrderPaidAndGrant(
    orderId: string,
    adminUserId: string,
    nowIso: string
  ): Promise<{
    order: ServerBillingOrder;
    invoice: ServerBillingInvoice;
    subscription: ServerSubscription;
    idempotent_replay?: boolean;
  }>;
  updateActorSubscription?(
    actorId: string,
    ownerUserId: string,
    mutate: (cur: ServerSubscription | null, orders: ServerBillingOrder[]) => ServerSubscription
  ): Promise<ServerSubscription>;
}

const CANONICAL_ADDON_PRICES: Record<string, number> = {
  EXTRA_STORE: 99_000,
  EXTRA_STAFF: 79_000,
  CUSTOM_DOMAIN: 149_000,
  ...Object.fromEntries(BILLING_ADDONS.map((a) => [a.code, a.price])),
};

const PENDING_EXPIRY_MS = BILLING_CONFIG.PENDING_ORDER_EXPIRY_DAYS * 86_400_000;

function applyPendingExpiry(orders: ServerBillingOrder[], nowMs: number = Date.now()): ServerBillingOrder[] {
  return orders.map((order) => {
    if (order.payment_status !== "PENDING") return order;
    const createdMs = Date.parse(order.created_at || "");
    if (Number.isFinite(createdMs) && nowMs - createdMs > PENDING_EXPIRY_MS) {
      return { ...order, payment_status: "EXPIRED" };
    }
    return order;
  });
}

const FORBIDDEN_CLIENT_BILLING_FIELDS = [
  "payment_status",
  "paid_at",
  "confirmed_by_admin_id",
  "subscription",
  "subscriptions",
  "addons",
  "billing_invoices",
  "invoice",
  "platform_role",
  "role",
];

/**
 * Blocks any client attempt via `/api/sync/*` or `/api/billing` to inject or
 * mutate protected billing entities when not PLATFORM_ADMIN.
 */
export function assertNoBillingPayloadTampering(
  payload: Record<string, unknown>,
  isPlatformAdmin: boolean
): void {
  if (isPlatformAdmin) return;
  for (const field of FORBIDDEN_CLIENT_BILLING_FIELDS) {
    if (Object.hasOwn(payload, field) && payload[field] !== undefined) {
      throw new BillingGuardError(
        "FORBIDDEN_BILLING_WRITE",
        `Tài khoản thường không được phép tự ghi trường bảo vệ '${field}'.`,
        403
      );
    }
  }
  const action = typeof payload.action === "string" ? payload.action.toUpperCase() : "";
  if (
    action === "CONFIRM_PAID" ||
    action === "GRANT_ADDON" ||
    action === "SET_SUBSCRIPTION" ||
    action === "ISSUE_INVOICE"
  ) {
    throw new BillingGuardError(
      "FORBIDDEN_BILLING_WRITE",
      "Chỉ PLATFORM_ADMIN mới được phép xác nhận PAID, cấp gói hoặc xuất hóa đơn.",
      403
    );
  }
}

export class MemoryBillingStore implements BillingStoreAdapter {
  public subscriptions = new Map<string, ServerSubscription>();
  public orders = new Map<string, ServerBillingOrder>();
  public invoices = new Map<string, ServerBillingInvoice>();

  async getActorBillingState(actorId: string) {
    const expiredOrders = applyPendingExpiry(
      [...this.orders.values()].filter((o) => o.actor_id === actorId)
    );
    for (const o of expiredOrders) {
      this.orders.set(o.id, o);
    }
    return {
      subscription: this.subscriptions.get(actorId) || null,
      orders: expiredOrders,
      invoices: [...this.invoices.values()].filter((i) => i.actor_id === actorId),
    };
  }

  async updateActorSubscription(
    actorId: string,
    _ownerUserId: string,
    mutate: (cur: ServerSubscription | null, orders: ServerBillingOrder[]) => ServerSubscription
  ): Promise<ServerSubscription> {
    const cur = this.subscriptions.get(actorId) || null;
    const orders = [...this.orders.values()].filter((o) => o.actor_id === actorId);
    const next = mutate(cur, orders);
    this.subscriptions.set(actorId, next);
    return next;
  }

  async createPendingOrder(order: ServerBillingOrder): Promise<ServerBillingOrder> {
    this.orders.set(order.id, order);
    return order;
  }

  async findOrderById(orderId: string): Promise<ServerBillingOrder | null> {
    return this.orders.get(orderId) || null;
  }

  async confirmOrderPaidAndGrant(
    orderId: string,
    adminUserId: string,
    nowIso: string
  ) {
    const existing = this.orders.get(orderId);
    if (!existing) {
      throw new BillingGuardError("BILLING_ORDER_NOT_FOUND", "Không tìm thấy đơn Billing.", 404);
    }
    const createdMs = Date.parse(existing.created_at || "");
    if (existing.payment_status === "PENDING" && Number.isFinite(createdMs) && Date.parse(nowIso) - createdMs > PENDING_EXPIRY_MS) {
      const expired = { ...existing, payment_status: "EXPIRED" as const, updated_at: nowIso };
      this.orders.set(orderId, expired);
      throw new BillingGuardError("BILLING_ORDER_EXPIRED", "Đơn thanh toán đã quá hạn 14 ngày.", 409);
    }
    if (existing.payment_status === "PAID") {
      const sub = this.subscriptions.get(existing.actor_id);
      const inv = [...this.invoices.values()].find((i) => i.billing_order_id === existing.id);
      if (!sub || !inv) {
        throw new BillingGuardError(
          "BILLING_INCOMPLETE_PAID_STATE",
          "Đơn đã PAID nhưng thiếu hóa đơn hoặc thuê bao tương ứng.",
          409
        );
      }
      return { order: existing, invoice: inv, subscription: sub, idempotent_replay: true };
    }
    if (existing.payment_status !== "PENDING") {
      throw new BillingGuardError(
        "BILLING_ORDER_NOT_CONFIRMABLE",
        `Đơn Billing ở trạng thái ${existing.payment_status}, không thể xác nhận thanh toán.`,
        409
      );
    }

    const updatedOrder: ServerBillingOrder = {
      ...existing,
      payment_status: "PAID",
      paid_at: nowIso,
      confirmed_by_admin_id: adminUserId,
      updated_at: nowIso,
    };
    this.orders.set(orderId, updatedOrder);

    const curSub = this.subscriptions.get(existing.actor_id) || {
      id: `sub_${crypto.randomUUID()}`,
      actor_id: existing.actor_id,
      owner_user_id: existing.owner_user_id,
      plan_code: "FREE",
      billing_cycle: "MONTHLY" as const,
      status: "ACTIVE",
      addons: [],
      cancel_at_period_end: false,
      scheduled_plan_code: null,
      updated_at: nowIso,
    };

    const orderCycle =
      existing.metadata?.billing_cycle === "YEARLY" ? ("YEARLY" as const) : curSub.billing_cycle;
    const isBasePlan = existing.order_type === "BASE_PLAN";
    const purchasedAddons: string[] = [];
    if (existing.order_type === "ADDON_PURCHASE" && existing.addon_code) {
      purchasedAddons.push(existing.addon_code);
    }
    const metaAddons = Array.isArray(existing.metadata?.addon_selections)
      ? (existing.metadata.addon_selections as Array<{ addon_code?: string; addonCode?: string }>)
      : [];
    for (const sel of metaAddons) {
      const code = String(sel?.addon_code || sel?.addonCode || "").trim().toUpperCase();
      if (code && !purchasedAddons.includes(code)) purchasedAddons.push(code);
    }

    const nextSub: ServerSubscription = {
      ...curSub,
      plan_code:
        isBasePlan && existing.plan_code
          ? existing.plan_code
          : curSub.plan_code,
      billing_cycle:
        isBasePlan ? orderCycle : curSub.billing_cycle,
      addons:
        purchasedAddons.length > 0
          ? [
              ...curSub.addons.filter((a) => !purchasedAddons.includes(a.code)),
              ...purchasedAddons.map((code) => ({
                code,
                active: true,
                effective_from: nowIso,
                auto_renew: true,
              })),
            ]
          : curSub.addons,
      cancel_at_period_end: isBasePlan ? false : curSub.cancel_at_period_end,
      scheduled_plan_code: isBasePlan ? null : curSub.scheduled_plan_code,
      status: "ACTIVE",
      updated_at: nowIso,
    };
    this.subscriptions.set(existing.actor_id, nextSub);

    const invoice: ServerBillingInvoice = {
      id: `inv_${crypto.randomUUID()}`,
      actor_id: existing.actor_id,
      billing_order_id: existing.id,
      invoice_number: `INV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
      amount: existing.amount,
      status: "ISSUED",
      issued_at: nowIso,
    };
    this.invoices.set(invoice.id, invoice);

    return { order: updatedOrder, invoice, subscription: nextSub, idempotent_replay: false };
  }
}

export class PostgresBillingStore implements BillingStoreAdapter {
  private pool: pg.Pool;

  constructor(pool: pg.Pool = getPgPool()) {
    this.pool = pool;
  }

  async getActorBillingState(actorId: string) {
    const [subRes, ordRes, invRes] = await Promise.all([
      this.pool.query(
        `SELECT id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at::text
         FROM subscriptions WHERE actor_id = $1 LIMIT 1`,
        [actorId]
      ),
      this.pool.query(
        `SELECT id, actor_id, owner_user_id, order_code, order_type, plan_code, addon_code, amount::int, payment_status, paid_at::text, confirmed_by_admin_id, metadata, created_at::text, updated_at::text
         FROM billing_orders WHERE actor_id = $1 ORDER BY created_at DESC`,
        [actorId]
      ),
      this.pool.query(
        `SELECT id, actor_id, billing_order_id, invoice_number, amount::int, status, issued_at::text
         FROM billing_invoices WHERE actor_id = $1 ORDER BY issued_at DESC`,
        [actorId]
      ),
    ]);
    return {
      subscription: (subRes.rows[0] as ServerSubscription | undefined) || null,
      orders: applyPendingExpiry(ordRes.rows as ServerBillingOrder[]),
      invoices: invRes.rows as ServerBillingInvoice[],
    };
  }

  async updateActorSubscription(
    actorId: string,
    ownerUserId: string,
    mutate: (cur: ServerSubscription | null, orders: ServerBillingOrder[]) => ServerSubscription
  ): Promise<ServerSubscription> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const [subRes, ordRes] = await Promise.all([
        client.query<Record<string, unknown>>(
          `SELECT id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at::text
           FROM subscriptions WHERE actor_id = $1 FOR UPDATE`,
          [actorId]
        ),
        client.query<Record<string, unknown>>(
          `SELECT id, actor_id, owner_user_id, order_code, order_type, plan_code, addon_code, amount::int, payment_status, paid_at::text, confirmed_by_admin_id, metadata, created_at::text, updated_at::text
           FROM billing_orders WHERE actor_id = $1 ORDER BY created_at DESC`,
          [actorId]
        ),
      ]);
      const cur = (subRes.rows[0] as unknown as ServerSubscription | undefined) || null;
      const next = mutate(cur, ordRes.rows as unknown as ServerBillingOrder[]);
      await client.query(
        `INSERT INTO subscriptions (id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (actor_id) DO UPDATE
         SET plan_code = EXCLUDED.plan_code,
             billing_cycle = EXCLUDED.billing_cycle,
             status = EXCLUDED.status,
             addons = EXCLUDED.addons,
             cancel_at_period_end = EXCLUDED.cancel_at_period_end,
             scheduled_plan_code = EXCLUDED.scheduled_plan_code,
             updated_at = EXCLUDED.updated_at`,
        [
          next.id,
          next.actor_id,
          next.owner_user_id || ownerUserId,
          next.plan_code,
          next.billing_cycle,
          next.status,
          JSON.stringify(next.addons || []),
          next.cancel_at_period_end,
          next.scheduled_plan_code,
          next.updated_at,
        ]
      );
      await client.query("COMMIT");
      return next;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async createPendingOrder(order: ServerBillingOrder): Promise<ServerBillingOrder> {
    await this.pool.query(
      `INSERT INTO billing_orders (id, actor_id, owner_user_id, order_code, order_type, plan_code, addon_code, amount, payment_status, metadata, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',$9::jsonb,$10,$11)`,
      [
        order.id,
        order.actor_id,
        order.owner_user_id,
        order.order_code,
        order.order_type,
        order.plan_code,
        order.addon_code,
        order.amount,
        JSON.stringify(order.metadata || {}),
        order.created_at,
        order.updated_at,
      ]
    );
    return order;
  }

  async findOrderById(orderId: string): Promise<ServerBillingOrder | null> {
    const res = await this.pool.query(
      `SELECT id, actor_id, owner_user_id, order_code, order_type, plan_code, addon_code, amount::int, payment_status, paid_at::text, confirmed_by_admin_id, metadata, created_at::text, updated_at::text
       FROM billing_orders WHERE id = $1 LIMIT 1`,
      [orderId]
    );
    return (res.rows[0] as ServerBillingOrder | undefined) || null;
  }

  async confirmOrderPaidAndGrant(
    orderId: string,
    adminUserId: string,
    nowIso: string
  ) {
    const client = await this.pool.connect();
    try {
      return await confirmOrderPaidAndGrantWithClient(client, orderId, adminUserId, nowIso);
    } finally {
      client.release();
    }
  }
}

/**
 * Idempotent & concurrency-safe PostgreSQL confirmation transaction:
 * - Locks billing_orders row with FOR UPDATE.
 * - If already PAID: returns existing order/invoice/subscription without re-issuing or overwriting timestamps/addons/flags.
 * - If CANCELLED/FAILED/REFUNDED or incomplete PAID state: fails closed with 409.
 * - If PENDING: locks actor subscription row with FOR UPDATE, preserves unrelated addons & flags, and issues 1 unique invoice.
 */
export async function confirmOrderPaidAndGrantWithClient(
  client: BillingSqlClient,
  orderId: string,
  adminUserId: string,
  nowIso: string
): Promise<{
  order: ServerBillingOrder;
  invoice: ServerBillingInvoice;
  subscription: ServerSubscription;
  idempotent_replay: boolean;
}> {
  try {
    await client.query("BEGIN");
    const ordRes = await client.query<Record<string, unknown>>(
      `SELECT id, actor_id, owner_user_id, order_code, order_type, plan_code, addon_code, amount::int, payment_status, paid_at::text, confirmed_by_admin_id, metadata, created_at::text, updated_at::text
       FROM billing_orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    if (ordRes.rows.length === 0) {
      throw new BillingGuardError("BILLING_ORDER_NOT_FOUND", "Không tìm thấy đơn Billing.", 404);
    }
    const existing = ordRes.rows[0] as unknown as ServerBillingOrder;

    if (existing.payment_status === "PAID") {
      const [invRes, subRes] = await Promise.all([
        client.query<Record<string, unknown>>(
          `SELECT id, actor_id, billing_order_id, invoice_number, amount::int, status, issued_at::text
           FROM billing_invoices WHERE billing_order_id = $1 LIMIT 1`,
          [existing.id]
        ),
        client.query<Record<string, unknown>>(
          `SELECT id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at::text
           FROM subscriptions WHERE actor_id = $1 LIMIT 1`,
          [existing.actor_id]
        ),
      ]);

      if (invRes.rows.length === 0 || subRes.rows.length === 0) {
        throw new BillingGuardError(
          "BILLING_INCOMPLETE_PAID_STATE",
          "Đơn đã ở trạng thái PAID nhưng thiếu hóa đơn hoặc thuê bao tương ứng.",
          409
        );
      }

      await client.query("COMMIT");
      return {
        order: existing,
        invoice: invRes.rows[0] as unknown as ServerBillingInvoice,
        subscription: subRes.rows[0] as unknown as ServerSubscription,
        idempotent_replay: true,
      };
    }

    if (existing.payment_status !== "PENDING") {
      throw new BillingGuardError(
        "BILLING_ORDER_NOT_CONFIRMABLE",
        `Đơn Billing ở trạng thái ${existing.payment_status}, không thể xác nhận thanh toán.`,
        409
      );
    }
    const createdMs = Date.parse(existing.created_at || "");
    if (Number.isFinite(createdMs) && Date.parse(nowIso) - createdMs > PENDING_EXPIRY_MS) {
      throw new BillingGuardError("BILLING_ORDER_EXPIRED", "Đơn thanh toán đã quá hạn 14 ngày.", 409);
    }

    const existingInvRes = await client.query<Record<string, unknown>>(
      `SELECT id FROM billing_invoices WHERE billing_order_id = $1 LIMIT 1`,
      [existing.id]
    );
    if (existingInvRes.rows.length > 0) {
      throw new BillingGuardError(
        "BILLING_INVOICE_ALREADY_EXISTS",
        "Đơn Billing đã có hóa đơn tồn tại trước khi xác nhận.",
        409
      );
    }

    await client.query(
      `UPDATE billing_orders
       SET payment_status = 'PAID', paid_at = $2, confirmed_by_admin_id = $3, updated_at = $2
       WHERE id = $1`,
      [orderId, nowIso, adminUserId]
    );

    const subRes = await client.query<Record<string, unknown>>(
      `SELECT id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at::text
       FROM subscriptions WHERE actor_id = $1 FOR UPDATE`,
      [existing.actor_id]
    );

    const curSub = (subRes.rows[0] as unknown as ServerSubscription | undefined) || null;
    const orderMeta = (existing.metadata || {}) as Record<string, unknown>;
    const orderDbCycle = orderMeta.billing_cycle === "YEARLY" ? "YEARLY" : "MONTHLY";

    const nextPlan =
      existing.order_type === "BASE_PLAN" && existing.plan_code
        ? existing.plan_code
        : curSub?.plan_code || "FREE";

    const nextCycle: "MONTHLY" | "YEARLY" =
      existing.order_type === "BASE_PLAN"
        ? orderDbCycle
        : curSub?.billing_cycle || "MONTHLY";

    const curAddons = Array.isArray(curSub?.addons)
      ? (curSub!.addons as ServerSubscriptionAddon[])
      : [];
    const purchasedAddons: string[] = [];
    if (existing.order_type === "ADDON_PURCHASE" && existing.addon_code) {
      purchasedAddons.push(existing.addon_code);
    }
    const metaAddons = Array.isArray(orderMeta.addon_selections)
      ? (orderMeta.addon_selections as Array<{ addon_code?: string; addonCode?: string }>)
      : [];
    for (const sel of metaAddons) {
      const code = String(sel?.addon_code || sel?.addonCode || "").trim().toUpperCase();
      if (code && !purchasedAddons.includes(code)) purchasedAddons.push(code);
    }
    const nextAddons: ServerSubscriptionAddon[] =
      purchasedAddons.length > 0
        ? [
            ...curAddons.filter((a) => !purchasedAddons.includes(a.code)),
            ...purchasedAddons.map((code) => ({
              code,
              active: true,
              effective_from: nowIso,
              auto_renew: true,
            })),
          ]
        : curAddons;

    const subId = curSub?.id || `sub_${crypto.randomUUID()}`;
    const isBasePlanUpgrade = existing.order_type === "BASE_PLAN";
    const cancelAtPeriodEnd = isBasePlanUpgrade ? false : (curSub?.cancel_at_period_end ?? false);
    const scheduledPlanCode = isBasePlanUpgrade ? null : (curSub?.scheduled_plan_code ?? null);

    await client.query(
      `INSERT INTO subscriptions (id, actor_id, owner_user_id, plan_code, billing_cycle, status, addons, cancel_at_period_end, scheduled_plan_code, updated_at)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6::jsonb,$7,$8,$9)
       ON CONFLICT (actor_id) DO UPDATE
       SET plan_code = EXCLUDED.plan_code,
           billing_cycle = EXCLUDED.billing_cycle,
           status = 'ACTIVE',
           addons = EXCLUDED.addons,
           cancel_at_period_end = EXCLUDED.cancel_at_period_end,
           scheduled_plan_code = EXCLUDED.scheduled_plan_code,
           updated_at = EXCLUDED.updated_at`,
      [
        subId,
        existing.actor_id,
        existing.owner_user_id,
        nextPlan,
        nextCycle,
        JSON.stringify(nextAddons),
        cancelAtPeriodEnd,
        scheduledPlanCode,
        nowIso,
      ]
    );

    const invoiceId = `inv_${crypto.randomUUID()}`;
    const invoiceNum = `INV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    await client.query(
      `INSERT INTO billing_invoices (id, actor_id, billing_order_id, invoice_number, amount, status, issued_at)
       VALUES ($1,$2,$3,$4,$5,'ISSUED',$6)`,
      [invoiceId, existing.actor_id, existing.id, invoiceNum, existing.amount, nowIso]
    );

    await client.query("COMMIT");
    return {
      order: {
        ...existing,
        payment_status: "PAID" as const,
        paid_at: nowIso,
        confirmed_by_admin_id: adminUserId,
        updated_at: nowIso,
      },
      invoice: {
        id: invoiceId,
        actor_id: existing.actor_id,
        billing_order_id: existing.id,
        invoice_number: invoiceNum,
        amount: existing.amount,
        status: "ISSUED",
        issued_at: nowIso,
      },
      subscription: {
        id: subId,
        actor_id: existing.actor_id,
        owner_user_id: existing.owner_user_id,
        plan_code: nextPlan,
        billing_cycle: nextCycle,
        status: "ACTIVE",
        addons: nextAddons,
        cancel_at_period_end: cancelAtPeriodEnd,
        scheduled_plan_code: scheduledPlanCode,
        updated_at: nowIso,
      },
      idempotent_replay: false,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

let billingStoreSingleton: BillingStoreAdapter | null = null;

export function getBillingStore(): BillingStoreAdapter {
  if (billingStoreSingleton) return billingStoreSingleton;
  if (isPostgresDriverEnabled() && process.env.DATABASE_URL) {
    billingStoreSingleton = new PostgresBillingStore();
    return billingStoreSingleton;
  }
  billingStoreSingleton = new MemoryBillingStore();
  return billingStoreSingleton;
}

export async function handleBillingMutation(
  user: PublicUserView,
  targetActorId: string,
  payload: Record<string, unknown>,
  store: BillingStoreAdapter = getBillingStore()
) {
  const isAdmin = user.platform_role === "PLATFORM_ADMIN";
  assertNoBillingPayloadTampering(payload, isAdmin);

  const action = typeof payload.action === "string" ? payload.action.toUpperCase() : "CREATE_ORDER_REQUEST";

  if (action === "CONFIRM_PAID") {
    if (!isAdmin) {
      throw new BillingGuardError("FORBIDDEN_BILLING_WRITE", "Chỉ PLATFORM_ADMIN mới được xác nhận PAID.", 403);
    }
    const orderId = String(payload.billing_order_id || "").trim();
    if (!orderId) {
      throw new BillingGuardError("INVALID_BILLING_REQUEST", "Thiếu billing_order_id.", 400);
    }
    return await store.confirmOrderPaidAndGrant(orderId, user.id, new Date().toISOString());
  }

  if (action === "CANCEL_RENEWAL" || action === "REACTIVATE_RENEWAL") {
    if (!store.updateActorSubscription) {
      throw new BillingGuardError("BILLING_ACTION_UNSUPPORTED", "Kho lưu trữ không hỗ trợ cập nhật gia hạn.", 500);
    }
    const nowIso = new Date().toISOString();
    const updatedSub = await store.updateActorSubscription(targetActorId, user.id, (curSub, orders) => {
      if (!curSub || curSub.plan_code === "FREE") {
        throw new BillingGuardError("NO_PAID_SUBSCRIPTION", "Thuê bao hiện tại là gói FREE, không có gói trả phí để thay đổi gia hạn.", 409);
      }
      if (action === "CANCEL_RENEWAL") {
        const hasPaidOrder = orders.some((o) => o.payment_status === "PAID" && o.order_type === "BASE_PLAN");
        if (!hasPaidOrder && curSub.status !== "ACTIVE") {
          throw new BillingGuardError("NO_PAID_SUBSCRIPTION", "Thuê bao chưa có giao dịch thanh toán (PAID) hợp lệ để hủy tự động gia hạn.", 409);
        }
        return { ...curSub, cancel_at_period_end: true, updated_at: nowIso };
      }
      return { ...curSub, cancel_at_period_end: false, scheduled_plan_code: null, updated_at: nowIso };
    });
    return { subscription: updatedSub };
  }

  if (action === "SWITCH_PLAN") {
    const targetPlan = String(payload.plan_code || "").trim().toUpperCase() as BillingPlanCode;
    if (targetPlan === "ENTERPRISE") {
      throw new BillingGuardError("ENTERPRISE_CONTACT_REQUIRED", "Gói Enterprise vui lòng liên hệ tư vấn.", 400);
    }
    if (!(targetPlan in BILLING_PLANS)) {
      throw new BillingGuardError("INVALID_PLAN_CODE", "Gói dịch vụ không hợp lệ.", 400);
    }
    const state = await store.getActorBillingState(targetActorId);
    const currentPlan = ((state.subscription?.plan_code || "FREE").toUpperCase()) as BillingPlanCode;
    const isDowngrade = (BILLING_PLAN_RANK[targetPlan] ?? 0) < (BILLING_PLAN_RANK[currentPlan] ?? 0);

    if (isDowngrade) {
      if (!store.updateActorSubscription || !state.subscription) {
        throw new BillingGuardError("NO_ACTIVE_SUBSCRIPTION", "Không tìm thấy thuê bao đang hoạt động để hạ gói.", 409);
      }
      const nowIso = new Date().toISOString();
      const updatedSub = await store.updateActorSubscription(targetActorId, user.id, (curSub) => {
        if (!curSub) {
          throw new BillingGuardError("NO_ACTIVE_SUBSCRIPTION", "Không tìm thấy thuê bao.", 409);
        }
        return {
          ...curSub,
          scheduled_plan_code: targetPlan,
          cancel_at_period_end: targetPlan === "FREE" ? true : curSub.cancel_at_period_end,
          updated_at: nowIso,
        };
      });
      return { subscription: updatedSub, scheduled_downgrade: true };
    }
    // Otherwise fall through to create authoritative PENDING BASE_PLAN upgrade order
  }

  if (action === "CANCEL_ADDON_RENEWAL") {
    const addonCode = String(payload.addon_code || "").trim().toUpperCase();
    const addonCatalog = BILLING_ADDONS.find((a) => a.code === addonCode);
    if (!addonCatalog) {
      throw new BillingGuardError("INVALID_ADDON_CODE", "Add-on không hợp lệ.", 400);
    }
    if (addonCatalog.billing_cycle !== "RECURRING_MONTHLY") {
      throw new BillingGuardError("ADDON_NOT_RECURRING", "Gói Add-on dùng một lần không cần hủy gia hạn.", 400);
    }
    if (!store.updateActorSubscription) {
      throw new BillingGuardError("BILLING_ACTION_UNSUPPORTED", "Kho lưu trữ không hỗ trợ cập nhật Add-on.", 500);
    }
    const nowIso = new Date().toISOString();
    const updatedSub = await store.updateActorSubscription(targetActorId, user.id, (curSub) => {
      if (!curSub) {
        throw new BillingGuardError("NO_ACTIVE_SUBSCRIPTION", "Không tìm thấy thuê bao.", 409);
      }
      return {
        ...curSub,
        addons: (curSub.addons || []).map((a) =>
          a.code === addonCode ? { ...a, auto_renew: false } : a
        ),
        updated_at: nowIso,
      };
    });
    return { subscription: updatedSub };
  }

  // Regular user or admin creating a valid PENDING billing request
  const orderType = payload.order_type === "ADDON_PURCHASE" ? "ADDON_PURCHASE" : "BASE_PLAN";
  const rawPeriod = typeof payload.billing_period === "string" ? payload.billing_period.trim().toUpperCase() : "";
  const hasExplicitPeriod = rawPeriod === "MONTHLY" || rawPeriod === "ANNUAL" || rawPeriod === "YEARLY";
  const catalogPeriod = rawPeriod === "ANNUAL" || rawPeriod === "YEARLY" ? "ANNUAL" : "MONTHLY";
  const dbCycle = catalogPeriod === "ANNUAL" ? "YEARLY" : "MONTHLY";

  let subtotal = 0;
  let planCode: string | null = null;
  let addonCode: string | null = null;
  const lineItems: Array<{
    id: string;
    item_type: "PLAN" | "ADDON";
    reference_id: string;
    description: string;
    quantity: number;
    unit_price: number;
    amount: number;
  }> = [];

  const rawAddonSelections = Array.isArray(payload.addon_selections)
    ? (payload.addon_selections as Array<{ addonCode?: unknown; addon_code?: unknown; quantity?: unknown }>)
    : [];
  const normalizedAddons: Array<{ addon_code: string; quantity: number }> = [];
  for (const row of rawAddonSelections) {
    if (!row || typeof row !== "object") continue;
    const code = String(row.addonCode ?? row.addon_code ?? "").trim().toUpperCase();
    const qty = Number(row.quantity ?? 1);
    if (!code || !Number.isSafeInteger(qty) || qty <= 0) continue;
    normalizedAddons.push({ addon_code: code, quantity: qty });
  }
  if (normalizedAddons.length === 0 && typeof payload.addon_code === "string" && payload.addon_code.trim()) {
    const qty = typeof payload.quantity === "number" && Number.isSafeInteger(payload.quantity) && payload.quantity > 0 ? payload.quantity : 1;
    normalizedAddons.push({ addon_code: payload.addon_code.trim().toUpperCase(), quantity: qty });
  }

  let effectivePlanForAddonCheck: BillingPlanCode | null = null;

  if (orderType === "BASE_PLAN") {
    planCode = String(payload.plan_code || "").trim().toUpperCase();
    if (planCode === "ENTERPRISE") {
      throw new BillingGuardError("ENTERPRISE_CONTACT_REQUIRED", "Gói Enterprise vui lòng liên hệ tư vấn.", 400);
    }
    if (planCode === "FREE") {
      throw new BillingGuardError("INVALID_PLAN_CODE", "Gói FREE không cần tạo đơn thanh toán.", 400);
    }
    const catalogPlan = BILLING_PLANS[planCode as BillingPlanCode];
    if (!catalogPlan) {
      throw new BillingGuardError("INVALID_PLAN_CODE", "Gói dịch vụ không hợp lệ.", 400);
    }
    if (!hasExplicitPeriod) {
      throw new BillingGuardError(
        "BILLING_PERIOD_REQUIRED",
        "Thiếu hoặc sai chu kỳ thanh toán (billing_period phải là MONTHLY hoặc ANNUAL).",
        400
      );
    }
    const planAmount = catalogPlan.prices[catalogPeriod].amount;
    lineItems.push({
      id: `item-plan-${crypto.randomUUID().slice(0, 8)}`,
      item_type: "PLAN",
      reference_id: catalogPlan.id,
      description: `Gói ${catalogPlan.name} (${catalogPeriod === "ANNUAL" ? "12 Tháng - Tiết kiệm 2 tháng" : "Hàng Tháng"})`,
      quantity: 1,
      unit_price: planAmount,
      amount: planAmount,
    });
    subtotal += planAmount;
    effectivePlanForAddonCheck = planCode as BillingPlanCode;
  } else {
    if (rawPeriod && !hasExplicitPeriod) {
      throw new BillingGuardError(
        "BILLING_PERIOD_REQUIRED",
        "Chu kỳ thanh toán không hợp lệ (billing_period phải là MONTHLY hoặc ANNUAL).",
        400
      );
    }
    if (normalizedAddons.length === 0) {
      throw new BillingGuardError("INVALID_ADDON_CODE", "Add-on không hợp lệ.", 400);
    }
    addonCode = normalizedAddons[0].addon_code;
  }

  if (normalizedAddons.length > 0) {
    if (!effectivePlanForAddonCheck) {
      const actorState = await store.getActorBillingState(targetActorId);
      effectivePlanForAddonCheck = ((actorState.subscription?.plan_code || "FREE").toUpperCase()) as BillingPlanCode;
    }
    for (const sel of normalizedAddons) {
      if (!(sel.addon_code in CANONICAL_ADDON_PRICES)) {
        throw new BillingGuardError("INVALID_ADDON_CODE", "Add-on không hợp lệ.", 400);
      }
      const catalogAddon = BILLING_ADDONS.find((a) => a.code === sel.addon_code);
      if (catalogAddon?.min_plan_required && !isPlanAtLeast(effectivePlanForAddonCheck, catalogAddon.min_plan_required)) {
        throw new BillingGuardError(
          "ADDON_PLAN_REQUIREMENT_NOT_MET",
          `Add-on ${catalogAddon.name} yêu cầu gói tối thiểu ${catalogAddon.min_plan_required}.`,
          400
        );
      }
      const unitPrice = CANONICAL_ADDON_PRICES[sel.addon_code];
      const lineAmount = unitPrice * sel.quantity;
      subtotal += lineAmount;
      lineItems.push({
        id: `item-addon-${sel.addon_code}-${crypto.randomUUID().slice(0, 8)}`,
        item_type: "ADDON",
        reference_id: catalogAddon?.id || sel.addon_code,
        description: catalogAddon ? `${catalogAddon.name} (x${sel.quantity})` : `${sel.addon_code} (x${sel.quantity})`,
        quantity: sel.quantity,
        unit_price: unitPrice,
        amount: lineAmount,
      });
    }
  }

  const rawPromo = typeof payload.promo_code === "string" ? payload.promo_code.trim().toUpperCase() : "";
  let discountAmount = 0;
  if (rawPromo === "WELCOME2026" || rawPromo === "TESTVIP") {
    discountAmount = Math.round(subtotal * 0.1);
  } else if (rawPromo === "FREEPRO") {
    discountAmount = subtotal;
  }
  const amount = Math.max(0, subtotal - discountAmount);

  const nowIso = new Date().toISOString();
  const orderCode = `BIL-${Date.now().toString(36).toUpperCase()}`;
  const bank = BILLING_CONFIG.DEFAULT_PAYMENT_BANK;
  const paymentRef = `COMMERCE ${orderCode}`;
  const qrCodeUrl = `https://img.vietqr.io/image/${bank.BANK_BIN}-${bank.ACCOUNT_NUMBER}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(paymentRef)}&accountName=${encodeURIComponent(bank.ACCOUNT_NAME)}`;

  const order: ServerBillingOrder = {
    id: `bo_${crypto.randomUUID()}`,
    actor_id: targetActorId,
    owner_user_id: user.id,
    order_code: orderCode,
    order_type: orderType,
    plan_code: planCode,
    addon_code: addonCode,
    amount, // Always computed server-side from canonical catalog prices; ignore any client amount
    payment_status: "PENDING", // Always PENDING
    paid_at: null,
    confirmed_by_admin_id: null,
    metadata: {
      billing_cycle: dbCycle,
      subtotal,
      discount_amount: discountAmount,
      ...(rawPromo ? { promo_code: rawPromo } : {}),
      ...(normalizedAddons.length > 0 ? { addon_selections: normalizedAddons } : {}),
      items: lineItems,
      payment_reference: paymentRef,
      qr_code_url: qrCodeUrl,
    },
    created_at: nowIso,
    updated_at: nowIso,
  };

  return { order: await store.createPendingOrder(order) };
}
