export type InventoryVariant = {
  id: string;
  inventory_tracking?: boolean;
  on_hand_quantity?: number;
  reserved_quantity?: number;
  available_quantity?: number;
  is_available?: boolean;
  availability_status?: string;
  [key: string]: unknown;
};

export type InventoryProduct = {
  id: string;
  organization_id: string;
  warehouse_id?: string;
  inventory_tracking?: boolean;
  on_hand_quantity?: number;
  reserved_quantity?: number;
  available_quantity?: number;
  low_stock_threshold?: number;
  product_status?: unknown;
  is_available?: boolean;
  availability_status?: string;
  variants?: InventoryVariant[];
  [key: string]: unknown;
};

// Lines passed here must already be resolved from server-owned offer/product data.
// Client classification and quantity-display fields are intentionally ignored.
export type InventoryLine = {
  product_id: string;
  product_variant_id?: string;
  quantity: number;
  [key: string]: unknown;
};

export type ReservationResult =
  | { ok: true; products: InventoryProduct[]; stock_keys: string[] }
  | {
      ok: false;
      code: "INVALID_LINE" | "UNKNOWN_STOCK_MAPPING" | "INSUFFICIENT_STOCK" | "PRODUCT_UNAVAILABLE";
      shortages: Array<{
        product_id: string;
        product_variant_id?: string;
        requested_quantity: number;
        max_purchasable: number;
      }>;
    };

type Target = {
  product_id: string;
  product_variant_id?: string;
  key: string;
  requested: number;
  on_hand: number;
  reserved: number;
};

export const VALID_PRODUCT_STATUSES = ["DRAFT", "ACTIVE", "DISCONTINUED", "HIDDEN", "ARCHIVED"] as const;

export function isPurchasableProductStatus(status: unknown): boolean {
  return status === undefined || status === "ACTIVE";
}

function availabilityStatusForQty(available: number, threshold: number, purchasableStatus: boolean): "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" {
  if (!purchasableStatus || available <= 0) return "OUT_OF_STOCK";
  return available <= threshold ? "LOW_STOCK" : "IN_STOCK";
}

/**
 * Recompute product & variant available_quantity, is_available, and availability_status
 * from authoritative on_hand_quantity and reserved_quantity counters.
 */
export function syncTrackedProductAvailability<T extends InventoryProduct>(product: T): T {
  const threshold =
    typeof product.low_stock_threshold === "number" && Number.isFinite(product.low_stock_threshold) && product.low_stock_threshold >= 0
      ? product.low_stock_threshold
      : 5;
  const purchasableStatus = isPurchasableProductStatus(product.product_status);

  if (product.inventory_tracking === false) {
    product.is_available = purchasableStatus;
    product.availability_status = purchasableStatus ? "UNLIMITED" : "OUT_OF_STOCK";
    if (product.variants?.length) {
      for (const variant of product.variants) {
        variant.is_available = purchasableStatus;
        variant.availability_status = purchasableStatus ? "UNLIMITED" : "OUT_OF_STOCK";
      }
    }
    return product;
  }

  if (product.variants?.length) {
    let totalOnHand = 0;
    let totalReserved = 0;
    for (const variant of product.variants) {
      const vOnHand = Number(variant.on_hand_quantity ?? 0);
      const vReserved = Number(variant.reserved_quantity ?? 0);
      const vAvailable = Math.max(0, vOnHand - vReserved);
      totalOnHand += vOnHand;
      totalReserved += vReserved;
      variant.available_quantity = vAvailable;
      variant.is_available = purchasableStatus && vAvailable > 0;
      variant.availability_status = availabilityStatusForQty(vAvailable, threshold, purchasableStatus);
    }
    product.on_hand_quantity = totalOnHand;
    product.reserved_quantity = totalReserved;
  }

  const available = Math.max(0, Number(product.on_hand_quantity ?? 0) - Number(product.reserved_quantity ?? 0));
  product.available_quantity = available;
  product.is_available = purchasableStatus && available > 0;
  product.availability_status = availabilityStatusForQty(available, threshold, purchasableStatus);
  return product;
}

export function projectStoreProducts<T extends InventoryProduct & { store_id?: string; product_status?: unknown }>(
  products: readonly T[],
  storeId: string,
  organizationId?: string
): T[] {
  return products
    .filter((p) => {
      if (
        p.product_status === "DISCONTINUED" ||
        p.product_status === "HIDDEN" ||
        p.product_status === "DRAFT" ||
        p.product_status === "ARCHIVED"
      ) {
        return false;
      }
      if (p.store_id) return p.store_id === storeId;
      return Boolean(organizationId && p.organization_id === organizationId);
    })
    .map((p) => syncTrackedProductAvailability(structuredClone(p) as T));
}

function validStockCounters(on_hand: unknown, reserved: unknown): on_hand is number {
  return Number.isSafeInteger(on_hand)
    && Number.isSafeInteger(reserved)
    && Number(on_hand) >= 0
    && Number(reserved) >= 0
    && Number(reserved) <= Number(on_hand);
}

export function reserveTrackedLines(
  sourceProducts: readonly InventoryProduct[],
  sellerOrganizationId: string,
  lines: readonly InventoryLine[],
): ReservationResult {
  const targets = new Map<string, Target>();

  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      return { ok: false, code: "INVALID_LINE", shortages: [] };
    }

    const product = sourceProducts.find((item) => item.id === line.product_id);
    if (!product || product.organization_id !== sellerOrganizationId) {
      return { ok: false, code: "UNKNOWN_STOCK_MAPPING", shortages: [] };
    }
    if (!isPurchasableProductStatus(product.product_status)) {
      return { ok: false, code: "PRODUCT_UNAVAILABLE", shortages: [] };
    }
    if (product.inventory_tracking === false) continue;
    if (product.inventory_tracking !== true || !product.warehouse_id) {
      return { ok: false, code: "UNKNOWN_STOCK_MAPPING", shortages: [] };
    }

    const hasVariants = Boolean(product.variants?.length);
    const variant = hasVariants
      ? product.variants?.find((item) => item.id === line.product_variant_id)
      : undefined;
    if ((hasVariants && !variant) || (!hasVariants && line.product_variant_id)) {
      return { ok: false, code: "UNKNOWN_STOCK_MAPPING", shortages: [] };
    }
    if (variant?.inventory_tracking === false) continue;

    const stock = variant || product;
    if (!validStockCounters(stock.on_hand_quantity, stock.reserved_quantity ?? 0)) {
      return { ok: false, code: "UNKNOWN_STOCK_MAPPING", shortages: [] };
    }
    const on_hand = stock.on_hand_quantity as number;
    const reserved = stock.reserved_quantity ?? 0;
    const key = `${sellerOrganizationId}|${product.warehouse_id}|${product.id}|${variant?.id ?? "DEFAULT"}`;
    const current = targets.get(key);
    if (current) {
      current.requested += line.quantity;
      if (!Number.isSafeInteger(current.requested)) {
        return { ok: false, code: "INVALID_LINE", shortages: [] };
      }
    } else {
      targets.set(key, {
        product_id: product.id,
        product_variant_id: variant?.id,
        key,
        requested: line.quantity,
        on_hand,
        reserved,
      });
    }
  }

  const shortages = [...targets.values()]
    .filter((target) => target.on_hand - target.reserved < target.requested)
    .map((target) => ({
      product_id: target.product_id,
      ...(target.product_variant_id ? { product_variant_id: target.product_variant_id } : {}),
      requested_quantity: target.requested,
      max_purchasable: target.on_hand - target.reserved,
    }));
  if (shortages.length) return { ok: false, code: "INSUFFICIENT_STOCK", shortages };

  const products = structuredClone(sourceProducts) as InventoryProduct[];
  for (const target of targets.values()) {
    const product = products.find((item) => item.id === target.product_id)!;
    const stock = target.product_variant_id
      ? product.variants!.find((item) => item.id === target.product_variant_id)!
      : product;
    stock.reserved_quantity = target.reserved + target.requested;
    stock.available_quantity = target.on_hand - stock.reserved_quantity;
    if (product.variants?.length) {
      const variantStock = product.variants;
      const on_hand = variantStock.reduce((sum, item) => sum + Number(item.on_hand_quantity), 0);
      const reserved = variantStock.reduce((sum, item) => sum + Number(item.reserved_quantity ?? 0), 0);
      if (!Number.isSafeInteger(on_hand) || !Number.isSafeInteger(reserved)) {
        return { ok: false, code: "UNKNOWN_STOCK_MAPPING", shortages: [] };
      }
      product.on_hand_quantity = on_hand;
      product.reserved_quantity = reserved;
      product.available_quantity = on_hand - reserved;
    }
    syncTrackedProductAvailability(product);
  }
  return { ok: true, products, stock_keys: [...targets.keys()] };
}

/**
 * Resolve canonical cost_price for a newly created order item.
 * Physical PRODUCT lines read strictly from canonicalVariant/canonicalProduct (never stale Offer cost_price),
 * distinguishing valid cost_price === 0 (cost_price_declared: true) from undeclared (cost_price_declared: false).
 */
export function resolveCanonicalCostPrice(
  products: ReadonlyArray<{
    id: string;
    store_id?: string;
    cost_price?: number | null;
    variants?: Array<{ id: string; cost_price?: number | null }>;
  }>,
  offerType: string | undefined,
  storeId: string | undefined,
  productId: string | undefined,
  productVariantId: string | undefined
): { cost_price: number; cost_price_declared: boolean } {
  if (offerType !== "PRODUCT") {
    return { cost_price: 0, cost_price_declared: false };
  }
  const canonicalProduct = productId
    ? products.find((p) => p.id === productId && (!storeId || !p.store_id || p.store_id === storeId))
    : undefined;
  const canonicalVariant =
    productVariantId && canonicalProduct?.variants?.length
      ? canonicalProduct.variants.find((v) => v.id === productVariantId)
      : undefined;
  const rawCost = productVariantId
    ? (canonicalVariant?.cost_price ?? canonicalProduct?.cost_price)
    : canonicalProduct?.cost_price;
  if (typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0) {
    return { cost_price: rawCost, cost_price_declared: true };
  }
  return { cost_price: 0, cost_price_declared: false };
}