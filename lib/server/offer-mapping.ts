import type { AvailabilityStatus, Offer, OfferItem, OfferType, OfferVariant, Product, Store } from "@/types";
import type { ServerDatabase } from "./db";
import { CommandError } from "./order-commands.ts";
import { isPurchasableProductStatus } from "./order-engine.ts";

type CatalogDb = Pick<ServerDatabase, "stores" | "products">;
type Seller = { actor_id: string };
type CanonicalLine = { type?: OfferType; productId?: string; variants?: OfferItem["variants"]; tracking?: boolean };

const SUPPORTED_OFFER_TYPES = new Set(["PRODUCT", "SERVICE", "DIGITAL_PRODUCT"]);

function linesOf(offer: Offer): CanonicalLine[] {
  if (offer.items?.length) return offer.items.map((item) => ({ type: item.offer_type, productId: item.product_id, variants: item.variants, tracking: item.inventory_tracking }));
  return [{ type: offer.offer_type, productId: offer.product_id, variants: offer.variants, tracking: offer.inventory_tracking }];
}

export function canonicalOfferMapping(offer: Offer): string {
  return JSON.stringify({
    store_id: offer.store_id,
    organization_id: offer.organization_id,
    offer_type: offer.offer_type,
    product_id: offer.product_id || null,
    inventory_tracking: offer.inventory_tracking,
    items: linesOf(offer).map((line) => ({
      type: line.type || null,
      product_id: line.productId || null,
      inventory_tracking: line.tracking ?? null,
      variants: (line.variants || []).map((variant) => ({ id: variant.id, product_variant_id: variant.product_variant_id || null })),
    })),
  });
}

function productFor(db: CatalogDb, store: Store, productId: string | undefined): Product | undefined {
  return db.products.find((product) => product.id === productId && product.organization_id === (store.organization_id || store.owner_actor_id) && (!product.store_id || product.store_id === store.id));
}

export function assertCanonicalOfferMapping(db: CatalogDb, actor: Seller, offer: Offer) {
  const store = db.stores.find((row) => row.id === offer.store_id);
  if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) throw new CommandError("STORE_FORBIDDEN", "Offer store is outside this seller scope.", 403);
  if (!SUPPORTED_OFFER_TYPES.has(offer.offer_type)) throw new CommandError("UNKNOWN_OFFER_TYPE", "Offer classification is unsupported for this inventory flow.", 409);
  for (const line of linesOf(offer)) {
    if (line.type === "SERVICE" || line.type === "DIGITAL_PRODUCT") {
      if (line.tracking === true || line.productId) throw new CommandError("SERVICE_STOCK_MAPPING_INVALID", "Service/digital line cannot reserve product stock.", 409);
      continue;
    }
    if (line.type !== "PRODUCT") throw new CommandError("UNKNOWN_STOCK_MAPPING", "Every offer item needs an explicit PRODUCT or SERVICE classification.", 409);
    const product = productFor(db, store, line.productId);
    if (!product) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Physical offer item needs a canonical product in this store.", 409);
    if (typeof line.tracking !== "boolean" || line.tracking !== Boolean(product.inventory_tracking)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer tracking settings must match its canonical product.", 409);
    const productVariants = product.variants || [];
    for (const variant of line.variants || []) {
      if (!variant.product_variant_id || !productVariants.some((row) => row.id === variant.product_variant_id)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer variant needs a canonical product-variant link.", 409);
    }
    if (productVariants.length && !(line.variants || []).length) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Variant product requires offer variants linked to canonical variants.", 409);
  }
}

function validCounters(onHand: unknown, reserved: unknown): number | null {
  if (
    !Number.isSafeInteger(onHand) ||
    !Number.isSafeInteger(reserved) ||
    (onHand as number) < 0 ||
    (reserved as number) < 0 ||
    (reserved as number) > (onHand as number)
  ) {
    return null;
  }
  return (onHand as number) - (reserved as number);
}

function statusForQty(available: number, threshold: number): AvailabilityStatus {
  if (available <= 0) return "OUT_OF_STOCK";
  return available <= threshold ? "LOW_STOCK" : "IN_STOCK";
}

function closeVariants(variants: OfferVariant[] | undefined): OfferVariant[] | undefined {
  return variants?.map((variant) => ({
    ...variant,
    available_quantity: 0,
    availability_status: "OUT_OF_STOCK",
    is_available: false,
  }));
}

type LineProjection = {
  available_quantity: number | undefined;
  availability_status: AvailabilityStatus;
  is_available: boolean;
  inventory_tracking: boolean;
  variants?: OfferVariant[];
};

function projectLine(
  db: CatalogDb,
  store: Store,
  offerThreshold: number,
  line: {
    offer_type?: OfferType;
    product_id?: string;
    product_variant_id?: string;
    inventory_tracking?: boolean;
    variants?: OfferVariant[];
  }
): LineProjection {
  const closed: LineProjection = {
    available_quantity: 0,
    availability_status: "OUT_OF_STOCK",
    is_available: false,
    inventory_tracking: Boolean(line.inventory_tracking),
    variants: closeVariants(line.variants),
  };

  if (line.offer_type === "SERVICE" || line.offer_type === "DIGITAL_PRODUCT") {
    const hasVariantLink = Boolean(line.variants?.some((v) => v.product_variant_id));
    if (line.product_id || line.product_variant_id || line.inventory_tracking === true || hasVariantLink) {
      return closed;
    }
    return {
      available_quantity: undefined,
      availability_status: "UNLIMITED",
      is_available: true,
      inventory_tracking: false,
      variants: line.variants?.map((v) => ({
        ...v,
        available_quantity: undefined,
        availability_status: "UNLIMITED",
        is_available: true,
        inventory_tracking: false,
      })),
    };
  }

  if (line.offer_type !== "PRODUCT") return closed;

  const product = productFor(db, store, line.product_id);
  if (!product || !isPurchasableProductStatus(product.product_status)) return closed;
  if (typeof line.inventory_tracking !== "boolean" || line.inventory_tracking !== Boolean(product.inventory_tracking)) {
    return closed;
  }

  if (product.inventory_tracking === false) {
    const productVariants = product.variants || [];
    if (productVariants.length > 0) {
      if (!line.variants?.length) return closed;
      const allValid = line.variants.every((v) => v.product_variant_id && productVariants.some((pv) => pv.id === v.product_variant_id));
      if (!allValid) return closed;
    } else if (line.variants?.length) {
      return closed;
    }
    return {
      available_quantity: undefined,
      availability_status: "UNLIMITED",
      is_available: true,
      inventory_tracking: false,
      variants: line.variants?.map((v) => ({
        ...v,
        available_quantity: undefined,
        availability_status: "UNLIMITED",
        is_available: true,
        inventory_tracking: false,
      })),
    };
  }

  const productVariants = product.variants || [];
  if (productVariants.length > 0) {
    if (!line.variants?.length) return closed;
    const projectedVariants: OfferVariant[] = line.variants.map((variant) => {
      const pVar = variant.product_variant_id
        ? productVariants.find((row) => row.id === variant.product_variant_id)
        : undefined;
      if (!pVar || pVar.inventory_tracking === false) {
        return {
          ...variant,
          available_quantity: 0,
          availability_status: "OUT_OF_STOCK",
          is_available: false,
          inventory_tracking: true,
        };
      }
      const avail = validCounters(pVar.on_hand_quantity, pVar.reserved_quantity ?? 0);
      if (avail === null || avail <= 0) {
        return {
          ...variant,
          available_quantity: 0,
          availability_status: "OUT_OF_STOCK",
          is_available: false,
          inventory_tracking: true,
        };
      }
      return {
        ...variant,
        available_quantity: avail,
        availability_status: statusForQty(avail, offerThreshold),
        is_available: true,
        inventory_tracking: true,
      };
    });

    const openVariants = projectedVariants.filter((v) => v.is_available === true);
    if (!openVariants.length) {
      return {
        available_quantity: 0,
        availability_status: "OUT_OF_STOCK",
        is_available: false,
        inventory_tracking: true,
        variants: projectedVariants,
      };
    }
    const totalAvail = openVariants.reduce((sum, v) => sum + (v.available_quantity || 0), 0);
    return {
      available_quantity: totalAvail,
      availability_status: statusForQty(totalAvail, offerThreshold),
      is_available: true,
      inventory_tracking: true,
      variants: projectedVariants,
    };
  }

  if (line.variants?.length) return closed;
  const avail = validCounters(product.on_hand_quantity, product.reserved_quantity ?? 0);
  if (avail === null || avail <= 0) return closed;
  return {
    available_quantity: avail,
    availability_status: statusForQty(avail, offerThreshold),
    is_available: true,
    inventory_tracking: true,
    variants: undefined,
  };
}

export function withAuthoritativeOfferAvailability(db: CatalogDb, offer: Offer): Offer {
  const store = db.stores.find((row) => row.id === offer.store_id);
  const threshold = offer.low_stock_threshold || 5;

  if (!store || store.is_active === false || offer.status !== "ACTIVE" || !SUPPORTED_OFFER_TYPES.has(offer.offer_type)) {
    return {
      ...offer,
      available_quantity: 0,
      availability_status: "OUT_OF_STOCK",
      is_available: false,
      variants: closeVariants(offer.variants),
      items: offer.items?.map((item) => ({
        ...item,
        available_quantity: 0,
        availability_status: "OUT_OF_STOCK",
        is_available: false,
        variants: closeVariants(item.variants),
      })),
    };
  }

  if (offer.items && offer.items.length > 0) {
    const projectedItems: OfferItem[] = offer.items.map((item) => {
      const proj = projectLine(db, store, threshold, {
        offer_type: item.offer_type,
        product_id: item.product_id,
        inventory_tracking: item.inventory_tracking,
        variants: item.variants,
      });
      return {
        ...item,
        available_quantity: proj.available_quantity,
        availability_status: proj.availability_status,
        is_available: proj.is_available,
        inventory_tracking: proj.inventory_tracking,
        variants: proj.variants,
      };
    });

    const openItems = projectedItems.filter((item) => item.is_available === true);
    if (offer.is_combo === true) {
      const anyItemOutOfStock = projectedItems.some(
        (item) => item.is_available !== true || item.availability_status === "OUT_OF_STOCK"
      );
      if (anyItemOutOfStock) {
        return {
          ...offer,
          items: projectedItems,
          available_quantity: 0,
          availability_status: "OUT_OF_STOCK",
          is_available: false,
        };
      }
      const trackedBundleCounts = projectedItems
        .filter((item) => typeof item.available_quantity === "number")
        .map((item) => {
          const perBundle = Math.max(1, Number(item.bundle_quantity || 1));
          return Math.floor((item.available_quantity as number) / perBundle);
        });
      if (!trackedBundleCounts.length) {
        return {
          ...offer,
          items: projectedItems,
          available_quantity: undefined,
          availability_status: "UNLIMITED",
          is_available: true,
        };
      }
      const minBundles = Math.min(...trackedBundleCounts);
      return {
        ...offer,
        items: projectedItems,
        available_quantity: minBundles,
        availability_status: minBundles <= 0 ? "OUT_OF_STOCK" : statusForQty(minBundles, threshold),
        is_available: minBundles > 0,
      };
    }

    if (!openItems.length) {
      return {
        ...offer,
        items: projectedItems,
        available_quantity: 0,
        availability_status: "OUT_OF_STOCK",
        is_available: false,
      };
    }

    const trackedOpen = openItems.filter((item) => typeof item.available_quantity === "number");
    if (!trackedOpen.length) {
      return {
        ...offer,
        items: projectedItems,
        available_quantity: undefined,
        availability_status: "UNLIMITED",
        is_available: true,
      };
    }

    const minAvail = Math.min(...trackedOpen.map((item) => item.available_quantity as number));
    return {
      ...offer,
      items: projectedItems,
      available_quantity: minAvail,
      availability_status: statusForQty(minAvail, threshold),
      is_available: true,
    };
  }

  const singleProj = projectLine(db, store, threshold, {
    offer_type: offer.offer_type,
    product_id: offer.product_id,
    inventory_tracking: offer.inventory_tracking,
    variants: offer.variants,
  });

  return {
    ...offer,
    available_quantity: singleProj.available_quantity,
    availability_status: singleProj.availability_status,
    is_available: singleProj.is_available,
    inventory_tracking: singleProj.inventory_tracking,
    variants: singleProj.variants,
  };
}
