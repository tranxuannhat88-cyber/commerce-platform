import { randomUUID, createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import type { OfferAttachment, Product, ProductStatus, ProductVariant } from "@/types";
import { VALID_PRODUCT_STATUSES } from "@/lib/server/order-engine";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError } from "@/lib/server/order-commands";
import { PostgresDriverError } from "@/lib/server/pg-db-adapter";

type ProductAttachmentInput = {
  id?: string;
  name: string;
  file_url: string;
  file_type?: string;
  file_size?: string;
};

type ProductInput = {
  client_operation_id: string;
  product_id?: string;
  store_id: string;
  name: string;
  price: number;
  compare_at_price?: number;
  cost_price?: number;
  unit?: string;
  category?: string;
  description?: string;
  image_url?: string;
  gallery?: string[];
  attachments?: ProductAttachmentInput[];
  product_status?: ProductStatus;
  variants?: Array<{ product_variant_id?: string; name: string; price: number; compare_at_price?: number; cost_price?: number; sku?: string; attributes?: Record<string, string> }>;
};
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function parseInput(value: unknown): ProductInput | null {
  if (!isRecord(value) || typeof value.client_operation_id !== "string" || !value.client_operation_id || value.client_operation_id.length > 160 || typeof value.store_id !== "string" || typeof value.name !== "string" || !value.name.trim() || !Number.isSafeInteger(value.price) || (value.price as number) < 0) return null;
  if (value.product_id !== undefined && typeof value.product_id !== "string") return null;
  if (value.compare_at_price !== undefined && (!Number.isSafeInteger(value.compare_at_price) || (value.compare_at_price as number) < 0)) return null;
  if (value.cost_price !== undefined && (!Number.isSafeInteger(value.cost_price) || (value.cost_price as number) < 0)) return null;
  for (const key of ["unit", "category", "description", "image_url"] as const) if (value[key] !== undefined && typeof value[key] !== "string") return null;
  if (value.gallery !== undefined && (!Array.isArray(value.gallery) || value.gallery.some((item) => typeof item !== "string"))) return null;
  let attachments: ProductAttachmentInput[] | undefined;
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments)) return null;
    attachments = [];
    for (const candidate of value.attachments) {
      if (!isRecord(candidate)) return null;
      const resolvedUrl =
        typeof candidate.file_url === "string"
          ? candidate.file_url
          : typeof candidate.url === "string"
          ? candidate.url
          : null;
      if (
        typeof candidate.name !== "string" ||
        !candidate.name.trim() ||
        resolvedUrl === null ||
        !resolvedUrl.trim() ||
        (candidate.id !== undefined && typeof candidate.id !== "string") ||
        (candidate.file_type !== undefined && typeof candidate.file_type !== "string") ||
        (candidate.file_size !== undefined &&
          typeof candidate.file_size !== "string" &&
          (typeof candidate.file_size !== "number" || !Number.isFinite(candidate.file_size) || candidate.file_size < 0))
      ) {
        return null;
      }
      attachments.push({
        id: typeof candidate.id === "string" && candidate.id.trim() ? candidate.id.trim() : undefined,
        name: candidate.name.trim(),
        file_url: resolvedUrl.trim(),
        ...(candidate.file_type !== undefined ? { file_type: candidate.file_type } : {}),
        ...(candidate.file_size !== undefined
          ? { file_size: typeof candidate.file_size === "number" ? `${candidate.file_size}` : candidate.file_size }
          : {}),
      });
    }
  }
  if (value.product_status !== undefined && (typeof value.product_status !== "string" || !VALID_PRODUCT_STATUSES.includes(value.product_status as ProductStatus))) return null;
  if (value.variants !== undefined) {
    if (!Array.isArray(value.variants)) return null;
    const invalidVariant = value.variants.some((candidate) => {
      if (!isRecord(candidate)) return true;
      return typeof candidate.name !== "string" || !candidate.name.trim() || !Number.isSafeInteger(candidate.price) || (candidate.price as number) < 0
        || (candidate.compare_at_price !== undefined && (!Number.isSafeInteger(candidate.compare_at_price) || (candidate.compare_at_price as number) < 0))
        || (candidate.cost_price !== undefined && (!Number.isSafeInteger(candidate.cost_price) || (candidate.cost_price as number) < 0))
        || (candidate.product_variant_id !== undefined && typeof candidate.product_variant_id !== "string")
        || (candidate.sku !== undefined && typeof candidate.sku !== "string")
        || (candidate.attributes !== undefined && (!isRecord(candidate.attributes) || Object.values(candidate.attributes).some((item) => typeof item !== "string")));
    });
    if (invalidVariant) return null;
  }
  const variants = value.variants as ProductInput["variants"];
  if (variants && new Set(variants.map((v) => v.product_variant_id).filter(Boolean)).size !== variants.filter((v) => v.product_variant_id).length) return null;
  return {
    client_operation_id: value.client_operation_id, product_id: value.product_id as string | undefined, store_id: value.store_id,
    name: value.name.trim(), price: value.price as number, compare_at_price: value.compare_at_price as number | undefined,
    cost_price: value.cost_price as number | undefined,
    unit: value.unit as string | undefined, category: value.category as string | undefined,
    description: value.description as string | undefined, image_url: value.image_url as string | undefined,
    gallery: value.gallery as string[] | undefined,
    attachments,
    product_status: value.product_status as ProductStatus | undefined,
    variants: variants?.map((variant) => ({ product_variant_id: variant.product_variant_id, name: variant.name.trim(), price: variant.price, compare_at_price: variant.compare_at_price, cost_price: variant.cost_price, sku: variant.sku, attributes: variant.attributes })),
  };
}
function stableHash(value: unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  if (!isRecord(body)) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  const productBody = isRecord(body.product) ? { ...body.product, client_operation_id: body.client_operation_id ?? body.product.client_operation_id } : body;
  const input = parseInput(productBody);
  if (!input) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  try {
    const { result, revision } = await ServerDbManager.runCatalogTransactionAsync(actor.actor_id, actor.scope_id, (db) => {
      const key = JSON.stringify([actor.scope_id, "PRODUCT_UPSERT", input.client_operation_id]);
      const hash = stableHash({ ...input, client_operation_id: undefined });
      const prior = db.idempotency_records?.[key];
      if (prior) {
        const record = prior as Record<string, unknown>;
        if (record.request_hash !== hash) throw new CommandError("ERR_IDEMPOTENCY_PAYLOAD_MISMATCH", "Product operation key was reused with different fields.", 409);
        const saved = (record.response_payload as { product?: Product } | undefined)?.product;
        if (!saved) throw new CommandError("IDEMPOTENCY_RESOURCE_MISSING", "Saved product response is unavailable.", 409);
        return saved;
      }
      const store = db.stores.find((row) => row.id === input.store_id && (row.owner_actor_id === actor.actor_id || row.organization_id === actor.actor_id));
      if (!store) throw new CommandError("STORE_FORBIDDEN", "Product store is outside this seller scope.", 403);
      const existing = input.product_id ? db.products.find((row) => row.id === input.product_id) : undefined;
      if (input.product_id && !existing) throw new CommandError("PRODUCT_NOT_FOUND", "Canonical product was not found.", 404);
      if (existing && (existing.store_id !== store.id || existing.organization_id !== (store.organization_id || store.owner_actor_id))) throw new CommandError("PRODUCT_FORBIDDEN", "Canonical product is outside this seller scope.", 403);
      const trimmedProductName = input.name.trim();
      const normalizedProductName = trimmedProductName.replace(/\s+/g, " ").toLowerCase();
      const duplicateProduct = db.products.find(
        (row) =>
          row.store_id === store.id &&
          row.id !== existing?.id &&
          String(row.name || "").trim().replace(/\s+/g, " ").toLowerCase() === normalizedProductName
      );
      if (duplicateProduct) {
        throw new CommandError(
          "PRODUCT_NAME_DUPLICATE",
          `Sản phẩm "${trimmedProductName}" đã tồn tại trong Thư viện. Vui lòng chọn từ Thư viện hoặc đặt tên khác.`,
          409
        );
      }
      if (!existing && input.variants?.some((variant) => variant.product_variant_id)) throw new CommandError("UNKNOWN_PRODUCT_VARIANT", "New product variants receive server-generated IDs.", 409);
      if (existing && typeof input.variants !== "undefined") {
        const currentVariants = existing.variants || [];
        const incomingIds = new Set(input.variants.map((variant) => variant.product_variant_id).filter((id): id is string => Boolean(id)));
        const removed = currentVariants.filter((variant) => !incomingIds.has(variant.id));
        const referenced = db.offers.some((offer) => offer.store_id === store.id && ((offer.variants || []).some((variant) => removed.some((old) => old.id === variant.product_variant_id)) || offer.items?.some((item) => item.product_id === existing.id && (item.variants || []).some((variant) => removed.some((old) => old.id === variant.product_variant_id)) ))) || db.orders.some((order) => order.store_id === store.id && order.items?.some((item) => removed.some((old) => old.id === item.metadata?.product_variant_id)));
        if (removed.some((variant) => (variant.on_hand_quantity || 0) > 0 || (variant.reserved_quantity || 0) > 0) || referenced) throw new CommandError("PRODUCT_VARIANT_IN_USE", "A stocked or linked product variant cannot be removed.", 409);
        if (Boolean(currentVariants.length) !== Boolean(input.variants.length)) throw new CommandError("PRODUCT_VARIANT_STRUCTURE_IMMUTABLE", "A product cannot switch between simple and variant structure.", 409);
        if (input.variants.some((variant) => variant.product_variant_id && !currentVariants.some((current) => current.id === variant.product_variant_id))) throw new CommandError("UNKNOWN_PRODUCT_VARIANT", "Variant ID is not part of this canonical product.", 409);
        if (currentVariants.length && (input.variants.length !== currentVariants.length || currentVariants.some((current) => !incomingIds.has(current.id)))) throw new CommandError("PRODUCT_VARIANT_STRUCTURE_IMMUTABLE", "Existing canonical variants cannot be added or removed through product edit.", 409);
      }
      const now = new Date().toISOString();
      const warehouse = existing?.warehouse_id || "warehouse_local_default";
      const variants: ProductVariant[] | undefined = input.variants?.length ? input.variants.map((variant) => {
        const current = existing?.variants?.find((item) => item.id === variant.product_variant_id);
        return {
          id: current?.id || `pvar_${randomUUID()}`,
          product_variant_id: undefined,
          name: variant.name.trim(), price: variant.price, compare_at_price: variant.compare_at_price,
          cost_price: variant.cost_price !== undefined ? variant.cost_price : current?.cost_price,
          sku: variant.sku, attributes: variant.attributes,
          inventory_tracking: existing?.inventory_tracking ?? true,
          on_hand_quantity: current?.on_hand_quantity ?? 0, reserved_quantity: current?.reserved_quantity ?? 0,
          available_quantity: (current?.on_hand_quantity ?? 0) - (current?.reserved_quantity ?? 0), created_at: current?.created_at || now,
        };
      }) : undefined;
      const onHand = variants ? variants.reduce((sum, variant) => sum + (variant.on_hand_quantity || 0), 0) : existing?.on_hand_quantity ?? 0;
      const reserved = variants ? variants.reduce((sum, variant) => sum + (variant.reserved_quantity || 0), 0) : existing?.reserved_quantity ?? 0;
      if (variants && variants.some((variant) => !Number.isSafeInteger(variant.on_hand_quantity) || !Number.isSafeInteger(variant.reserved_quantity) || (variant.on_hand_quantity ?? -1) < 0 || (variant.reserved_quantity ?? -1) < 0 || (variant.reserved_quantity ?? 0) > (variant.on_hand_quantity ?? 0))) throw new CommandError("INVALID_STOCK_INVARIANT", "Existing variant stock counters are invalid.", 409);
      if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) || onHand < 0 || reserved < 0 || reserved > onHand) throw new CommandError("INVALID_STOCK_INVARIANT", "Product stock counters are invalid.", 409);
      const attachments: OfferAttachment[] | undefined =
        input.attachments !== undefined
          ? input.attachments.map((att) => ({
              id: att.id || `att_${randomUUID()}`,
              name: att.name,
              file_url: att.file_url,
              ...(att.file_type !== undefined ? { file_type: att.file_type } : {}),
              ...(att.file_size !== undefined ? { file_size: att.file_size } : {}),
            }))
          : existing?.attachments;
      const product: Product = {
        ...(existing || {} as Product),
        id: existing?.id || `prod_${randomUUID()}`,
        organization_id: store.organization_id || store.owner_actor_id || actor.actor_id,
        store_id: store.id,
        warehouse_id: warehouse,
        name: input.name.trim(), price: input.price, compare_at_price: input.compare_at_price,
        cost_price: input.cost_price !== undefined ? input.cost_price : existing?.cost_price,
        unit: input.unit, category: input.category, description: input.description, image_url: input.image_url, gallery: input.gallery,
        attachments,
        variants: variants ?? existing?.variants,
        inventory_tracking: existing?.inventory_tracking ?? true,
        on_hand_quantity: onHand, reserved_quantity: reserved, available_quantity: onHand - reserved,
        is_available: !((existing?.inventory_tracking ?? true) && onHand - reserved <= 0),
        product_status: input.product_status !== undefined ? input.product_status : (existing && existing.product_status !== undefined ? existing.product_status : "ACTIVE"),
        availability_status: (existing?.inventory_tracking ?? true) ? (onHand - reserved > 0 ? "IN_STOCK" : "OUT_OF_STOCK") : "UNLIMITED",
        created_at: existing?.created_at || now, updated_at: now,
      };
      if (existing) db.products[db.products.findIndex((row) => row.id === existing.id)] = product;
      else db.products.unshift(product);
      db.idempotency_records ||= {};
      db.idempotency_records[key] = { scope_id: actor.scope_id, action_type: "PRODUCT_UPSERT", client_operation_id: input.client_operation_id, request_hash: hash, status: "COMMITTED", resource_type: "PRODUCT", resource_id: product.id, response_payload: { product }, created_at: now, updated_at: now };
      return product;
    });
    return NextResponse.json({ success: true, product: result, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError || err instanceof PostgresDriverError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    console.error("POST /api/inventory/products transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) {
    return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, code: "INVALID_PAYLOAD", error: "Missing product ID" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    const { result: deleted, revision } = await ServerDbManager.runCatalogTransactionAsync(actor.actor_id, actor.scope_id, (db) => {
      const target = db.products.find((row) => row.id === id);
      if (!target) return false;
      const store = db.stores.find((row) => row.id === target.store_id);
      if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) {
        throw new CommandError("PRODUCT_FORBIDDEN", "Canonical product is outside this seller scope.", 403);
      }
      db.products = db.products.filter((row) => row.id !== target.id);
      return true;
    });
    return NextResponse.json({ success: deleted, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError || err instanceof PostgresDriverError) {
      return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    }
    console.error("DELETE /api/inventory/products transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
