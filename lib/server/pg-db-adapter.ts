import crypto from "node:crypto";
import type pg from "pg";
import { getPgPool, isPostgresDriverEnabled } from "./pg-pool.ts";
import type { ServerDatabase } from "./db.ts";

export class PostgresDriverError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, message: string, status = 503) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export class PgConcurrencyError extends PostgresDriverError {
  constructor(code: string, message: string, status = 409) {
    super(code, message, status);
  }
}

function assertNonNegativeSafeInt(value: unknown, fieldName: string, allowMissing = true): number {
  if (value === undefined || value === null) {
    if (allowMissing) return 0;
    throw new PgConcurrencyError(
      "INVALID_STOCK_INVARIANT",
      `Thiếu trường tồn kho bắt buộc: ${fieldName}.`,
      409
    );
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new PgConcurrencyError(
      "INVALID_STOCK_INVARIANT",
      `Giá trị tồn kho không hợp lệ ở ${fieldName}: phải là số nguyên >= 0.`,
      409
    );
  }
  return value;
}

export function validateProductStockInvariant(rawProduct: Record<string, unknown>): {
  onHand: number;
  reserved: number;
  available: number;
} {
  const productId = String(rawProduct.id || "unknown");
  const tracked = rawProduct.inventory_tracking !== false;
  const hasExplicitCounters =
    rawProduct.on_hand_quantity !== undefined ||
    rawProduct.reserved_quantity !== undefined ||
    rawProduct.available_quantity !== undefined;

  const onHand = assertNonNegativeSafeInt(rawProduct.on_hand_quantity, `product(${productId}).on_hand_quantity`, true);
  const reserved = assertNonNegativeSafeInt(rawProduct.reserved_quantity, `product(${productId}).reserved_quantity`, true);

  if (reserved > onHand) {
    throw new PgConcurrencyError(
      "INVALID_STOCK_INVARIANT",
      `Sản phẩm ${productId} có reserved (${reserved}) > on_hand (${onHand}).`,
      409
    );
  }

  const expectedAvailable = onHand - reserved;
  if (rawProduct.available_quantity !== undefined && rawProduct.available_quantity !== null) {
    const providedAvailable = assertNonNegativeSafeInt(
      rawProduct.available_quantity,
      `product(${productId}).available_quantity`,
      false
    );
    if (providedAvailable !== expectedAvailable) {
      throw new PgConcurrencyError(
        "INVALID_STOCK_INVARIANT",
        `Sản phẩm ${productId} có available (${providedAvailable}) != on_hand - reserved (${expectedAvailable}).`,
        409
      );
    }
  }

  if (Array.isArray(rawProduct.variants) && rawProduct.variants.length > 0) {
    let variantOnHandSum = 0;
    let variantReservedSum = 0;
    for (const rawVariant of rawProduct.variants) {
      if (!rawVariant || typeof rawVariant !== "object") {
        throw new PgConcurrencyError(
          "INVALID_STOCK_INVARIANT",
          `Biến thể của sản phẩm ${productId} không hợp lệ.`,
          409
        );
      }
      const v = rawVariant as Record<string, unknown>;
      const variantId = String(v.id || "unknown");
      const vOnHand = assertNonNegativeSafeInt(
        v.on_hand_quantity,
        `product(${productId}).variant(${variantId}).on_hand_quantity`,
        true
      );
      const vReserved = assertNonNegativeSafeInt(
        v.reserved_quantity,
        `product(${productId}).variant(${variantId}).reserved_quantity`,
        true
      );
      if (vReserved > vOnHand) {
        throw new PgConcurrencyError(
          "INVALID_STOCK_INVARIANT",
          `Biến thể ${variantId} của ${productId} có reserved (${vReserved}) > on_hand (${vOnHand}).`,
          409
        );
      }
      if (v.available_quantity !== undefined && v.available_quantity !== null) {
        const vAvail = assertNonNegativeSafeInt(
          v.available_quantity,
          `product(${productId}).variant(${variantId}).available_quantity`,
          false
        );
        if (vAvail !== vOnHand - vReserved) {
          throw new PgConcurrencyError(
            "INVALID_STOCK_INVARIANT",
            `Biến thể ${variantId} của ${productId} có available (${vAvail}) != on_hand - reserved (${vOnHand - vReserved}).`,
            409
          );
        }
      }
      variantOnHandSum += vOnHand;
      variantReservedSum += vReserved;
    }

    if (tracked && hasExplicitCounters && (onHand !== variantOnHandSum || reserved !== variantReservedSum)) {
      throw new PgConcurrencyError(
        "INVALID_STOCK_INVARIANT",
        `Tổng tồn kho sản phẩm ${productId} (${onHand}/${reserved}) không khớp tổng biến thể (${variantOnHandSum}/${variantReservedSum}).`,
        409
      );
    }
  }

  return { onHand, reserved, available: expectedAvailable };
}

export function validateMovementStockInvariant(rawMovement: Record<string, unknown>): {
  quantity: number;
  availableAfter: number;
} {
  const mvId = String(rawMovement.id || "unknown");
  const quantity = rawMovement.quantity;
  if (quantity !== undefined && quantity !== null) {
    if (typeof quantity !== "number" || !Number.isFinite(quantity)) {
      throw new PgConcurrencyError(
        "INVALID_STOCK_INVARIANT",
        `Bút toán kho ${mvId} có quantity không hợp lệ.`,
        409
      );
    }
  }
  const availableAfter = assertNonNegativeSafeInt(
    rawMovement.available_after,
    `movement(${mvId}).available_after`,
    true
  );
  if (rawMovement.on_hand_after !== undefined && rawMovement.on_hand_after !== null) {
    const onHandAfter = assertNonNegativeSafeInt(
      rawMovement.on_hand_after,
      `movement(${mvId}).on_hand_after`,
      false
    );
    if (rawMovement.reserved_after !== undefined && rawMovement.reserved_after !== null) {
      const reservedAfter = assertNonNegativeSafeInt(
        rawMovement.reserved_after,
        `movement(${mvId}).reserved_after`,
        false
      );
      if (reservedAfter > onHandAfter || availableAfter !== onHandAfter - reservedAfter) {
        throw new PgConcurrencyError(
          "INVALID_STOCK_INVARIANT",
          `Bút toán kho ${mvId} vi phạm bất biến sau giao dịch (${onHandAfter}/${reservedAfter}/${availableAfter}).`,
          409
        );
      }
    }
  } else if (rawMovement.reserved_after !== undefined && rawMovement.reserved_after !== null) {
    assertNonNegativeSafeInt(rawMovement.reserved_after, `movement(${mvId}).reserved_after`, false);
  }

  return {
    quantity: Number(quantity ?? 0),
    availableAfter,
  };
}

export interface SqlTxClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface ReserveOrderLineInput {
  product_id: string;
  variant_id?: string;
  quantity: number;
  unit_price: number;
}

export interface CreateOrderPgInput {
  actor_scope: string;
  idempotency_key: string;
  store_id: string;
  organization_id: string;
  offer_id?: string | null;
  customer_name: string;
  customer_phone: string;
  shipping_address?: string | null;
  lines: ReserveOrderLineInput[];
  shipping_fee?: number;
}

export interface CreateOrderPgResult {
  order_id: string;
  order_number: string;
  total_amount: number;
  idempotent_replay: boolean;
}

function stableHash(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * Fail-closed guard: when HINEX_STORAGE_DRIVER=postgres, refuses any missing
 * DATABASE_URL or fallback to local JSON.
 */
export function assertPostgresConfigured(): pg.Pool {
  if (!isPostgresDriverEnabled()) {
    throw new PostgresDriverError(
      "POSTGRES_DRIVER_DISABLED",
      "HINEX_STORAGE_DRIVER is not set to postgres.",
      500
    );
  }
  try {
    return getPgPool();
  } catch (err) {
    const code = err instanceof Error ? err.message : "POSTGRES_NOT_CONFIGURED";
    throw new PostgresDriverError(
      code,
      "PostgreSQL driver enabled (HINEX_STORAGE_DRIVER=postgres) but DATABASE_URL is missing or invalid. Refusing JSON fallback.",
      503
    );
  }
}

/**
 * Executes order creation + inventory reservation inside a SQL transaction
 * using pessimistic row locking (`SELECT ... FOR UPDATE`) and Condition 3A
 * stock invariants (`stock_reserved <= stock_on_hand`,
 * `stock_available = stock_on_hand - stock_reserved`).
 */
export async function reserveAndCreateOrderWithClient(
  client: SqlTxClient,
  input: CreateOrderPgInput
): Promise<CreateOrderPgResult> {
  if (!input.idempotency_key || !input.actor_scope) {
    throw new PgConcurrencyError("INVALID_IDEMPOTENCY_KEY", "Thiếu khóa idempotency.", 400);
  }
  if (!input.lines.length) {
    throw new PgConcurrencyError("EMPTY_ORDER_LINES", "Đơn hàng phải có ít nhất 1 sản phẩm.", 400);
  }

  const requestHash = stableHash({
    store_id: input.store_id,
    customer_phone: input.customer_phone,
    lines: input.lines,
    shipping_fee: input.shipping_fee || 0,
  });

  await client.query("BEGIN");
  try {
    const idemRes = await client.query<{
      request_hash: string;
      response_payload: CreateOrderPgResult;
    }>(
      `SELECT request_hash, response_payload
       FROM idempotency_records
       WHERE actor_scope = $1 AND idempotency_key = $2
       FOR UPDATE`,
      [input.actor_scope, input.idempotency_key]
    );

    if (idemRes.rows.length > 0) {
      const existing = idemRes.rows[0];
      if (existing.request_hash !== requestHash) {
        throw new PgConcurrencyError(
          "ERR_IDEMPOTENCY_PAYLOAD_MISMATCH",
          "Khóa idempotency đã được dùng với dữ liệu khác.",
          409
        );
      }
      await client.query("COMMIT");
      return { ...existing.response_payload, idempotent_replay: true };
    }

    const sortedLines = [...input.lines].sort((a, b) =>
      `${a.product_id}:${a.variant_id || ""}`.localeCompare(`${b.product_id}:${b.variant_id || ""}`)
    );

    let subtotal = 0;
    for (const line of sortedLines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
        throw new PgConcurrencyError("INVALID_QUANTITY", "Số lượng đặt phải là số nguyên dương.", 400);
      }
      subtotal += line.quantity * line.unit_price;

      const stockRes = await client.query<{
        id: string;
        inventory_tracking: boolean;
        stock_on_hand: number;
        stock_reserved: number;
        stock_available: number;
      }>(
        `SELECT id, inventory_tracking, stock_on_hand, stock_reserved, stock_available
         FROM products
         WHERE id = $1 AND store_id = $2
         FOR UPDATE`,
        [line.product_id, input.store_id]
      );

      if (stockRes.rows.length === 0) {
        throw new PgConcurrencyError("PRODUCT_NOT_FOUND", `Không tìm thấy sản phẩm ${line.product_id}.`, 404);
      }

      const prod = stockRes.rows[0];
      const onHand = Number(prod.stock_on_hand);
      const reserved = Number(prod.stock_reserved);
      const available = Number(prod.stock_available);
      if (
        !Number.isSafeInteger(onHand) ||
        !Number.isSafeInteger(reserved) ||
        !Number.isSafeInteger(available) ||
        onHand < 0 ||
        reserved < 0 ||
        reserved > onHand ||
        available !== onHand - reserved
      ) {
        throw new PgConcurrencyError(
          "INVALID_STOCK_INVARIANT",
          `Dữ liệu tồn kho DB không hợp lệ cho sản phẩm ${line.product_id}.`,
          409
        );
      }

      if (prod.inventory_tracking === false) {
        continue;
      }

      if (available < line.quantity || reserved + line.quantity > onHand) {
        throw new PgConcurrencyError(
          "OUT_OF_STOCK",
          `Sản phẩm ${line.product_id} không đủ tồn kho khả dụng (còn ${available}, cần ${line.quantity}).`,
          409
        );
      }

      const nextReserved = reserved + line.quantity;
      const nextAvailable = onHand - nextReserved;

      await client.query(
        `UPDATE products
         SET stock_reserved = $2,
             stock_available = $3,
             updated_at = NOW()
         WHERE id = $1
           AND stock_on_hand - $2 >= 0`,
        [line.product_id, nextReserved, nextAvailable]
      );
    }

    const shippingFee = Math.max(0, input.shipping_fee || 0);
    const totalAmount = subtotal + shippingFee;
    const orderId = `ord_${crypto.randomUUID()}`;
    const orderNumber = `HNX-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    await client.query(
      `INSERT INTO orders (
         id, order_number, store_id, organization_id, offer_id,
         customer_name, customer_phone, shipping_address,
         order_status, payment_status, shipping_status,
         subtotal_amount, shipping_fee, total_amount, items
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'NEW','UNPAID','READY',$9,$10,$11,$12::jsonb)`,
      [
        orderId,
        orderNumber,
        input.store_id,
        input.organization_id,
        input.offer_id || null,
        input.customer_name,
        input.customer_phone,
        input.shipping_address || null,
        subtotal,
        shippingFee,
        totalAmount,
        JSON.stringify(sortedLines),
      ]
    );

    const payload: CreateOrderPgResult = {
      order_id: orderId,
      order_number: orderNumber,
      total_amount: totalAmount,
      idempotent_replay: false,
    };

    await client.query(
      `INSERT INTO idempotency_records (
         id, actor_scope, operation_type, idempotency_key, request_hash, response_status, response_payload
       ) VALUES ($1,$2,'ORDER_CREATE',$3,$4,201,$5::jsonb)`,
      [
        `idem_${crypto.randomUUID()}`,
        input.actor_scope,
        input.idempotency_key,
        requestHash,
        JSON.stringify(payload),
      ]
    );

    await client.query("COMMIT");
    return payload;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export async function reserveAndCreateOrderPg(
  input: CreateOrderPgInput,
  pool: pg.Pool = assertPostgresConfigured()
): Promise<CreateOrderPgResult> {
  const client = await connectWithRetry(pool);
  let errCaptured: unknown;
  try {
    return await reserveAndCreateOrderWithClient(client as unknown as SqlTxClient, input);
  } catch (err) {
    errCaptured = err;
    throw err;
  } finally {
    releasePgClient(client, errCaptured);
  }
}

// ==============================================================================
// FULL SERVER DATABASE ADAPTER FOR POSTGRESQL (Fail-closed, no JSON fallback)
// ==============================================================================

let pgMetaTableEnsured = false;

async function ensurePgMetaTable(client: SqlTxClient): Promise<void> {
  if (pgMetaTableEnsured) return;
  await client.query(`
    CREATE TABLE IF NOT EXISTS hinex_server_meta (
      key TEXT PRIMARY KEY,
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  pgMetaTableEnsured = true;
}

function toIso(val: unknown): string {
  if (typeof val === "string") return val;
  if (val instanceof Date) return val.toISOString();
  return new Date().toISOString();
}

type DbRow = Record<string, unknown>;

async function loadTableRowsSequential(client: SqlTxClient) {
  const queryRows = async (sql: string): Promise<DbRow[]> => (await client.query<DbRow>(sql)).rows;
  return {
    metaRow: (await queryRows(`SELECT revision::int, payload, updated_at::text FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1`))[0] as DbRow | undefined,
    storesRows: await queryRows(`SELECT * FROM stores`),
    orgsRows: await queryRows(`SELECT * FROM organizations`),
    productsRows: await queryRows(`SELECT * FROM products`),
    offersRows: await queryRows(`SELECT * FROM offers`),
    ordersRows: await queryRows(`SELECT * FROM orders ORDER BY created_at DESC`),
    requestsRows: await queryRows(`SELECT * FROM requests`),
    quotationsRows: await queryRows(`SELECT * FROM quotations`),
    partiesRows: await queryRows(`SELECT * FROM parties`),
    guestsRows: await queryRows(`SELECT * FROM guest_identities`),
    ledgerRows: await queryRows(`SELECT * FROM ledger ORDER BY created_at DESC`),
    expensesRows: await queryRows(`SELECT * FROM expenses ORDER BY created_at DESC`),
    payAccRows: await queryRows(`SELECT * FROM payment_accounts`),
    idemRows: await queryRows(`SELECT * FROM idempotency_records`),
    licensesRows: await queryRows(`SELECT * FROM template_licenses`),
    reviewsRows: await queryRows(`SELECT * FROM reviews`),
    reportsRows: await queryRows(`SELECT * FROM review_reports`),
    statsRows: await queryRows(`SELECT * FROM actor_review_stats`),
    invitesRows: await queryRows(`SELECT * FROM review_invitations`),
    mediaRows: await queryRows(`SELECT * FROM media_assets`),
    movementsRows: await queryRows(`SELECT * FROM inventory_movements ORDER BY created_at DESC`),
    profilesRows: await queryRows(`SELECT * FROM seller_profiles`),
  };
}

export async function readRevisionFromPg(client: SqlTxClient): Promise<number> {
  await ensurePgMetaTable(client);
  const res = await client.query<{ revision: number }>(
    `SELECT revision::int AS revision FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1`
  );
  return Number(res.rows[0]?.revision ?? 0);
}

export async function checkActorHasStorePg(client: SqlTxClient, actorId: string): Promise<boolean> {
  const res = await client.query(
    `SELECT 1 FROM stores
     WHERE (
       (owner_actor_type = 'ORGANIZATION' AND organization_id = $1)
       OR (COALESCE(owner_actor_type, 'PERSONAL') <> 'ORGANIZATION' AND (owner_actor_id = $1 OR organization_id = $1))
     )
       AND slug IS NOT NULL AND slug <> '' AND slug <> 'auto'
     LIMIT 1`,
    [actorId]
  );
  return res.rows.length > 0;
}

export async function loadServerDbFromPg(
  client: SqlTxClient,
  normalizeFn: (db: Partial<ServerDatabase>) => ServerDatabase,
  options?: {
    includeIdempotency?: boolean;
    actorScopeId?: string;
    storeSyncScopeActorId?: string;
    catalogScope?: { actorId: string; scopeId: string };
    storeCatalogScope?: string;
    publicStoreScope?: string;
    publicOfferScope?: { offerSlug: string; storeSlug?: string };
    rfqScope?: { actorScopeId?: string; requestNumber?: string };
    buyerOrdersScope?: string;
  }
): Promise<ServerDatabase> {
  await ensurePgMetaTable(client);
  const actorScopeId =
    typeof options?.actorScopeId === "string" && options.actorScopeId.trim()
      ? options.actorScopeId.trim()
      : null;
  const storeSyncScopeActorId =
    !actorScopeId &&
    typeof options?.storeSyncScopeActorId === "string" &&
    options.storeSyncScopeActorId.trim()
      ? options.storeSyncScopeActorId.trim()
      : null;
  const catalogScope =
    !actorScopeId && !storeSyncScopeActorId && options?.catalogScope?.actorId
      ? options.catalogScope
      : null;
  const storeCatalogScope =
    !actorScopeId &&
    !storeSyncScopeActorId &&
    !catalogScope &&
    typeof options?.storeCatalogScope === "string" &&
    options.storeCatalogScope.trim()
      ? options.storeCatalogScope.trim()
      : null;
  const publicStoreScope =
    !actorScopeId &&
    !storeSyncScopeActorId &&
    !catalogScope &&
    !storeCatalogScope &&
    typeof options?.publicStoreScope === "string" &&
    options.publicStoreScope.trim()
      ? options.publicStoreScope.trim()
      : null;
  const publicOfferScope =
    !actorScopeId &&
    !storeSyncScopeActorId &&
    !catalogScope &&
    !storeCatalogScope &&
    !publicStoreScope &&
    options?.publicOfferScope?.offerSlug?.trim()
      ? {
          offerSlug: options.publicOfferScope.offerSlug.trim(),
          storeSlug: (options.publicOfferScope.storeSlug || "").trim(),
        }
      : null;
  const rfqScope =
    !actorScopeId &&
    !storeSyncScopeActorId &&
    !catalogScope &&
    !storeCatalogScope &&
    !publicStoreScope &&
    !publicOfferScope &&
    options?.rfqScope
      ? options.rfqScope
      : null;
  const buyerOrdersScope =
    !actorScopeId &&
    !storeSyncScopeActorId &&
    !catalogScope &&
    !storeCatalogScope &&
    !publicStoreScope &&
    !publicOfferScope &&
    !rfqScope &&
    typeof options?.buyerOrdersScope === "string" &&
    options.buyerOrdersScope.trim()
      ? options.buyerOrdersScope.trim()
      : null;
  const includeIdempotency =
    Boolean(catalogScope) ||
    (!actorScopeId &&
      !storeSyncScopeActorId &&
      !catalogScope &&
      !storeCatalogScope &&
      !publicStoreScope &&
      !publicOfferScope &&
      !rfqScope &&
      !buyerOrdersScope &&
      options?.includeIdempotency !== false);

  type SnapRowShape = {
    meta: { revision: number; payload: Record<string, unknown>; updated_at: string } | null;
    stores: DbRow[];
    organizations: DbRow[];
    products: DbRow[];
    offers: DbRow[];
    orders: DbRow[];
    requests: DbRow[];
    quotations: DbRow[];
    parties: DbRow[];
    guest_identities: DbRow[];
    ledger: DbRow[];
    expenses: DbRow[];
    payment_accounts: DbRow[];
    template_licenses: DbRow[];
    reviews: DbRow[];
    review_reports: DbRow[];
    actor_review_stats: DbRow[];
    review_invitations: DbRow[];
    media_assets: DbRow[];
    inventory_movements: DbRow[];
    seller_profiles: DbRow[];
  };

  // Single round-trip JSON aggregation eliminates sequential RTTs over WAN to Supabase.
  // When actorScopeId is given (GET /api/sync/full-state), scope all tables to the caller's store/actor.
  // When storeSyncScopeActorId is given (POST /api/sync/store), load stores + actor-scoped offers/accounts/licenses/profiles only.
  const snapRes = actorScopeId
    ? await client.query<SnapRowShape>(
        `
        WITH target_stores AS (
          SELECT id, owner_actor_id, organization_id
          FROM stores
          WHERE (owner_actor_type = 'ORGANIZATION' AND organization_id = $1)
             OR (COALESCE(owner_actor_type, 'PERSONAL') <> 'ORGANIZATION' AND (owner_actor_id = $1 OR organization_id = $1))
        ),
        actor_ids AS (
          SELECT $1::text AS id
          UNION
          SELECT owner_actor_id AS id FROM target_stores WHERE owner_actor_id IS NOT NULL AND owner_actor_id <> ''
          UNION
          SELECT organization_id AS id FROM target_stores WHERE organization_id IS NOT NULL AND organization_id <> ''
          UNION
          SELECT id AS id FROM target_stores
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM stores t WHERE t.id IN (SELECT id FROM target_stores)), '[]'::json) AS stores,
          COALESCE((SELECT json_agg(t) FROM organizations t WHERE t.id IN (SELECT id FROM actor_ids)), '[]'::json) AS organizations,
          COALESCE((SELECT json_agg(t) FROM products t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS offers,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM orders t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS orders,
          '[]'::json AS requests,
          COALESCE((SELECT json_agg(t) FROM quotations t WHERE t.store_id IN (SELECT id FROM target_stores) OR t.seller_actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM ledger t WHERE t.organization_id IN (SELECT id FROM actor_ids)), '[]'::json) AS ledger,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM expenses t WHERE t.organization_id IN (SELECT id FROM actor_ids)), '[]'::json) AS expenses,
          COALESCE((SELECT json_agg(t) FROM payment_accounts t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS payment_accounts,
          COALESCE((SELECT json_agg(t) FROM template_licenses t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS template_licenses,
          COALESCE((SELECT json_agg(t) FROM reviews t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM inventory_movements t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS inventory_movements,
          COALESCE((SELECT json_agg(t) FROM seller_profiles t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS seller_profiles
      `,
        [actorScopeId]
      )
    : storeSyncScopeActorId
    ? await client.query<SnapRowShape>(
        `
        WITH target_stores AS (
          SELECT id, owner_actor_id, organization_id
          FROM stores
          WHERE owner_actor_id = $1 OR organization_id = $1
        ),
        actor_ids AS (
          SELECT $1::text AS id
          UNION
          SELECT owner_actor_id AS id FROM target_stores WHERE owner_actor_id IS NOT NULL AND owner_actor_id <> ''
          UNION
          SELECT organization_id AS id FROM target_stores WHERE organization_id IS NOT NULL AND organization_id <> ''
          UNION
          SELECT id AS id FROM target_stores
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM stores t), '[]'::json) AS stores,
          COALESCE((SELECT json_agg(t) FROM organizations t), '[]'::json) AS organizations,
          '[]'::json AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS offers,
          '[]'::json AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          COALESCE((SELECT json_agg(t) FROM payment_accounts t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS payment_accounts,
          COALESCE((SELECT json_agg(t) FROM template_licenses t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS template_licenses,
          '[]'::json AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          '[]'::json AS inventory_movements,
          COALESCE((SELECT json_agg(t) FROM seller_profiles t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS seller_profiles
      `,
        [storeSyncScopeActorId]
      )
    : catalogScope
    ? await client.query<SnapRowShape>(
        `
        WITH target_stores AS (
          SELECT id, owner_actor_id, organization_id
          FROM stores
          WHERE owner_actor_id = $1 OR organization_id = $1
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM stores t WHERE t.id IN (SELECT id FROM target_stores)), '[]'::json) AS stores,
          '[]'::json AS organizations,
          COALESCE((SELECT json_agg(t) FROM products t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS offers,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM orders t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          '[]'::json AS payment_accounts,
          '[]'::json AS template_licenses,
          '[]'::json AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          '[]'::json AS inventory_movements,
          '[]'::json AS seller_profiles
      `,
        [catalogScope.actorId]
      )
    : storeCatalogScope
    ? await client.query<SnapRowShape>(
        `
        WITH target_stores AS (
          SELECT id
          FROM stores
          WHERE lower(trim(slug)) = lower(trim($1)) OR id = trim($1)
          LIMIT 1
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM stores t WHERE t.id IN (SELECT id FROM target_stores)), '[]'::json) AS stores,
          '[]'::json AS organizations,
          COALESCE((SELECT json_agg(t) FROM products t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS offers,
          '[]'::json AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          '[]'::json AS payment_accounts,
          '[]'::json AS template_licenses,
          '[]'::json AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          '[]'::json AS inventory_movements,
          '[]'::json AS seller_profiles
      `,
        [storeCatalogScope]
      )
    : publicStoreScope
    ? await client.query<SnapRowShape>(
        `
        WITH target_stores AS (
          SELECT *
          FROM stores
          WHERE lower(trim(slug)) = lower(trim($1)) OR id = trim($1)
          LIMIT 1
        ),
        actor_ids AS (
          SELECT id FROM target_stores
          UNION
          SELECT owner_actor_id AS id FROM target_stores WHERE owner_actor_id IS NOT NULL AND owner_actor_id <> ''
          UNION
          SELECT organization_id AS id FROM target_stores WHERE organization_id IS NOT NULL AND organization_id <> ''
        ),
        asset_ids AS (
          SELECT NULLIF(metadata->>'logo_asset_id', '') AS id FROM target_stores
          UNION
          SELECT NULLIF(metadata->>'cover_asset_id', '') AS id FROM target_stores
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM target_stores t), '[]'::json) AS stores,
          COALESCE((SELECT json_agg(t) FROM organizations t WHERE t.id IN (SELECT id FROM actor_ids)), '[]'::json) AS organizations,
          COALESCE((SELECT json_agg(t) FROM products t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.store_id IN (SELECT id FROM target_stores) OR lower(trim(t.store_slug)) = lower(trim($1))), '[]'::json) AS offers,
          COALESCE((SELECT json_agg(t) FROM orders t WHERE (t.store_id IN (SELECT id FROM target_stores) OR t.organization_id IN (SELECT id FROM actor_ids)) AND (t.order_status = 'COMPLETED' OR t.payment_status = 'PAID')), '[]'::json) AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          COALESCE((SELECT json_agg(t) FROM payment_accounts t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS payment_accounts,
          '[]'::json AS template_licenses,
          COALESCE((SELECT json_agg(t) FROM reviews t WHERE t.store_id IN (SELECT id FROM target_stores) OR t.metadata->>'reviewee_actor_id' IN (SELECT id FROM actor_ids)), '[]'::json) AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          COALESCE((SELECT json_agg(t) FROM media_assets t WHERE t.id IN (SELECT id FROM asset_ids WHERE id IS NOT NULL)), '[]'::json) AS media_assets,
          '[]'::json AS inventory_movements,
          COALESCE((SELECT json_agg(t) FROM seller_profiles t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS seller_profiles
      `,
        [publicStoreScope]
      )
    : publicOfferScope
    ? await client.query<SnapRowShape>(
        `
        WITH matched_stores AS (
          SELECT id
          FROM stores
          WHERE $2 <> '' AND (lower(trim(slug)) = lower(trim($2)) OR id = trim($2))
        ),
        target_offers AS (
          SELECT *
          FROM offers
          WHERE (lower(trim(slug)) = lower(trim($1)) OR id = trim($1))
            AND ($2 = '' OR lower(trim(store_slug)) = lower(trim($2)) OR store_id IN (SELECT id FROM matched_stores))
          LIMIT 1
        ),
        target_stores AS (
          SELECT *
          FROM stores
          WHERE id IN (SELECT store_id FROM target_offers)
             OR id IN (SELECT id FROM matched_stores)
          LIMIT 1
        ),
        actor_ids AS (
          SELECT id FROM target_stores
          UNION
          SELECT owner_actor_id AS id FROM target_stores WHERE owner_actor_id IS NOT NULL AND owner_actor_id <> ''
          UNION
          SELECT organization_id AS id FROM target_stores WHERE organization_id IS NOT NULL AND organization_id <> ''
        ),
        asset_ids AS (
          SELECT NULLIF(metadata->>'logo_asset_id', '') AS id FROM target_stores
          UNION
          SELECT NULLIF(metadata->>'cover_asset_id', '') AS id FROM target_stores
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM target_stores t), '[]'::json) AS stores,
          COALESCE((SELECT json_agg(t) FROM organizations t WHERE t.id IN (SELECT id FROM actor_ids)), '[]'::json) AS organizations,
          COALESCE((SELECT json_agg(t) FROM products t WHERE t.store_id IN (SELECT id FROM target_stores)), '[]'::json) AS products,
          COALESCE((SELECT json_agg(t) FROM offers t WHERE t.id IN (SELECT id FROM target_offers) OR (t.store_id IN (SELECT id FROM target_stores) AND t.status = 'ACTIVE')), '[]'::json) AS offers,
          COALESCE((SELECT json_agg(t) FROM orders t WHERE (t.store_id IN (SELECT id FROM target_stores) OR t.organization_id IN (SELECT id FROM actor_ids)) AND (t.order_status = 'COMPLETED' OR t.payment_status = 'PAID')), '[]'::json) AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          COALESCE((SELECT json_agg(t) FROM payment_accounts t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS payment_accounts,
          '[]'::json AS template_licenses,
          COALESCE((SELECT json_agg(t) FROM reviews t WHERE t.store_id IN (SELECT id FROM target_stores) OR t.metadata->>'reviewee_actor_id' IN (SELECT id FROM actor_ids)), '[]'::json) AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          COALESCE((SELECT json_agg(t) FROM media_assets t WHERE t.id IN (SELECT id FROM asset_ids WHERE id IS NOT NULL)), '[]'::json) AS media_assets,
          '[]'::json AS inventory_movements,
          COALESCE((SELECT json_agg(t) FROM seller_profiles t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS seller_profiles
      `,
        [publicOfferScope.offerSlug, publicOfferScope.storeSlug]
      )
    : rfqScope
    ? await client.query<SnapRowShape>(
        `
        WITH target_requests AS (
          SELECT *
          FROM requests
          WHERE ($1 <> '' AND request_code = $1)
             OR ($2 <> '' AND metadata->>'buyer_guest_scope_id' = $2)
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          '[]'::json AS stores,
          '[]'::json AS organizations,
          '[]'::json AS products,
          '[]'::json AS offers,
          '[]'::json AS orders,
          COALESCE((SELECT json_agg(t) FROM target_requests t), '[]'::json) AS requests,
          COALESCE((SELECT json_agg(t) FROM quotations t WHERE t.request_id IN (SELECT id FROM target_requests)), '[]'::json) AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          '[]'::json AS payment_accounts,
          '[]'::json AS template_licenses,
          '[]'::json AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          '[]'::json AS inventory_movements,
          '[]'::json AS seller_profiles
      `,
        [rfqScope.requestNumber || "", rfqScope.actorScopeId || ""]
      )
    : buyerOrdersScope
    ? await client.query<SnapRowShape>(
        `
        WITH target_orders AS (
          SELECT *
          FROM orders
          WHERE buyer_user_id = $1
          ORDER BY created_at DESC
        ),
        target_stores AS (
          SELECT *
          FROM stores
          WHERE id IN (SELECT store_id FROM target_orders)
        ),
        actor_ids AS (
          SELECT id FROM target_stores
          UNION
          SELECT owner_actor_id AS id FROM target_stores WHERE owner_actor_id IS NOT NULL AND owner_actor_id <> ''
          UNION
          SELECT organization_id AS id FROM target_stores WHERE organization_id IS NOT NULL AND organization_id <> ''
        )
        SELECT
          (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
           FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
          COALESCE((SELECT json_agg(t) FROM target_stores t), '[]'::json) AS stores,
          '[]'::json AS organizations,
          '[]'::json AS products,
          '[]'::json AS offers,
          COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM target_orders t), '[]'::json) AS orders,
          '[]'::json AS requests,
          '[]'::json AS quotations,
          '[]'::json AS parties,
          '[]'::json AS guest_identities,
          '[]'::json AS ledger,
          '[]'::json AS expenses,
          COALESCE((SELECT json_agg(t) FROM payment_accounts t WHERE t.actor_id IN (SELECT id FROM actor_ids)), '[]'::json) AS payment_accounts,
          '[]'::json AS template_licenses,
          '[]'::json AS reviews,
          '[]'::json AS review_reports,
          '[]'::json AS actor_review_stats,
          '[]'::json AS review_invitations,
          '[]'::json AS media_assets,
          '[]'::json AS inventory_movements,
          '[]'::json AS seller_profiles
      `,
        [buyerOrdersScope]
      )
    : await client.query<SnapRowShape>(`
    SELECT
      (SELECT json_build_object('revision', revision::int, 'payload', payload, 'updated_at', updated_at::text)
       FROM hinex_server_meta WHERE key = 'core_db' LIMIT 1) AS meta,
      COALESCE((SELECT json_agg(t) FROM stores t), '[]'::json) AS stores,
      COALESCE((SELECT json_agg(t) FROM organizations t), '[]'::json) AS organizations,
      COALESCE((SELECT json_agg(t) FROM products t), '[]'::json) AS products,
      COALESCE((SELECT json_agg(t) FROM offers t), '[]'::json) AS offers,
      COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM orders t), '[]'::json) AS orders,
      COALESCE((SELECT json_agg(t) FROM requests t), '[]'::json) AS requests,
      COALESCE((SELECT json_agg(t) FROM quotations t), '[]'::json) AS quotations,
      COALESCE((SELECT json_agg(t) FROM parties t), '[]'::json) AS parties,
      COALESCE((SELECT json_agg(t) FROM guest_identities t), '[]'::json) AS guest_identities,
      COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM ledger t), '[]'::json) AS ledger,
      COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM expenses t), '[]'::json) AS expenses,
      COALESCE((SELECT json_agg(t) FROM payment_accounts t), '[]'::json) AS payment_accounts,
      COALESCE((SELECT json_agg(t) FROM template_licenses t), '[]'::json) AS template_licenses,
      COALESCE((SELECT json_agg(t) FROM reviews t), '[]'::json) AS reviews,
      COALESCE((SELECT json_agg(t) FROM review_reports t), '[]'::json) AS review_reports,
      COALESCE((SELECT json_agg(t) FROM actor_review_stats t), '[]'::json) AS actor_review_stats,
      COALESCE((SELECT json_agg(t) FROM review_invitations t), '[]'::json) AS review_invitations,
      COALESCE((SELECT json_agg(t) FROM media_assets t), '[]'::json) AS media_assets,
      COALESCE((SELECT json_agg(t ORDER BY t.created_at DESC) FROM inventory_movements t), '[]'::json) AS inventory_movements,
      COALESCE((SELECT json_agg(t) FROM seller_profiles t), '[]'::json) AS seller_profiles
  `);

  const snapRow = snapRes.rows[0];
  let tables: Awaited<ReturnType<typeof loadTableRowsSequential>>;
  if (snapRow && Array.isArray(snapRow.stores)) {
    const idemRows = includeIdempotency
      ? catalogScope
        ? (
            await client.query<DbRow>(
              `SELECT idempotency_key, request_hash, actor_scope, operation_type, response_payload
               FROM idempotency_records
               WHERE actor_scope = $1
               ORDER BY created_at DESC
               LIMIT 50`,
              [catalogScope.scopeId]
            )
          ).rows
        : (
            await client.query<DbRow>(
              `SELECT idempotency_key, request_hash, actor_scope, operation_type, response_payload
               FROM idempotency_records
               WHERE created_at >= NOW() - INTERVAL '6 hours'
               ORDER BY created_at DESC
               LIMIT 50`
            )
          ).rows
      : [];
    tables = {
      metaRow: snapRow.meta || undefined,
      storesRows: snapRow.stores,
      orgsRows: snapRow.organizations || [],
      productsRows: snapRow.products || [],
      offersRows: snapRow.offers || [],
      ordersRows: snapRow.orders || [],
      requestsRows: snapRow.requests || [],
      quotationsRows: snapRow.quotations || [],
      partiesRows: snapRow.parties || [],
      guestsRows: snapRow.guest_identities || [],
      ledgerRows: snapRow.ledger || [],
      expensesRows: snapRow.expenses || [],
      payAccRows: snapRow.payment_accounts || [],
      idemRows,
      licensesRows: snapRow.template_licenses || [],
      reviewsRows: snapRow.reviews || [],
      reportsRows: snapRow.review_reports || [],
      statsRows: snapRow.actor_review_stats || [],
      invitesRows: snapRow.review_invitations || [],
      mediaRows: snapRow.media_assets || [],
      movementsRows: snapRow.inventory_movements || [],
      profilesRows: snapRow.seller_profiles || [],
    };
  } else {
    tables = await loadTableRowsSequential(client);
  }

  const metaRow = tables.metaRow;
  const metaPayload = (metaRow?.payload || {}) as Record<string, unknown>;

  const stores = tables.storesRows.map((r) => ({
    ...((r.metadata as Record<string, unknown>) || {}),
    id: String(r.id),
    organization_id: (r.organization_id as string) || "",
    owner_actor_id: String(r.owner_actor_id),
    owner_actor_type: r.owner_actor_type as "PERSONAL" | "ORGANIZATION",
    store_name: String(r.store_name),
    slug: String(r.slug),
    description: String(r.description || ""),
    phone: String(r.phone || ""),
    email: String(r.email || ""),
    address: String(r.address || ""),
    logo_url: (r.logo_url as string) || undefined,
    template_id: (r.template_id as string) || undefined,
    customization: (r.customization && Object.keys(r.customization as object).length ? r.customization : undefined) as Record<string, unknown> | undefined,
    public_settings: (r.public_settings && Object.keys(r.public_settings as object).length ? r.public_settings : undefined) as Record<string, unknown> | undefined,
    policy_settings: (r.policy_settings && Object.keys(r.policy_settings as object).length ? r.policy_settings : undefined) as Record<string, unknown> | undefined,
    advanced_payment_settings: (r.advanced_payment_settings && Object.keys(r.advanced_payment_settings as object).length ? r.advanced_payment_settings : undefined) as Record<string, unknown> | undefined,
    advanced_fulfillment_settings: (r.advanced_fulfillment_settings && Object.keys(r.advanced_fulfillment_settings as object).length ? r.advanced_fulfillment_settings : undefined) as Record<string, unknown> | undefined,
    fulfillment_settings: (r.fulfillment_settings && Object.keys(r.fulfillment_settings as object).length ? r.fulfillment_settings : undefined) as Record<string, unknown> | undefined,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  }));

  const products = tables.productsRows.map((r) => {
    const meta = (r.metadata as Record<string, unknown>) || {};
    const variants = Array.isArray(r.variants) ? r.variants : [];
    const { onHand, reserved, available } = validateProductStockInvariant({
      id: r.id,
      inventory_tracking: r.inventory_tracking ?? true,
      on_hand_quantity: r.stock_on_hand === null || r.stock_on_hand === undefined ? undefined : Number(r.stock_on_hand),
      reserved_quantity: r.stock_reserved === null || r.stock_reserved === undefined ? undefined : Number(r.stock_reserved),
      available_quantity: r.stock_available === null || r.stock_available === undefined ? undefined : Number(r.stock_available),
      variants,
    });
    return {
      ...meta,
      id: String(r.id),
      store_id: String(r.store_id),
      organization_id: String(r.organization_id),
      warehouse_id: (r.warehouse_id as string) || "warehouse_local_default",
      name: String(r.name),
      price: Number(r.price ?? 0),
      compare_at_price: r.compare_at_price !== null && r.compare_at_price !== undefined ? Number(r.compare_at_price) : undefined,
      cost_price: r.cost_price !== null && r.cost_price !== undefined ? Number(r.cost_price) : undefined,
      unit: String(r.unit || "cái"),
      category: String(r.category || "Chung"),
      description: String(r.description || ""),
      image_url: (r.image_url as string) || undefined,
      gallery: Array.isArray(r.gallery) ? r.gallery : [],
      attachments: Array.isArray(r.attachments) ? r.attachments : [],
      variants: Array.isArray(r.variants) ? r.variants : [],
      inventory_tracking: Boolean(r.inventory_tracking ?? true),
      on_hand_quantity: onHand,
      reserved_quantity: reserved,
      available_quantity: available,
      product_status: r.product_status === undefined ? "ACTIVE" : (r.product_status as string),
      availability_status: String(r.availability_status || "IN_STOCK"),
      is_available: Boolean(r.is_available ?? true),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    };
  });

  const offers = tables.offersRows.map((r) => ({
    ...((r.metadata as Record<string, unknown>) || {}),
    id: String(r.id),
    store_id: String(r.store_id),
    store_slug: String(r.store_slug),
    organization_id: String(r.organization_id),
    offer_type: String(r.offer_type),
    offer_structure: String(r.offer_structure || "SINGLE"),
    name: String(r.name),
    slug: String(r.slug),
    short_description: (r.short_description as string) || undefined,
    description: (r.description as string) || undefined,
    price: Number(r.price ?? 0),
    compare_at_price: r.compare_at_price !== null && r.compare_at_price !== undefined ? Number(r.compare_at_price) : undefined,
    cost_price: r.cost_price !== null && r.cost_price !== undefined ? Number(r.cost_price) : undefined,
    status: String(r.status || "ACTIVE"),
    visibility: String(r.visibility || "PUBLIC"),
    product_id: (r.product_id as string) || undefined,
    product_variant_id: (r.product_variant_id as string) || undefined,
    product_status: (r.product_status as string) || undefined,
    inventory_tracking: Boolean(r.inventory_tracking ?? true),
    items: Array.isArray(r.items) ? r.items : [],
    variants: Array.isArray(r.variants) ? r.variants : [],
    gallery: Array.isArray(r.gallery) ? r.gallery : [],
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    payment_settings: r.payment_settings || undefined,
    payment_override: r.payment_override || undefined,
    fulfillment_override: r.fulfillment_override || undefined,
    expires_at: r.expires_at ? toIso(r.expires_at) : undefined,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  }));

  const orders = tables.ordersRows.map((r) => ({
    ...((r.metadata as Record<string, unknown>) || {}),
    id: String(r.id),
    order_number: String(r.order_number),
    store_id: String(r.store_id),
    organization_id: String(r.organization_id),
    offer_id: (r.offer_id as string) || undefined,
    quotation_id: (r.quotation_id as string) || undefined,
    source: String(r.source || "SOURCE_OFFER"),
    customer_name: String(r.customer_name),
    customer_phone: String(r.customer_phone),
    customer_email: (r.customer_email as string) || undefined,
    shipping_address:
      typeof r.shipping_address === "string" && r.shipping_address.startsWith("{")
        ? (() => {
            try {
              return JSON.parse(r.shipping_address);
            } catch {
              return r.shipping_address;
            }
          })()
        : (r.shipping_address as string) || undefined,
    order_status: String(r.order_status),
    payment_status: String(r.payment_status),
    shipping_status: String(r.shipping_status || "READY"),
    subtotal: Number(r.subtotal_amount ?? 0),
    subtotal_amount: Number(r.subtotal_amount ?? 0),
    shipping_fee: Number(r.shipping_fee ?? 0),
    discount_amount: Number(r.discount_amount ?? 0),
    total_amount: Number(r.total_amount ?? 0),
    items: Array.isArray(r.items) ? r.items : [],
    payment_snapshot: r.payment_snapshot || undefined,
    fulfillment_snapshot: r.fulfillment_snapshot || undefined,
    timeline: Array.isArray(r.timeline) ? r.timeline : [],
    metadata: (r.metadata as Record<string, unknown>) || {},
    payment_claim:
      r.payment_claim ||
      ((r.metadata as Record<string, unknown> | undefined)?.payment_claim as unknown) ||
      undefined,
    buyer_user_id: (r.buyer_user_id as string) || undefined,
    public_access_token_hash: (r.public_access_token_hash as string) || undefined,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  }));

  const idempotencyRecords: Record<string, unknown> = {};
  for (const r of tables.idemRows) {
    idempotencyRecords[String(r.idempotency_key)] = {
      ...(typeof r.response_payload === "object" && r.response_payload ? r.response_payload : {}),
      request_hash: r.request_hash,
      actor_scope: r.actor_scope,
      operation_type: r.operation_type,
    };
  }

  const sellerProfiles: Record<string, unknown> = {};
  for (const r of tables.profilesRows) {
    sellerProfiles[String(r.actor_id)] = {
      actor_id: r.actor_id,
      display_name: r.display_name,
      phone: r.phone,
      email: r.email,
    };
  }

  const actorReviewStats: Record<string, unknown> = {};
  for (const r of tables.statsRows) {
    actorReviewStats[String(r.actor_id)] = {
      actor_id: r.actor_id,
      total_reviews: Number(r.total_reviews ?? 0),
      average_rating: Number(r.average_rating ?? 0),
    };
  }

  const partial = {
    ...(metaPayload as Partial<ServerDatabase>),
    revision: Number(metaRow?.revision ?? 0),
    last_updated_at: metaRow?.updated_at ? toIso(metaRow.updated_at) : new Date().toISOString(),
    stores: stores as unknown as ServerDatabase["stores"],
    organizations: tables.orgsRows.map((r) => ({
      ...((r.metadata as Record<string, unknown>) || {}),
      id: String(r.id),
      name: String(r.name),
      slug: (r.slug as string) || "",
      phone: (r.phone as string) || undefined,
      email: (r.email as string) || undefined,
      address: (r.address as string) || undefined,
      logo_url: (r.logo_url as string) || undefined,
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    })) as unknown as ServerDatabase["organizations"],
    products: products as unknown as ServerDatabase["products"],
    offers: offers as unknown as ServerDatabase["offers"],
    orders: orders as unknown as ServerDatabase["orders"],
    requests: tables.requestsRows.map((r) => ({
      ...((r.metadata as Record<string, unknown>) || {}),
      id: String(r.id),
      request_number: String(r.request_code),
      request_type: String(r.request_type),
      visibility: String(r.visibility),
      title: String(r.title),
      description: String(r.description || ""),
      status: String(r.status),
      items: Array.isArray(r.items) ? r.items : [],
      attachments: Array.isArray(r.attachments) ? r.attachments : [],
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    })) as unknown as ServerDatabase["requests"],
    quotations: tables.quotationsRows.map((r) => ({
      ...((r.metadata as Record<string, unknown>) || {}),
      id: String(r.id),
      request_id: String(r.request_id),
      store_id: (r.store_id as string) || "",
      quotation_number: String(r.quotation_code),
      status: String(r.status),
      total_amount: Number(r.total_amount ?? 0),
      items: Array.isArray(r.items) ? r.items : [],
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    })) as unknown as ServerDatabase["quotations"],
    paymentAccounts: tables.payAccRows.map((r) => ({
      id: String(r.id),
      actor_id: String(r.actor_id),
      actor_type: r.actor_type as "PERSONAL" | "ORGANIZATION",
      bank_bin: String(r.bank_bin),
      bank_name: String(r.bank_name),
      bank_short_name: String(r.bank_short_name),
      account_number: String(r.account_number),
      account_name: String(r.account_name),
      qr_image_url: (r.qr_image_url as string) || undefined,
      qr_template: String(r.qr_template || "compact"),
      is_default: Boolean(r.is_default),
      status: String(r.status || "ACTIVE"),
      verification_status: String(r.verification_status || "UNVERIFIED"),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    })) as unknown as ServerDatabase["paymentAccounts"],
    ledger: tables.ledgerRows.map((r) => ({
      ...((r.metadata as Record<string, unknown>) || {}),
      id: String(r.id),
      organization_id: String(r.organization_id),
      store_id: (r.store_id as string) || undefined,
      order_id: (r.order_id as string) || undefined,
      reference_id: (r.order_id as string) || undefined,
      reference_type: r.order_id ? "ORDER" : undefined,
      entry_type: String(r.entry_type),
      direction: String(r.direction),
      amount: Number(r.amount ?? 0),
      payment_method: (r.payment_method as string) || undefined,
      provider_reference: (r.provider_reference as string) || undefined,
      description: String(r.description || ""),
      created_at: toIso(r.created_at),
    })) as unknown as ServerDatabase["ledger"],
    expenses: tables.expensesRows.map((r) => ({
      ...((r.metadata as Record<string, unknown>) || {}),
      id: String(r.id),
      organization_id: String(r.organization_id),
      store_id: (r.store_id as string) || undefined,
      category: String(r.category || "OTHER"),
      amount: Number(r.amount ?? 0),
      description: String(r.description || ""),
      expense_date: toIso(r.expense_date),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    })) as unknown as ServerDatabase["expenses"],
    template_licenses: tables.licensesRows as unknown as ServerDatabase["template_licenses"],
    reviews: tables.reviewsRows.map((r) => {
      const meta = (r.metadata as Record<string, unknown>) || {};
      const appStatus = typeof meta.app_status === "string" ? meta.app_status : String(r.status || "PUBLISHED");
      return {
        ...meta,
        id: String(r.id),
        order_id: String(r.order_id),
        store_id: String(r.store_id),
        reviewer_name: String(r.reviewer_name || ""),
        overall_rating: Number(meta.overall_rating ?? r.rating ?? 5),
        comment: String(r.comment ?? meta.comment ?? ""),
        status: appStatus,
        created_at: toIso(r.created_at),
        updated_at: toIso(r.updated_at),
      };
    }) as unknown as ServerDatabase["reviews"],
    reviewReports: tables.reportsRows as unknown as ServerDatabase["reviewReports"],
    actorReviewStats: actorReviewStats as unknown as ServerDatabase["actorReviewStats"],
    guestIdentities: tables.guestsRows as unknown as ServerDatabase["guestIdentities"],
    reviewInvitations: tables.invitesRows as unknown as ServerDatabase["reviewInvitations"],
    mediaAssets: tables.mediaRows as unknown as ServerDatabase["mediaAssets"],
    inventoryMovements: tables.movementsRows as unknown as ServerDatabase["inventoryMovements"],
    sellerProfiles: sellerProfiles as unknown as ServerDatabase["sellerProfiles"],
    idempotency_records: idempotencyRecords as ServerDatabase["idempotency_records"],
  };

  return normalizeFn(partial);
}

function indexDigests(items: readonly unknown[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!items) return map;
  for (const item of items) {
    if (item && typeof item === "object" && "id" in item) {
      map.set(String((item as { id: unknown }).id), JSON.stringify(item));
    }
  }
  return map;
}

function isUnchangedItem(beforeMap: Map<string, string> | null, id: unknown, item: unknown): boolean {
  if (!beforeMap) return false;
  const prev = beforeMap.get(String(id));
  return prev !== undefined && prev === JSON.stringify(item);
}

export async function persistServerDbDiffToPg(
  client: SqlTxClient,
  after: ServerDatabase,
  before?: ServerDatabase
): Promise<void> {
  await ensurePgMetaTable(client);

  const beforeStores = before ? indexDigests(before.stores) : null;
  const beforeProducts = before ? indexDigests(before.products) : null;
  const beforeOffers = before ? indexDigests(before.offers) : null;
  const beforeOrders = before ? indexDigests(before.orders) : null;
  const beforePaymentAccounts = before ? indexDigests(before.paymentAccounts) : null;
  const beforeLedger = before ? indexDigests(before.ledger) : null;
  const beforeExpenses = before ? indexDigests(before.expenses) : null;
  const beforeMovements = before ? indexDigests(before.inventoryMovements) : null;
  const beforeRequests = before ? indexDigests(before.requests) : null;
  const beforeReviews = before ? indexDigests(before.reviews) : null;
  const beforeMediaAssets = before ? indexDigests(before.mediaAssets) : null;
  const beforeIdem = before?.idempotency_records || null;

  for (const rawStore of after.stores || []) {
    if (isUnchangedItem(beforeStores, (rawStore as { id?: unknown }).id, rawStore)) continue;
    const s = rawStore as unknown as Record<string, unknown>;
    await client.query(
      `INSERT INTO stores (
         id, organization_id, owner_actor_id, owner_actor_type, store_name, slug,
         description, phone, email, address, logo_url, template_id,
         customization, public_settings, policy_settings,
         advanced_payment_settings, advanced_fulfillment_settings, fulfillment_settings,
         metadata, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19::jsonb,$20,$21)
       ON CONFLICT (id) DO UPDATE SET
         store_name = EXCLUDED.store_name, slug = EXCLUDED.slug, description = EXCLUDED.description,
         phone = EXCLUDED.phone, email = EXCLUDED.email, address = EXCLUDED.address,
         logo_url = EXCLUDED.logo_url, template_id = EXCLUDED.template_id,
         customization = EXCLUDED.customization, public_settings = EXCLUDED.public_settings,
         policy_settings = EXCLUDED.policy_settings,
         advanced_payment_settings = EXCLUDED.advanced_payment_settings,
         advanced_fulfillment_settings = EXCLUDED.advanced_fulfillment_settings,
         fulfillment_settings = EXCLUDED.fulfillment_settings,
         metadata = EXCLUDED.metadata, updated_at = EXCLUDED.updated_at`,
      [
        s.id,
        s.organization_id || null,
        s.owner_actor_id || s.organization_id || "unknown",
        s.owner_actor_type === "ORGANIZATION" ? "ORGANIZATION" : "PERSONAL",
        s.store_name,
        s.slug,
        s.description || "",
        s.phone || "",
        s.email || "",
        s.address || "",
        s.logo_url || null,
        s.template_id || null,
        JSON.stringify(s.customization || {}),
        JSON.stringify(s.public_settings || {}),
        JSON.stringify(s.policy_settings || {}),
        JSON.stringify(s.advanced_payment_settings || {}),
        JSON.stringify(s.advanced_fulfillment_settings || {}),
        JSON.stringify(s.fulfillment_settings || {}),
        JSON.stringify({}),
        s.created_at || new Date().toISOString(),
        s.updated_at || new Date().toISOString(),
      ]
    );
  }

  for (const p of after.products || []) {
    if (isUnchangedItem(beforeProducts, p.id, p)) continue;
    const { onHand, reserved, available } = validateProductStockInvariant(
      p as unknown as Record<string, unknown>
    );
    await client.query(
      `INSERT INTO products (
         id, store_id, organization_id, warehouse_id, name, price, compare_at_price, cost_price,
         unit, category, description, image_url, gallery, attachments, variants,
         inventory_tracking, stock_on_hand, stock_reserved, stock_available,
         product_status, availability_status, is_available, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price,
         cost_price = EXCLUDED.cost_price, unit = EXCLUDED.unit, category = EXCLUDED.category,
         description = EXCLUDED.description, image_url = EXCLUDED.image_url,
         gallery = EXCLUDED.gallery, attachments = EXCLUDED.attachments, variants = EXCLUDED.variants,
         inventory_tracking = EXCLUDED.inventory_tracking,
         stock_on_hand = EXCLUDED.stock_on_hand, stock_reserved = EXCLUDED.stock_reserved,
         stock_available = EXCLUDED.stock_available, product_status = EXCLUDED.product_status,
         availability_status = EXCLUDED.availability_status, is_available = EXCLUDED.is_available,
         updated_at = EXCLUDED.updated_at`,
      [
        p.id,
        p.store_id,
        p.organization_id,
        p.warehouse_id || null,
        p.name,
        Math.max(0, Math.trunc(Number(p.price ?? 0))),
        p.compare_at_price ?? null,
        p.cost_price ?? null,
        p.unit || "cái",
        p.category || "Chung",
        p.description || "",
        p.image_url || null,
        JSON.stringify(p.gallery || []),
        JSON.stringify(p.attachments || []),
        JSON.stringify(p.variants || []),
        p.inventory_tracking !== false,
        onHand,
        reserved,
        available,
        p.product_status === undefined ? "ACTIVE" : p.product_status,
        p.availability_status || "IN_STOCK",
        p.is_available !== false,
        p.created_at || new Date().toISOString(),
        p.updated_at || new Date().toISOString(),
      ]
    );
  }

  const afterProductIds = new Set(
    (after.products || []).map((rawP) => String((rawP as { id?: unknown }).id || ""))
  );
  for (const rawBeforeP of before?.products || []) {
    const beforeId = String((rawBeforeP as { id?: unknown }).id || "");
    if (beforeId && !afterProductIds.has(beforeId)) {
      await client.query(`DELETE FROM products WHERE id = $1`, [beforeId]);
    }
  }

  const afterOfferIds = new Set(
    (after.offers || []).map((rawO) => String((rawO as { id?: unknown }).id || ""))
  );
  for (const rawBeforeO of before?.offers || []) {
    const beforeId = String((rawBeforeO as { id?: unknown }).id || "");
    if (beforeId && !afterOfferIds.has(beforeId)) {
      await client.query(`DELETE FROM offers WHERE id = $1`, [beforeId]);
    }
  }

  for (const rawOffer of after.offers || []) {
    if (isUnchangedItem(beforeOffers, (rawOffer as { id?: unknown }).id, rawOffer)) continue;
    const o = rawOffer as unknown as Record<string, unknown>;
    const offerMetadata: Record<string, unknown> = {
      ...((o.metadata as Record<string, unknown>) || {}),
      ...(o.is_combo !== undefined ? { is_combo: Boolean(o.is_combo) } : {}),
      ...(o.combo_original_total !== undefined ? { combo_original_total: o.combo_original_total } : {}),
      ...(o.combo_discount_percent !== undefined ? { combo_discount_percent: o.combo_discount_percent } : {}),
      ...(o.combo_discount_mode !== undefined ? { combo_discount_mode: o.combo_discount_mode } : {}),
    };
    await client.query(
      `INSERT INTO offers (
         id, store_id, store_slug, organization_id, offer_type, offer_structure,
         name, slug, short_description, description, price, compare_at_price, cost_price,
         status, visibility, product_id, product_variant_id, product_status, inventory_tracking,
         items, variants, gallery, attachments, payment_settings, payment_override, fulfillment_override,
         metadata, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21::jsonb,$22::jsonb,$23::jsonb,$24::jsonb,$25::jsonb,$26::jsonb,$27::jsonb,$28,$29)
       ON CONFLICT (id) DO UPDATE SET
         offer_type = EXCLUDED.offer_type, product_id = EXCLUDED.product_id,
         product_variant_id = EXCLUDED.product_variant_id, inventory_tracking = EXCLUDED.inventory_tracking,
         name = EXCLUDED.name, slug = EXCLUDED.slug, store_slug = EXCLUDED.store_slug,
         offer_structure = EXCLUDED.offer_structure, short_description = EXCLUDED.short_description,
         description = EXCLUDED.description, price = EXCLUDED.price,
         compare_at_price = EXCLUDED.compare_at_price, cost_price = EXCLUDED.cost_price,
         status = EXCLUDED.status, visibility = EXCLUDED.visibility, product_status = EXCLUDED.product_status,
         items = EXCLUDED.items, variants = EXCLUDED.variants, gallery = EXCLUDED.gallery,
         attachments = EXCLUDED.attachments, payment_settings = EXCLUDED.payment_settings,
         payment_override = EXCLUDED.payment_override, fulfillment_override = EXCLUDED.fulfillment_override,
         metadata = EXCLUDED.metadata, updated_at = EXCLUDED.updated_at`,
      [
        o.id,
        o.store_id,
        o.store_slug || "",
        o.organization_id,
        o.offer_type,
        o.offer_structure || "SINGLE",
        o.name,
        o.slug,
        o.short_description || null,
        o.description || null,
        Math.max(0, Math.trunc(Number(o.price ?? 0))),
        o.compare_at_price ?? null,
        o.cost_price ?? null,
        o.status || "ACTIVE",
        o.visibility || "PUBLIC",
        o.product_id || null,
        o.product_variant_id || null,
        o.product_status || null,
        o.inventory_tracking !== false,
        JSON.stringify(o.items || []),
        JSON.stringify(o.variants || []),
        JSON.stringify(o.gallery || []),
        JSON.stringify(o.attachments || []),
        o.payment_settings ? JSON.stringify(o.payment_settings) : null,
        o.payment_override ? JSON.stringify(o.payment_override) : null,
        o.fulfillment_override ? JSON.stringify(o.fulfillment_override) : null,
        JSON.stringify(offerMetadata),
        o.created_at || new Date().toISOString(),
        o.updated_at || new Date().toISOString(),
      ]
    );
  }

  for (const rawOrd of after.orders || []) {
    if (isUnchangedItem(beforeOrders, (rawOrd as { id?: unknown }).id, rawOrd)) continue;
    const ord = rawOrd as unknown as Record<string, unknown>;
    await client.query(
      `INSERT INTO orders (
         id, order_number, store_id, organization_id, offer_id, quotation_id, source,
         buyer_user_id, public_access_token_hash, customer_name, customer_phone, customer_email, shipping_address,
         order_status, payment_status, shipping_status,
         subtotal_amount, shipping_fee, discount_amount, total_amount,
         items, payment_snapshot, payment_claim, fulfillment_snapshot, timeline, metadata, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22::jsonb,$23::jsonb,$24::jsonb,$25::jsonb,$26::jsonb,$27,$28)
       ON CONFLICT (id) DO UPDATE SET
         buyer_user_id = COALESCE(EXCLUDED.buyer_user_id, orders.buyer_user_id),
         order_status = EXCLUDED.order_status, payment_status = EXCLUDED.payment_status,
         shipping_status = EXCLUDED.shipping_status,
         subtotal_amount = EXCLUDED.subtotal_amount, shipping_fee = EXCLUDED.shipping_fee,
         discount_amount = EXCLUDED.discount_amount, total_amount = EXCLUDED.total_amount,
         payment_snapshot = EXCLUDED.payment_snapshot,
         payment_claim = EXCLUDED.payment_claim,
         fulfillment_snapshot = EXCLUDED.fulfillment_snapshot, timeline = EXCLUDED.timeline,
         metadata = EXCLUDED.metadata,
         public_access_token_hash = COALESCE(EXCLUDED.public_access_token_hash, orders.public_access_token_hash),
         updated_at = EXCLUDED.updated_at`,
      [
        ord.id,
        ord.order_number,
        ord.store_id,
        ord.organization_id,
        ord.offer_id || null,
        ord.quotation_id || null,
        ord.source || "SOURCE_OFFER",
        (ord.buyer_user_id as string) || null,
        (ord as { public_access_token_hash?: string }).public_access_token_hash ||
          ((ord.metadata as Record<string, unknown> | undefined)?.public_access_token_hash as string) ||
          null,
        ord.customer_name,
        ord.customer_phone,
        ord.customer_email || null,
        ord.shipping_address
          ? typeof ord.shipping_address === "string"
            ? ord.shipping_address
            : JSON.stringify(ord.shipping_address)
          : null,
        ord.order_status,
        ord.payment_status || "UNPAID",
        ord.shipping_status || "READY",
        Math.max(0, Math.trunc(Number(ord.subtotal_amount ?? ord.subtotal ?? 0))),
        Math.max(0, Math.trunc(Number(ord.shipping_fee ?? 0))),
        Math.max(0, Math.trunc(Number(ord.discount_amount ?? 0))),
        Math.max(0, Math.trunc(Number(ord.total_amount ?? 0))),
        JSON.stringify(ord.items || []),
        ord.payment_snapshot ? JSON.stringify(ord.payment_snapshot) : null,
        ord.payment_claim ? JSON.stringify(ord.payment_claim) : null,
        ord.fulfillment_snapshot ? JSON.stringify(ord.fulfillment_snapshot) : null,
        JSON.stringify(ord.timeline || []),
        JSON.stringify({
          ...(ord.metadata || {}),
          version: Number(ord.version ?? 1),
          ...(ord.payment ? { payment: ord.payment } : {}),
          ...(ord.has_physical_items !== undefined ? { has_physical_items: ord.has_physical_items } : {}),
          ...(ord.shipping_snapshot ? { shipping_snapshot: ord.shipping_snapshot } : {}),
          ...(ord.source_type ? { source_type: ord.source_type } : {}),
          ...(ord.customer_notes !== undefined ? { customer_notes: ord.customer_notes } : {}),
        }),
        ord.created_at || new Date().toISOString(),
        ord.updated_at || new Date().toISOString(),
      ]
    );
  }

  const afterPaymentAccountIds = new Set(
    (after.paymentAccounts || []).map((rawPa) => String((rawPa as { id?: unknown }).id || ""))
  );
  for (const rawBeforePa of before?.paymentAccounts || []) {
    const beforeId = String((rawBeforePa as { id?: unknown }).id || "");
    if (beforeId && !afterPaymentAccountIds.has(beforeId)) {
      await client.query(`DELETE FROM payment_accounts WHERE id = $1`, [beforeId]);
    }
  }

  for (const rawPa of after.paymentAccounts || []) {
    if (isUnchangedItem(beforePaymentAccounts, (rawPa as { id?: unknown }).id, rawPa)) continue;
    const pa = rawPa as unknown as Record<string, unknown>;
    await client.query(
      `INSERT INTO payment_accounts (
         id, actor_id, actor_type, bank_bin, bank_name, bank_short_name,
         account_number, account_name, qr_image_url, qr_template, is_default, status, verification_status,
         created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO UPDATE SET
         bank_bin = EXCLUDED.bank_bin, bank_name = EXCLUDED.bank_name, bank_short_name = EXCLUDED.bank_short_name,
         account_number = EXCLUDED.account_number, account_name = EXCLUDED.account_name,
         qr_image_url = EXCLUDED.qr_image_url, qr_template = EXCLUDED.qr_template,
         is_default = EXCLUDED.is_default, status = EXCLUDED.status,
         verification_status = EXCLUDED.verification_status, updated_at = EXCLUDED.updated_at`,
      [
        pa.id,
        pa.actor_id,
        pa.actor_type === "PERSONAL" ? "PERSONAL" : "ORGANIZATION",
        pa.bank_bin,
        pa.bank_name,
        pa.bank_short_name,
        pa.account_number,
        pa.account_name,
        (pa.qr_image_url as string) || null,
        pa.qr_template || "compact",
        Boolean(pa.is_default),
        pa.status || "ACTIVE",
        pa.verification_status || "UNVERIFIED",
        pa.created_at || new Date().toISOString(),
        pa.updated_at || new Date().toISOString(),
      ]
    );
  }

  for (const rawLedger of after.ledger || []) {
    if (isUnchangedItem(beforeLedger, (rawLedger as { id?: unknown }).id, rawLedger)) continue;
    const l = rawLedger as unknown as Record<string, unknown>;
    await client.query(
      `INSERT INTO ledger (
         id, organization_id, store_id, order_id, entry_type, direction, amount,
         payment_method, provider_reference, description, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO NOTHING`,
      [
        l.id,
        l.organization_id,
        l.store_id || null,
        l.order_id || (l.reference_type === "ORDER" ? l.reference_id : null) || null,
        l.entry_type,
        l.direction,
        Math.max(0, Math.trunc(Number(l.amount ?? 0))),
        l.payment_method || null,
        l.provider_reference || null,
        l.description || "",
        l.created_at || new Date().toISOString(),
      ]
    );
  }

  for (const rawExp of after.expenses || []) {
    if (isUnchangedItem(beforeExpenses, (rawExp as { id?: unknown }).id, rawExp)) continue;
    const exp = rawExp as unknown as Record<string, unknown>;
    await client.query(
      `INSERT INTO expenses (
         id, organization_id, store_id, category, amount, description, expense_date, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        exp.id,
        exp.organization_id,
        exp.store_id || null,
        exp.category || "OTHER",
        Math.max(0, Math.trunc(Number(exp.amount ?? 0))),
        exp.description || "",
        exp.expense_date || new Date().toISOString(),
        exp.created_at || new Date().toISOString(),
        exp.updated_at || new Date().toISOString(),
      ]
    );
  }

  for (const mv of after.inventoryMovements || []) {
    if (isUnchangedItem(beforeMovements, mv.id, mv)) continue;
    const { quantity, availableAfter } = validateMovementStockInvariant(
      mv as unknown as Record<string, unknown>
    );
    const resolvedStoreId =
      mv.store_id ||
      after.products?.find((p) => p.id === mv.product_id)?.store_id ||
      after.stores?.[0]?.id ||
      "";
    const resolvedWarehouseId =
      mv.warehouse_id && mv.warehouse_id !== "warehouse_local_default"
        ? mv.warehouse_id
        : null;
    await client.query(
      `INSERT INTO inventory_movements (
         id, warehouse_id, store_id, product_id, variant_id, movement_type,
         quantity_delta, balance_after, reference_type, reference_id, note, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO NOTHING`,
      [
        mv.id,
        resolvedWarehouseId,
        resolvedStoreId,
        mv.product_id || "",
        mv.product_variant_id || "",
        mv.movement_type,
        quantity,
        availableAfter,
        mv.reference_type || null,
        mv.reference_id || null,
        mv.business_event_key || null,
        mv.created_at || new Date().toISOString(),
      ]
    );
  }

  for (const rawReq of after.requests || []) {
    if (isUnchangedItem(beforeRequests, (rawReq as { id?: unknown }).id, rawReq)) continue;
    const reqRow = rawReq as unknown as Record<string, unknown>;
    const meta = (reqRow.metadata as Record<string, unknown>) || {};
    const buyerActorId = String(
      reqRow.buyer_actor_id || meta.buyer_actor_id || meta.buyer_guest_scope_id || "guest:public"
    );
    const buyerUserId =
      typeof reqRow.buyer_user_id === "string" && reqRow.buyer_user_id
        ? reqRow.buyer_user_id
        : null;
    await client.query(
      `INSERT INTO requests (
         id, buyer_actor_id, buyer_user_id, request_code, request_type, title, description,
         status, visibility, items, attachments, metadata, expires_at, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         items = EXCLUDED.items,
         attachments = EXCLUDED.attachments,
         metadata = EXCLUDED.metadata,
         updated_at = EXCLUDED.updated_at`,
      [
        reqRow.id,
        buyerActorId,
        buyerUserId,
        reqRow.request_number || reqRow.request_code || reqRow.id,
        reqRow.request_type || "RFQ",
        reqRow.title || "",
        reqRow.description || "",
        reqRow.status || "OPEN",
        reqRow.visibility || "PUBLIC_LINK",
        JSON.stringify(reqRow.items || []),
        JSON.stringify(reqRow.attachments || []),
        JSON.stringify({
          ...meta,
          ...(reqRow.slug ? { slug: reqRow.slug } : {}),
          ...(reqRow.buyer_name ? { buyer_name: reqRow.buyer_name } : {}),
          ...(reqRow.buyer_phone ? { buyer_phone: reqRow.buyer_phone } : {}),
          ...(reqRow.buyer_email ? { buyer_email: reqRow.buyer_email } : {}),
          ...(reqRow.target_budget !== undefined ? { target_budget: reqRow.target_budget } : {}),
        }),
        reqRow.quotation_deadline || null,
        reqRow.created_at || new Date().toISOString(),
        reqRow.updated_at || new Date().toISOString(),
      ]
    );
  }

  for (const rawRev of after.reviews || []) {
    if (isUnchangedItem(beforeReviews, (rawRev as { id?: unknown }).id, rawRev)) continue;
    const rev = rawRev as unknown as Record<string, unknown>;
    const orderId = String(rev.order_id || rev.transaction_id || "");
    const storeId = String(
      rev.store_id ||
        after.orders?.find((o) => o.id === orderId)?.store_id ||
        after.stores?.find(
          (s) =>
            s.id === rev.reviewee_actor_id ||
            s.owner_actor_id === rev.reviewee_actor_id ||
            s.organization_id === rev.reviewee_actor_id
        )?.id ||
        ""
    );
    if (!orderId || !storeId) continue;

    const rawStatus = String(rev.status || "PUBLISHED");
    const dbStatus = rawStatus === "PUBLISHED" || rawStatus === "REMOVED" ? rawStatus : "HIDDEN";
    const rating = Math.min(5, Math.max(1, Math.round(Number(rev.overall_rating ?? rev.rating ?? 5))));
    const reviewerName = String(rev.reviewer_name || "Khách hàng");
    const metadata = { ...rev, app_status: rawStatus };

    await client.query(
      `INSERT INTO reviews (
         id, order_id, store_id, reviewer_name, rating, comment, status, metadata, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
       ON CONFLICT (id) DO UPDATE SET
         reviewer_name = EXCLUDED.reviewer_name,
         rating = EXCLUDED.rating,
         comment = EXCLUDED.comment,
         status = EXCLUDED.status,
         metadata = EXCLUDED.metadata,
         updated_at = EXCLUDED.updated_at`,
      [
        rev.id,
        orderId,
        storeId,
        reviewerName,
        rating,
        String(rev.comment || ""),
        dbStatus,
        JSON.stringify(metadata),
        rev.created_at || new Date().toISOString(),
        rev.updated_at || new Date().toISOString(),
      ]
    );
  }

  const validStoreIds = new Set((after.stores || []).map((s) => s.id));
  for (const rawAsset of after.mediaAssets || []) {
    if (isUnchangedItem(beforeMediaAssets, (rawAsset as { id?: unknown }).id, rawAsset)) continue;
    const asset = rawAsset as unknown as Record<string, unknown>;
    const candidateStoreId =
      typeof asset.store_id === "string" && validStoreIds.has(asset.store_id)
        ? asset.store_id
        : asset.owner_type === "STORE" &&
            typeof asset.owner_id === "string" &&
            validStoreIds.has(asset.owner_id)
          ? asset.owner_id
          : null;
    await client.query(
      `INSERT INTO media_assets (
         id, owner_user_id, actor_id, store_id, product_id, order_id, visibility,
         storage_bucket, storage_path, mime_type, byte_size, sha256_hex, original_filename, status, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO NOTHING`,
      [
        asset.id,
        (asset.uploaded_by_user_id as string) || (asset.owner_user_id as string) || null,
        (asset.actor_id as string) || (asset.organization_id as string) || (asset.owner_id as string) || "org_default",
        candidateStoreId,
        asset.owner_type === "PRODUCT" ? (asset.owner_id as string) || null : (asset.product_id as string) || null,
        asset.owner_type === "ORDER" ? (asset.owner_id as string) || null : (asset.order_id as string) || null,
        asset.visibility === "PUBLIC" || asset.visibility === "PUBLIC_STOREFRONT"
          ? "PUBLIC_STOREFRONT"
          : asset.visibility === "TRANSACTION_EVIDENCE" || asset.visibility === "PRIVATE_INTERNAL"
          ? "PRIVATE_INTERNAL"
          : "PRIVATE_ORDER_QR",
        (asset.storage_bucket as string) || (asset.bucket as string) || "hinex-private",
        (asset.storage_path as string) || (asset.object_key as string) || "",
        (asset.mime_type as string) || "image/png",
        Math.max(0, Math.trunc(Number(asset.byte_size ?? asset.file_size ?? 0))),
        (asset.sha256_hex as string) || (asset.sha256_hash as string) || "sha256-local",
        (asset.original_filename as string) || (asset.original_file_name as string) || null,
        (asset.status as string) || "ACTIVE",
        (asset.created_at as string) || new Date().toISOString(),
      ]
    );
  }

  for (const [k, v] of Object.entries(after.idempotency_records || {})) {
    if (beforeIdem && k in beforeIdem && JSON.stringify(beforeIdem[k]) === JSON.stringify(v)) continue;
    const rec = v as Record<string, unknown>;
    const actorScope = String(rec.actor_scope || "global");
    const opType = String(rec.operation_type || "COMMAND");
    const reqHash = String(rec.request_hash || stableHash(rec));
    await client.query(
      `INSERT INTO idempotency_records (
         id, actor_scope, operation_type, idempotency_key, request_hash, response_status, response_payload
       ) VALUES ($1,$2,$3,$4,$5,200,$6::jsonb)
       ON CONFLICT (actor_scope, idempotency_key) DO NOTHING`,
      [`idem_${stableHash([actorScope, k]).slice(0, 24)}`, actorScope, opType, k, reqHash, JSON.stringify(rec)]
    );
  }

  const afterRec = after as unknown as Record<string, unknown>;
  await client.query(
    `INSERT INTO hinex_server_meta (key, revision, payload, updated_at)
     VALUES ('core_db', $1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET revision = EXCLUDED.revision, payload = EXCLUDED.payload, updated_at = NOW()`,
    [
      after.revision ?? 0,
      JSON.stringify({
        local_fixture_id: after.local_fixture_id,
        shippingMethods: afterRec.shippingMethods || [],
        shippingZones: afterRec.shippingZones || [],
      }),
    ]
  );
}

type GuardedPoolClient = pg.PoolClient & {
  __hinexErrHandler?: (err: Error) => void;
  __hinexHadError?: boolean;
};

export async function connectWithRetry(pool: pg.Pool): Promise<pg.PoolClient> {
  const attachErrorGuard = async (): Promise<pg.PoolClient> => {
    const client = (await pool.connect()) as GuardedPoolClient;
    client.__hinexHadError = false;
    if (typeof client.on === "function") {
      const onError = () => {
        client.__hinexHadError = true;
      };
      client.__hinexErrHandler = onError;
      client.on("error", onError);
    }
    return client;
  };
  try {
    return await attachErrorGuard();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/terminated|reset|ECONNRESET|closed|timeout/i.test(msg)) {
      return await attachErrorGuard();
    }
    throw err;
  }
}

export function releasePgClient(client: pg.PoolClient, err?: unknown): void {
  const guarded = client as GuardedPoolClient;
  if (guarded.__hinexErrHandler && typeof guarded.removeListener === "function") {
    guarded.removeListener("error", guarded.__hinexErrHandler);
    guarded.__hinexErrHandler = undefined;
  }
  const msg = err instanceof Error ? err.message : "";
  const shouldDestroy =
    Boolean(guarded.__hinexHadError) ||
    /terminated|reset|ECONNRESET|closed|not queryable|timeout/i.test(msg);
  try {
    client.release(shouldDestroy);
  } catch {
    // ignore release errors on already-destroyed client
  }
}

export async function runPgDbTransaction<T>(
  normalizeFn: (db: Partial<ServerDatabase>) => ServerDatabase,
  mutate: (db: ServerDatabase) => T,
  pool: pg.Pool = assertPostgresConfigured(),
  options?: { storeSyncScopeActorId?: string; catalogScope?: { actorId: string; scopeId: string } }
): Promise<{ result: T; revision: number }> {
  const client = await connectWithRetry(pool);
  let txError: unknown;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '15000'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '45000'");
    await client.query("SELECT pg_advisory_xact_lock(918273645)");
    const sqlClient = client as unknown as SqlTxClient;
    const draft = await loadServerDbFromPg(sqlClient, normalizeFn, options);
    const before = structuredClone(draft);
    const result = mutate(draft);
    draft.revision = (draft.revision ?? 0) + 1;
    draft.last_updated_at = new Date().toISOString();
    await persistServerDbDiffToPg(sqlClient, draft, before);
    await client.query("COMMIT");
    return { result, revision: draft.revision };
  } catch (err) {
    txError = err;
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    releasePgClient(client, txError);
  }
}

/**
 * PostgreSQL order creation path preserving 100% of `createOfferOrder` business rules
 * while locking relevant `products` rows via `SELECT ... FOR UPDATE`.
 */
export async function createOfferOrderPg<TActor, TInput, TOrder>(
  normalizeFn: (db: Partial<ServerDatabase>) => ServerDatabase,
  createOfferOrderFn: (db: ServerDatabase, actor: TActor, input: TInput) => TOrder,
  actor: TActor,
  input: TInput,
  pool: pg.Pool = assertPostgresConfigured()
): Promise<{ order: TOrder; revision: number }> {
  const client = await connectWithRetry(pool);
  let txError: unknown;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '15000'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '45000'");
    await client.query("SELECT pg_advisory_xact_lock(918273645)");
    const sqlClient = client as unknown as SqlTxClient;

    // Lock product rows first via FOR UPDATE when offer/items target tracked products
    const rawInput = input as Record<string, unknown> | null;
    const storeId = typeof rawInput?.store_id === "string" ? rawInput.store_id : null;
    if (storeId) {
      await sqlClient.query(
        `SELECT id FROM products WHERE store_id = $1 ORDER BY id FOR UPDATE`,
        [storeId]
      );
    }

    const draft = await loadServerDbFromPg(sqlClient, normalizeFn);
    const before = structuredClone(draft);
    const order = createOfferOrderFn(draft, actor, input);
    draft.revision = (draft.revision ?? 0) + 1;
    draft.last_updated_at = new Date().toISOString();
    await persistServerDbDiffToPg(sqlClient, draft, before);
    await client.query("COMMIT");
    return { order, revision: draft.revision };
  } catch (err) {
    txError = err;
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    releasePgClient(client, txError);
  }
}
