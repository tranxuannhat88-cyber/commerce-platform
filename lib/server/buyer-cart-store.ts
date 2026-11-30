import crypto from "node:crypto";
import { isPostgresDriverEnabled } from "./pg-pool.ts";
import { assertPostgresConfigured } from "./pg-db-adapter.ts";
import { ServerDbManager } from "./db.ts";
import {
  hydrateBuyerCartLines,
  normalizeBuyerCartLines,
  type BuyerCartLine,
  type BuyerCartRecord,
  type HydratedBuyerCartItem,
} from "./buyer-cart-helpers.ts";

export type { BuyerCartLine, BuyerCartRecord, HydratedBuyerCartItem };

function normalizeLines(rawItems: unknown): BuyerCartLine[] {
  return normalizeBuyerCartLines(rawItems);
}

function hydrateCartLines(
  lines: BuyerCartLine[],
  db: ReturnType<typeof ServerDbManager.getDb>,
  storeId: string
): HydratedBuyerCartItem[] {
  return hydrateBuyerCartLines(lines, db, storeId);
}

async function resolveStoreBySlugOrId(storeSlugOrId: string) {
  const clean = storeSlugOrId.trim().toLowerCase();
  const db = await ServerDbManager.getStoreCatalogDbAsync(storeSlugOrId);
  const store = (db.stores || []).find(
    (s) => s.slug?.trim().toLowerCase() === clean || s.id === storeSlugOrId.trim()
  );
  return { db, store: store || null };
}

export interface BuyerCartStoreGroup {
  store_id: string;
  store_slug: string;
  store_name: string;
  items: HydratedBuyerCartItem[];
  updated_at: string | null;
}

export async function getBuyerCartForStore(
  userId: string,
  storeSlugOrId: string
): Promise<BuyerCartStoreGroup> {
  const { db, store } = await resolveStoreBySlugOrId(storeSlugOrId);
  if (!store) {
    throw new Error("STORE_NOT_FOUND");
  }

  let lines: BuyerCartLine[] = [];
  let updatedAt: string | null = null;

  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    const res = await pool.query(
      `SELECT items, updated_at::text FROM buyer_carts WHERE user_id = $1 AND store_id = $2 LIMIT 1`,
      [userId, store.id]
    );
    if (res.rows[0]) {
      lines = normalizeLines(res.rows[0].items);
      updatedAt = res.rows[0].updated_at || null;
    }
  } else {
    const found = (db.buyerCarts || []).find(
      (c) => c.user_id === userId && c.store_id === store.id
    );
    if (found) {
      lines = normalizeLines(found.items);
      updatedAt = found.updated_at || null;
    }
  }

  return {
    store_id: store.id,
    store_slug: store.slug,
    store_name: store.store_name || store.slug,
    items: hydrateCartLines(lines, db, store.id),
    updated_at: updatedAt,
  };
}

export async function getAllBuyerCartsForUser(userId: string): Promise<BuyerCartStoreGroup[]> {
  const groups: BuyerCartStoreGroup[] = [];
  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    const res = await pool.query<{ store_id: string; items: unknown; updated_at: string | null }>(
      `SELECT store_id, items, updated_at::text FROM buyer_carts WHERE user_id = $1 ORDER BY updated_at DESC`,
      [userId]
    );
    for (const row of res.rows) {
      const lines = normalizeLines(row.items);
      if (lines.length === 0) continue;
      const { db, store } = await resolveStoreBySlugOrId(String(row.store_id));
      if (!store) continue;
      groups.push({
        store_id: store.id,
        store_slug: store.slug,
        store_name: store.store_name || store.slug,
        items: hydrateCartLines(lines, db, store.id),
        updated_at: row.updated_at || null,
      });
    }
    return groups;
  }

  const db = await ServerDbManager.getDbAsync();
  const userCarts = (db.buyerCarts || []).filter((c) => c.user_id === userId);
  for (const row of userCarts) {
    const lines = normalizeLines(row.items);
    if (lines.length === 0) continue;
    const store = (db.stores || []).find((s) => s.id === row.store_id);
    if (!store) continue;
    groups.push({
      store_id: store.id,
      store_slug: store.slug,
      store_name: store.store_name || store.slug,
      items: hydrateCartLines(lines, db, store.id),
      updated_at: row.updated_at || null,
    });
  }
  return groups;
}

export async function saveBuyerCartForStore(
  userId: string,
  storeSlugOrId: string,
  rawItems: unknown
): Promise<BuyerCartStoreGroup> {
  const { db, store } = await resolveStoreBySlugOrId(storeSlugOrId);
  if (!store) {
    throw new Error("STORE_NOT_FOUND");
  }
  const lines = normalizeLines(rawItems);
  const nowIso = new Date().toISOString();

  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    await pool.query(
      `INSERT INTO buyer_carts (id, user_id, store_id, items, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (user_id, store_id) DO UPDATE SET
         items = EXCLUDED.items,
         updated_at = EXCLUDED.updated_at`,
      [
        `bcart_${crypto.randomUUID()}`,
        userId,
        store.id,
        JSON.stringify(lines),
        nowIso,
      ]
    );
  } else {
    ServerDbManager.runTransaction((txDb) => {
      if (!txDb.buyerCarts) txDb.buyerCarts = [];
      const idx = txDb.buyerCarts.findIndex(
        (c) => c.user_id === userId && c.store_id === store.id
      );
      const nextRec: BuyerCartRecord = {
        id: idx >= 0 ? txDb.buyerCarts[idx].id : `bcart_${crypto.randomUUID()}`,
        user_id: userId,
        store_id: store.id,
        items: lines,
        updated_at: nowIso,
      };
      if (idx >= 0) txDb.buyerCarts[idx] = nextRec;
      else txDb.buyerCarts.push(nextRec);
      return nextRec;
    });
  }

  return {
    store_id: store.id,
    store_slug: store.slug,
    store_name: store.store_name || store.slug,
    items: hydrateCartLines(lines, db, store.id),
    updated_at: nowIso,
  };
}

export async function addBuyerCartLineForStore(
  userId: string,
  storeSlugOrId: string,
  lineInput: { offer_id: string; offer_item_id?: string; variant_id?: string; quantity?: number }
) {
  const current = await getBuyerCartForStore(userId, storeSlugOrId);
  const qty = Number.isSafeInteger(lineInput.quantity) && (lineInput.quantity as number) > 0
    ? (lineInput.quantity as number)
    : 1;
  const currentLines: BuyerCartLine[] = current.items.map((it) => ({
    offer_id: it.offer.id,
    ...(it.variant?.id ? { variant_id: it.variant.id } : {}),
    quantity: it.quantity,
  }));
  currentLines.push({
    offer_id: lineInput.offer_id,
    ...(lineInput.offer_item_id ? { offer_item_id: lineInput.offer_item_id } : {}),
    ...(lineInput.variant_id ? { variant_id: lineInput.variant_id } : {}),
    quantity: qty,
  });
  return saveBuyerCartForStore(userId, storeSlugOrId, currentLines);
}

export async function clearBuyerCartForStore(userId: string, storeSlugOrId: string): Promise<void> {
  const { store } = await resolveStoreBySlugOrId(storeSlugOrId);
  if (!store) return;

  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    await pool.query(`DELETE FROM buyer_carts WHERE user_id = $1 AND store_id = $2`, [
      userId,
      store.id,
    ]);
  } else {
    ServerDbManager.runTransaction((txDb) => {
      txDb.buyerCarts = (txDb.buyerCarts || []).filter(
        (c) => !(c.user_id === userId && c.store_id === store.id)
      );
      return true;
    });
  }
}

export async function removeBuyerCartLinesForStore(
  userId: string,
  storeSlugOrId: string,
  orderedLines: Array<{ offer_id?: string; variant_id?: string }>
): Promise<void> {
  if (!orderedLines || orderedLines.length === 0) return;
  const { db, store } = await resolveStoreBySlugOrId(storeSlugOrId);
  if (!store) return;

  const orderedSet = new Set(
    orderedLines
      .filter((l) => typeof l.offer_id === "string" && l.offer_id.trim())
      .map((l) => `${l.offer_id!.trim()}::${(l.variant_id || "").trim()}`)
  );
  if (orderedSet.size === 0) return;

  let lines: BuyerCartLine[] = [];
  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    const res = await pool.query<{ items: unknown }>(
      `SELECT items FROM buyer_carts WHERE user_id = $1 AND store_id = $2 LIMIT 1`,
      [userId, store.id]
    );
    if (!res.rows[0]) return;
    lines = normalizeLines(res.rows[0].items);
  } else {
    const found = (db.buyerCarts || []).find(
      (c) => c.user_id === userId && c.store_id === store.id
    );
    if (!found) return;
    lines = normalizeLines(found.items);
  }

  const remaining = lines.filter(
    (l) => !orderedSet.has(`${l.offer_id}::${l.variant_id || ""}`)
  );
  if (remaining.length === lines.length) return;
  if (remaining.length === 0) {
    await clearBuyerCartForStore(userId, store.id);
    return;
  }

  const nowIso = new Date().toISOString();
  if (isPostgresDriverEnabled()) {
    const pool = assertPostgresConfigured();
    await pool.query(
      `UPDATE buyer_carts SET items = $3::jsonb, updated_at = $4 WHERE user_id = $1 AND store_id = $2`,
      [userId, store.id, JSON.stringify(remaining), nowIso]
    );
  } else {
    ServerDbManager.runTransaction((txDb) => {
      const idx = (txDb.buyerCarts || []).findIndex(
        (c) => c.user_id === userId && c.store_id === store.id
      );
      if (idx >= 0 && txDb.buyerCarts) {
        txDb.buyerCarts[idx] = { ...txDb.buyerCarts[idx], items: remaining, updated_at: nowIso };
      }
      return true;
    });
  }
}
