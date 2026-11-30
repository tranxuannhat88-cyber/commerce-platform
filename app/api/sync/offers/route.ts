import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import type { Offer } from "@/types";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { assertNoBillingPayloadTampering, BillingGuardError } from "@/lib/server/billing-guard";
import { assertCanonicalOfferMapping, canonicalOfferMapping, withAuthoritativeOfferAvailability } from "@/lib/server/offer-mapping";
import { CommandError } from "@/lib/server/order-commands";

const editableFields = [
  "name", "slug", "store_slug", "offer_structure", "short_description", "description", "price", "compare_at_price", "cost_price", "status", "visibility", "expires_at",
  "product_status", "low_stock_threshold", "out_of_stock_visibility", "category_id", "collection_id", "image_url", "gallery", "attachments",
  "attributes", "service_duration_minutes", "service_unit", "payment_settings", "payment_override", "fulfillment_override", "metadata",
  "is_combo", "combo_original_total", "combo_discount_percent", "combo_discount_mode",
] as const satisfies readonly (keyof Offer)[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function editableOfferFields(candidate: Record<string, unknown>) {
  return Object.fromEntries(editableFields.filter((field) => Object.hasOwn(candidate, field)).map((field) => [field, candidate[field]])) as Partial<Offer>;
}
function validNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function mergeEditableVariants(
  existingVariants: Offer["variants"],
  incomingVariants: unknown
): Offer["variants"] {
  if (!existingVariants?.length || !Array.isArray(incomingVariants)) return existingVariants;
  return existingVariants.map((variant, idx) => {
    const inc =
      incomingVariants.find((cand) => isRecord(cand) && cand.id === variant.id) ||
      (isRecord(incomingVariants[idx]) ? incomingVariants[idx] : undefined);
    if (!inc || !isRecord(inc)) return variant;
    if (inc.price !== undefined && !validNonNegativeInt(inc.price)) {
      throw new CommandError("INVALID_PAYLOAD", "Variant price must be a non-negative integer.", 400);
    }
    if (inc.compare_at_price !== undefined && inc.compare_at_price !== null && !validNonNegativeInt(inc.compare_at_price)) {
      throw new CommandError("INVALID_PAYLOAD", "Variant compare_at_price must be a non-negative integer.", 400);
    }
    return {
      ...variant,
      name: typeof inc.name === "string" && inc.name.trim() ? inc.name.trim() : variant.name,
      price: inc.price !== undefined ? inc.price : variant.price,
      ...(Object.hasOwn(inc, "compare_at_price")
        ? { compare_at_price: inc.compare_at_price === null ? undefined : (inc.compare_at_price as number | undefined) }
        : {}),
      ...(typeof inc.sku === "string" ? { sku: inc.sku } : {}),
      id: variant.id,
      product_variant_id: variant.product_variant_id,
    };
  });
}
function mergeEditableItems(
  existingItems: Offer["items"],
  incomingItems: unknown
): Offer["items"] {
  if (!existingItems?.length || !Array.isArray(incomingItems)) return existingItems;
  return existingItems.map((item, idx) => {
    const inc =
      incomingItems.find((cand) => isRecord(cand) && cand.id === item.id) ||
      (isRecord(incomingItems[idx]) ? incomingItems[idx] : undefined);
    if (!inc || !isRecord(inc)) return item;
    if (inc.price !== undefined && !validNonNegativeInt(inc.price)) {
      throw new CommandError("INVALID_PAYLOAD", "Item price must be a non-negative integer.", 400);
    }
    if (inc.compare_at_price !== undefined && inc.compare_at_price !== null && !validNonNegativeInt(inc.compare_at_price)) {
      throw new CommandError("INVALID_PAYLOAD", "Item compare_at_price must be a non-negative integer.", 400);
    }
    return {
      ...item,
      name: typeof inc.name === "string" && inc.name.trim() ? inc.name.trim() : item.name,
      price: inc.price !== undefined ? inc.price : item.price,
      ...(Object.hasOwn(inc, "compare_at_price")
        ? { compare_at_price: inc.compare_at_price === null ? undefined : (inc.compare_at_price as number | undefined) }
        : {}),
      ...(typeof inc.unit === "string" ? { unit: inc.unit } : {}),
      ...(typeof inc.category === "string" ? { category: inc.category } : {}),
      ...(typeof inc.description === "string" ? { description: inc.description } : {}),
      ...(Object.hasOwn(inc, "image_url") && (inc.image_url === undefined || typeof inc.image_url === "string")
        ? { image_url: inc.image_url }
        : {}),
      ...(Array.isArray(inc.gallery) ? { gallery: inc.gallery as string[] } : {}),
      ...(Array.isArray(inc.attachments) ? { attachments: inc.attachments as Offer["attachments"] } : {}),
      ...(inc.bundle_quantity !== undefined && Number.isSafeInteger(inc.bundle_quantity) && Number(inc.bundle_quantity) >= 1
        ? { bundle_quantity: Number(inc.bundle_quantity) }
        : {}),
      variants: mergeEditableVariants(item.variants, inc.variants),
      id: item.id,
      offer_type: item.offer_type,
      product_id: item.product_id,
      inventory_tracking: item.inventory_tracking,
    };
  });
}
function validOfferBase(value: Record<string, unknown>): value is Record<string, unknown> & Pick<Offer, "store_id" | "offer_type" | "name" | "slug" | "price" | "status" | "inventory_tracking"> & { id?: string } {
  return (value.id === undefined || typeof value.id === "string") && typeof value.store_id === "string" && typeof value.offer_type === "string" && typeof value.name === "string" && typeof value.slug === "string" && typeof value.price === "number" && Number.isFinite(value.price) && value.price >= 0 && typeof value.status === "string" && typeof value.inventory_tracking === "boolean";
}
function stableHash(value: unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function resolveUniqueOfferSlug(
  offers: Offer[],
  storeId: string,
  desiredSlug: string,
  excludeOfferId?: string
): string {
  const base = desiredSlug.trim().toLowerCase() || `offer-${Date.now().toString(36)}`;
  const taken = new Set(
    offers
      .filter((row) => row.store_id === storeId && row.id !== excludeOfferId)
      .map((row) => String(row.slug || "").trim().toLowerCase())
  );
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedActor = searchParams.get("actor_id");
    const actor = await authorizeApiActor(req, "seller", requestedActor);
    if (!actor.ok) {
      return NextResponse.json(
        { success: false, code: actor.error },
        { status: actor.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    const storeSlug = searchParams.get("store_slug");
    const offerSlug = searchParams.get("offer_slug");
    const db = storeSlug
      ? await ServerDbManager.getPublicStoreDbAsync(storeSlug)
      : await ServerDbManager.getScopedDbAsync(actor.actor_id);
    const ownedStores = db.stores.filter(
      (s) => s.owner_actor_id === actor.actor_id || s.organization_id === actor.actor_id
    );
    const ownedStoreIds = new Set(ownedStores.map((s) => s.id));
    const offers = db.offers.map((offer) => withAuthoritativeOfferAvailability(db, offer));

    if (offerSlug) {
      const trimmedOffer = offerSlug.trim();
      const cleanOfferSlug = trimmedOffer.toLowerCase();
      if (storeSlug) {
        const cleanStoreSlug = storeSlug.trim().toLowerCase();
        const store = db.stores.find((row) => row.slug?.trim().toLowerCase() === cleanStoreSlug);
        if (!store) {
          return NextResponse.json({ success: false, error: "Store not found" }, { status: 404 });
        }
        if (!ownedStoreIds.has(store.id)) {
          return NextResponse.json(
            { success: false, code: "OFFER_FORBIDDEN", error: "Offer is outside this seller scope." },
            { status: 403, headers: { "Cache-Control": "no-store" } }
          );
        }
        const offer = offers.find(
          (row) =>
            row.store_id === store.id &&
            (row.slug?.trim().toLowerCase() === cleanOfferSlug || row.id === trimmedOffer)
        );
        if (!offer) return NextResponse.json({ success: false, error: "Offer not found" }, { status: 404 });
        return NextResponse.json({ success: true, offer }, { headers: { "Cache-Control": "no-store" } });
      }

      const ownedOffer = offers.find(
        (row) =>
          row.store_id &&
          ownedStoreIds.has(row.store_id) &&
          (row.slug?.trim().toLowerCase() === cleanOfferSlug || row.id === trimmedOffer)
      );
      if (ownedOffer) {
        return NextResponse.json({ success: true, offer: ownedOffer }, { headers: { "Cache-Control": "no-store" } });
      }
      const existsElsewhere = offers.some(
        (row) => row.slug?.trim().toLowerCase() === cleanOfferSlug || row.id === trimmedOffer
      );
      if (existsElsewhere) {
        return NextResponse.json(
          { success: false, code: "OFFER_FORBIDDEN", error: "Offer is outside this seller scope." },
          { status: 403, headers: { "Cache-Control": "no-store" } }
        );
      }
      return NextResponse.json({ success: false, error: "Offer not found" }, { status: 404 });
    }

    if (storeSlug) {
      const cleanStoreSlug = storeSlug.trim().toLowerCase();
      const store = db.stores.find((row) => row.slug?.trim().toLowerCase() === cleanStoreSlug);
      if (!store) {
        return NextResponse.json({ success: false, error: "Store not found" }, { status: 404 });
      }
      if (!ownedStoreIds.has(store.id)) {
        return NextResponse.json(
          { success: false, code: "OFFER_FORBIDDEN", error: "Offer is outside this seller scope." },
          { status: 403, headers: { "Cache-Control": "no-store" } }
        );
      }
      const storeOffers = offers.filter((row) => row.store_id === store.id);
      return NextResponse.json({ success: true, offers: storeOffers }, { headers: { "Cache-Control": "no-store" } });
    }

    const ownedOffers = offers.filter((row) => row.store_id && ownedStoreIds.has(row.store_id));
    return NextResponse.json({ success: true, offers: ownedOffers }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    console.error("GET /api/sync/offers error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  try {
    if (!isRecord(body)) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
    assertNoBillingPayloadTampering(body, actor.user?.platform_role === "PLATFORM_ADMIN");
    const single = isRecord(body.offer) ? body.offer : null;
    const batch = Array.isArray(body.offers) ? body.offers : null;
    const incoming = single ? [single] : batch;
    const operationId = typeof body.client_operation_id === "string" && body.client_operation_id.length <= 160 ? body.client_operation_id : undefined;
    if (!incoming?.length || incoming.length > 100 || (operationId && incoming.length !== 1) || incoming.some((item) => !isRecord(item) || !validOfferBase(item) || (!item.id && !operationId))) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
    const { result: savedOffers, revision } = await ServerDbManager.runCatalogTransactionAsync(actor.actor_id, actor.scope_id, (db) => incoming.map((raw) => {
      if (!isRecord(raw) || !validOfferBase(raw)) throw new CommandError("INVALID_PAYLOAD", "Offer fields are invalid.", 400);
      const store = db.stores.find((row) => row.id === raw.store_id);
      if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) throw new CommandError("OFFER_FORBIDDEN", "Offer is outside this seller scope.", 403);
      const idemKey = operationId ? JSON.stringify([actor.scope_id, "OFFER_UPSERT", operationId]) : undefined;
      const requestHash = stableHash(raw);
      const prior = idemKey ? db.idempotency_records?.[idemKey] as Record<string, unknown> | undefined : undefined;
      if (prior) {
        if (prior.request_hash !== requestHash) throw new CommandError("ERR_IDEMPOTENCY_PAYLOAD_MISMATCH", "Offer operation key was reused with different fields.", 409);
        const saved = (prior.response_payload as { offer?: Offer } | undefined)?.offer;
        if (!saved) throw new CommandError("IDEMPOTENCY_RESOURCE_MISSING", "Saved offer response is unavailable.", 409);
        return saved;
      }
      const candidateId = typeof raw.id === "string" && raw.id ? raw.id : `offer_${operationId}`;
      const index = db.offers.findIndex((row) => row.id === candidateId);
      const existing = index >= 0 ? db.offers[index] : undefined;
      if (!validNonNegativeInt(raw.price)) {
        throw new CommandError("INVALID_PAYLOAD", "Offer price must be a non-negative integer.", 400);
      }
      if (Array.isArray(raw.items)) {
        for (const item of raw.items) {
          if (!isRecord(item) || !validNonNegativeInt(item.price)) {
            throw new CommandError("INVALID_PAYLOAD", "Item price must be a non-negative integer.", 400);
          }
          if (Array.isArray(item.variants) && item.variants.some((v) => !isRecord(v) || !validNonNegativeInt(v.price))) {
            throw new CommandError("INVALID_PAYLOAD", "Variant price must be a non-negative integer.", 400);
          }
        }
      }
      const nextVariants = Array.isArray(raw.variants)
        ? (raw.variants as Offer["variants"])
        : existing?.variants;
      const nextItems = Array.isArray(raw.items)
        ? (raw.items as Offer["items"])
        : existing?.items;
      const trimmedOfferName = String(raw.name || "").trim();
      const normalizedOfferName = trimmedOfferName.replace(/\s+/g, " ").toLowerCase();
      const duplicateOffer = db.offers.find(
        (row) =>
          row.store_id === store.id &&
          row.id !== existing?.id &&
          String(row.name || "").trim().replace(/\s+/g, " ").toLowerCase() === normalizedOfferName
      );
      if (duplicateOffer) {
        throw new CommandError(
          "OFFER_NAME_DUPLICATE",
          `Tên Offer "${trimmedOfferName}" đã tồn tại trong cửa hàng. Vui lòng đặt tên khác.`,
          409
        );
      }
      const resolvedSlug = resolveUniqueOfferSlug(db.offers, store.id, String(raw.slug), existing?.id);
      const nextOfferType = (raw.offer_type || existing?.offer_type) as Offer["offer_type"];
      const nextProductId = Object.hasOwn(raw, "product_id")
        ? (typeof raw.product_id === "string" && raw.product_id ? raw.product_id : undefined)
        : existing?.product_id;
      const nextInventoryTracking = Object.hasOwn(raw, "inventory_tracking")
        ? Boolean(raw.inventory_tracking)
        : (existing?.inventory_tracking ?? false);
      const candidate = {
        ...(existing || {}),
        ...editableOfferFields(raw),
        id: existing?.id || candidateId,
        store_id: existing?.store_id || store.id,
        store_slug: store.slug,
        organization_id: existing?.organization_id || store.organization_id || actor.actor_id,
        offer_type: nextOfferType,
        product_id: nextProductId,
        inventory_tracking: nextInventoryTracking,
        variants: nextVariants,
        items: nextItems,
        name: String(raw.name), slug: resolvedSlug, price: Number(raw.price), status: raw.status as Offer["status"],
        created_at: existing?.created_at || new Date().toISOString(), updated_at: new Date().toISOString(),
      } satisfies Offer;
      assertCanonicalOfferMapping(db, actor, candidate);
      if (candidate.is_combo === true) {
        if (!Array.isArray(candidate.items) || candidate.items.length < 2) {
          throw new CommandError("INVALID_COMBO_ITEMS", "Combo phải gồm ít nhất 2 sản phẩm/dịch vụ.", 400);
        }
        const originalTotal = candidate.items.reduce((sum, item) => {
          const perBundle = item.bundle_quantity ?? 1;
          if (!Number.isSafeInteger(perBundle) || perBundle < 1) {
            throw new CommandError("INVALID_COMBO_QUANTITY", "Số lượng mỗi sản phẩm trong Combo phải là số nguyên >= 1.", 400);
          }
          return sum + Number(item.price || 0) * perBundle;
        }, 0);
        const mode = candidate.combo_discount_mode || (candidate.price < originalTotal ? "FIXED_PRICE" : "NONE");
        if (mode !== "NONE" && originalTotal > 0 && candidate.price >= originalTotal) {
          throw new CommandError("INVALID_COMBO_DISCOUNT", "Giá Combo sau giảm bắt buộc phải nhỏ hơn tổng số tiền gốc.", 400);
        }
        if (candidate.price > originalTotal) {
          throw new CommandError("INVALID_COMBO_DISCOUNT", "Giá Combo không được vượt quá tổng số tiền gốc.", 400);
        }
        const pct = originalTotal > 0 && candidate.price < originalTotal
          ? Number((((originalTotal - candidate.price) / originalTotal) * 100).toFixed(1))
          : 0;
        candidate.combo_original_total = originalTotal;
        candidate.combo_discount_percent = pct;
        candidate.combo_discount_mode = mode;
        candidate.compare_at_price = pct > 0 ? originalTotal : undefined;
      }
      const saved = withAuthoritativeOfferAvailability(db, candidate);
      if (index >= 0) db.offers[index] = saved;
      else db.offers.unshift(saved);
      if (idemKey) {
        const now = new Date().toISOString();
        db.idempotency_records ||= {};
        db.idempotency_records[idemKey] = { scope_id: actor.scope_id, action_type: "OFFER_UPSERT", client_operation_id: operationId, request_hash: requestHash, status: "COMMITTED", resource_type: "OFFER", resource_id: saved.id, response_payload: { offer: saved }, created_at: now, updated_at: now };
      }
      return saved;
    }));
    return NextResponse.json({ success: true, count: savedOffers.length, offers: savedOffers, ...(single ? { offer: savedOffers[0] } : {}), revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof BillingGuardError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    const pgErr = err as { code?: string; constraint?: string } | null;
    if (pgErr?.code === "23505" && pgErr?.constraint === "offers_store_id_slug_key") {
      return NextResponse.json(
        { success: false, code: "OFFER_SLUG_CONFLICT", error: "Đường dẫn (slug) của Offer này đã tồn tại trong cửa hàng. Vui lòng thử lại." },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("POST /api/sync/offers transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return NextResponse.json({ success: false, error: "Missing offer ID" }, { status: 400 });
    const { result: deleted, revision } = await ServerDbManager.runCatalogTransactionAsync(actor.actor_id, actor.scope_id, (db) => {
      const target = db.offers.find((row) => row.id === id || row.slug === id);
      if (!target) return false;
      const store = db.stores.find((row) => row.id === target.store_id);
      if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) throw new CommandError("OFFER_FORBIDDEN", "Offer is outside this seller scope.", 403);
      db.offers = db.offers.filter((row) => row.id !== target.id);
      return true;
    });
    return NextResponse.json({ success: deleted, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code }, { status: err.status });
    console.error("DELETE /api/sync/offers transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500 });
  }
}
