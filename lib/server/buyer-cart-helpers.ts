import { withAuthoritativeOfferAvailability } from "./offer-mapping.ts";
import { sanitizePublicOffer } from "./public-storefront-serializer.ts";
import type { Offer, OfferVariant, Product, Store } from "../../types/index.ts";

export interface BuyerCartLine {
  offer_id: string;
  offer_item_id?: string;
  variant_id?: string;
  quantity: number;
}

export interface BuyerCartRecord {
  id: string;
  user_id: string;
  store_id: string;
  items: BuyerCartLine[];
  updated_at: string;
}

export interface HydratedBuyerCartItem {
  offer: Offer;
  variant?: OfferVariant;
  quantity: number;
}

export function normalizeBuyerCartLines(rawItems: unknown): BuyerCartLine[] {
  if (!Array.isArray(rawItems)) return [];
  const merged = new Map<string, BuyerCartLine>();
  for (const row of rawItems) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const offerId =
      typeof rec.offer_id === "string" && rec.offer_id.trim()
        ? rec.offer_id.trim()
        : typeof (rec.offer as { id?: unknown } | undefined)?.id === "string"
        ? String((rec.offer as { id: string }).id).trim()
        : "";
    if (!offerId) continue;
    const offerItemId =
      typeof rec.offer_item_id === "string" && rec.offer_item_id.trim()
        ? rec.offer_item_id.trim()
        : undefined;
    const variantId =
      typeof rec.variant_id === "string" && rec.variant_id.trim()
        ? rec.variant_id.trim()
        : typeof (rec.variant as { id?: unknown } | undefined)?.id === "string"
        ? String((rec.variant as { id: string }).id).trim()
        : undefined;
    const rawQty = Number(rec.quantity);
    if (!Number.isSafeInteger(rawQty) || rawQty <= 0) continue;

    const key = `${offerId}\u0000${offerItemId || ""}\u0000${variantId || ""}`;
    const prev = merged.get(key);
    if (prev) {
      prev.quantity += rawQty;
    } else {
      merged.set(key, {
        offer_id: offerId,
        ...(offerItemId ? { offer_item_id: offerItemId } : {}),
        ...(variantId ? { variant_id: variantId } : {}),
        quantity: rawQty,
      });
    }
  }
  return Array.from(merged.values());
}

export function hydrateBuyerCartLines(
  lines: BuyerCartLine[],
  db: { stores: Store[]; products: Product[]; offers: Offer[] },
  storeId: string
): HydratedBuyerCartItem[] {
  const result: HydratedBuyerCartItem[] = [];
  for (const line of lines) {
    const rawOffer = (db.offers || []).find(
      (o) => o.id === line.offer_id && o.store_id === storeId
    );
    if (!rawOffer) {
      result.push({
        offer: {
          id: line.offer_id,
          organization_id: "",
          store_id: storeId,
          offer_type: "PRODUCT",
          name: "Sản phẩm không còn kinh doanh",
          slug: line.offer_id,
          price: 0,
          status: "INACTIVE" as Offer["status"],
          inventory_tracking: false,
          is_available: false,
          availability_status: "OUT_OF_STOCK",
          available_quantity: 0,
          created_at: new Date(0).toISOString(),
          updated_at: new Date(0).toISOString(),
        },
        quantity: line.quantity,
      });
      continue;
    }
    const withAvail = withAuthoritativeOfferAvailability(db as any, rawOffer);
    const sanitized = sanitizePublicOffer(withAvail) as unknown as Offer;
    const allVariants = [
      ...(sanitized.variants || []),
      ...((sanitized.items?.[0]?.variants) || []),
    ];
    const variant = line.variant_id
      ? allVariants.find((v) => v.id === line.variant_id)
      : undefined;
    result.push({
      offer: sanitized,
      ...(variant ? { variant } : {}),
      quantity: line.quantity,
    });
  }
  return result;
}
