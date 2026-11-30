import { createHash, randomUUID } from "node:crypto";
import { isPurchasableProductStatus, reserveTrackedLines, resolveCanonicalCostPrice, syncTrackedProductAvailability, type InventoryLine, type InventoryProduct } from "./order-engine.ts";
import type { Offer, OfferItem, OfferVariant, Order, OrderItem, PaymentMethod, PaymentMethodType, Product, FulfillmentMethodType, ShippingMethod, ShippingZone } from "@/types";
import { ShippingCalculationService } from "../shipping/engine.ts";
import { FulfillmentService } from "../services/fulfillment-service.ts";
import { PaymentSettingsService } from "../services/payment-settings-service.ts";
import { STORE_TEMPLATES } from "../templates/definitions.ts";

export class CommandError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function buildVietQrUrl(
  amount: number,
  orderNumber: string,
  bank?: {
    bank_bin?: string;
    bank_account_no?: string;
    account_number?: string;
    bank_account_name?: string;
    account_name?: string;
  }
): string | undefined {
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const accountNo = (bank?.account_number || bank?.bank_account_no || "").trim();
  if (!accountNo) return undefined;
  const bankBin = (bank?.bank_bin || "970422").trim();
  const accountName = encodeURIComponent((bank?.account_name || bank?.bank_account_name || "").trim());
  const cleanRef = orderNumber.replace(/[^a-zA-Z0-9]/g, "");
  return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?amount=${amount}&addInfo=${cleanRef}&accountName=${accountName}`;
}

type Actor = { actor_id: string; role: "guest" | "buyer" | "seller"; scope_id: string; user_id?: string; user?: { id: string } | null };
type OrderRequestLine = { offer_id: string; offer_item_id?: string; variant_id?: string; quantity: number };
type ExpectedPricingInput = {
  subtotal?: number;
  shipping_fee?: number;
  total_amount?: number;
  items?: Array<{ offer_id: string; offer_item_id?: string; variant_id?: string; unit_price: number; quantity: number }>;
};
type CreateOrderInput = {
  client_operation_id: string; store_id: string; items: OrderRequestLine[];
  expected_pricing?: ExpectedPricingInput;
  customer_name: string; customer_phone: string; customer_email?: string;
  fulfillment_method?: "DELIVERY" | "STORE_PICKUP"; fulfillment_method_type?: FulfillmentMethodType; shipping_method_id?: string; payment_method: PaymentMethodType;
  shipping_address?: { full_address: string; province?: string; district?: string; ward?: string; latitude?: number; longitude?: number; map_url?: string };
  customer_notes?: string;
};
type Db = {
  stores: any[]; offers: any[]; products: any[]; orders: any[];
  idempotency_records: Record<string, any>; inventoryMovements: any[]; ledger: any[];
  paymentAccounts?: any[]; shippingMethods?: ShippingMethod[]; shippingZones?: ShippingZone[]; expenses?: any[]; template_licenses?: any[];
};

const OFFER_TYPES = new Set(["PRODUCT", "SERVICE", "DIGITAL_PRODUCT"]);
const ORDER_TRANSITIONS: Record<string, string[]> = {
  NEW: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["PREPARING", "CANCELLED"],
  PREPARING: ["DELIVERING", "COMPLETED", "CANCELLED"], DELIVERING: ["COMPLETED"],
  COMPLETED: [], CANCELLED: [],
};

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as any)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function operationKey(scope: string, action: string, operationId: string) { return JSON.stringify([scope, action, operationId]); }
function hash(value: unknown) { return createHash("sha256").update(stable(value)).digest("hex"); }
function mismatchOrReplay(db: Db, scope: string, action: string, operationId: string, payload: unknown): any {
  const key = operationKey(scope, action, operationId);
  const record = db.idempotency_records[key];
  if (!record) return null;
  if (record.request_hash !== hash(payload)) throw new CommandError("ERR_IDEMPOTENCY_PAYLOAD_MISMATCH", "The operation key was used with a different request.", 409);
  if (record.status !== "COMMITTED") throw new CommandError("IN_PROGRESS", "The operation is still being processed.", 409);
  if (record.response_payload?.order) return record.response_payload.order as Order;
  if (record.response_payload?.result) return record.response_payload.result;
  if (record.response_payload) return record.response_payload;
  const order = db.orders.find((item) => item.id === record.resource_id);
  if (!order) throw new CommandError("IDEMPOTENCY_RESOURCE_MISSING", "Committed operation resource is missing.", 409);
  return order;
}
function getOfferLine(offer: Offer, line: OrderRequestLine): { item: Offer | OfferItem; variant?: OfferVariant; offerType: string; productId?: string; productVariantId?: string; tracked: boolean; unitPrice: number; name: string } {
  const item = offer.items?.length
    ? offer.items.find((candidate) => candidate.id === line.offer_item_id)
    : offer;
  if (!item) throw new CommandError("OFFER_ITEM_NOT_FOUND", "Offer item is missing or ambiguous.", 409);
  if (offer.items?.length && !("offer_type" in item && item.offer_type)) {
    throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer item classification is missing.", 409);
  }
  const offerType = ("offer_type" in item && item.offer_type) || offer.offer_type;
  if (typeof offerType !== "string" || !OFFER_TYPES.has(offerType)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer classification is missing or unsupported.", 409);
  const variants = item.variants || offer.variants || [];
  const variant = variants.length ? variants.find((candidate) => candidate.id === line.variant_id) : undefined;
  if ((variants.length && !variant) || (!variants.length && line.variant_id)) throw new CommandError("OFFER_VARIANT_NOT_FOUND", "Selected offer variant is not available.", 409);
  const unitPrice = Number(variant?.price ?? item.price);
  if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) throw new CommandError("INVALID_SERVER_PRICE", "Server offer price is invalid.", 409);
  const productId = ("product_id" in item && item.product_id) || offer.product_id;
  const tracking = "inventory_tracking" in item && typeof item.inventory_tracking === "boolean" ? item.inventory_tracking : offer.inventory_tracking;
  if (offerType === "PRODUCT" && typeof tracking !== "boolean") throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer tracking classification is missing.", 409);
  if (offerType === "PRODUCT" && !productId) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Physical offer has no canonical product link.", 409);
  return {
    item, variant, offerType, productId,
    productVariantId: variant?.product_variant_id,
    tracked: offerType === "PRODUCT" && tracking === true,
    unitPrice,
    name: item.name,
  };
}

export function createOfferOrder(db: Db, actor: Actor, rawInput: CreateOrderInput): Order {
  if (actor.role !== "buyer" && actor.role !== "guest" && actor.role !== "seller") {
    throw new CommandError("AUTH_SESSION_REQUIRED", "Authenticated buyer session required.", 401);
  }
  if (!rawInput || typeof rawInput !== "object" || !Array.isArray((rawInput as any).items) || typeof rawInput.customer_name !== "string" || typeof rawInput.customer_phone !== "string") throw new CommandError("INVALID_ORDER", "Malformed order request.");
  const requestedFulfillment = rawInput.fulfillment_method_type || (rawInput.fulfillment_method === "STORE_PICKUP" ? "STORE_PICKUP" : "DELIVERY");
  if (!["DELIVERY", "STORE_PICKUP", "SHIPPING_QUOTE_LATER", "ON_SITE_SERVICE", "DIGITAL", "NO_DELIVERY"].includes(requestedFulfillment)) throw new CommandError("INVALID_FULFILLMENT", "Fulfillment method is not supported.");
  const normalizedExpectedPricing =
    rawInput.expected_pricing && typeof rawInput.expected_pricing === "object"
      ? {
          subtotal: rawInput.expected_pricing.subtotal,
          shipping_fee: rawInput.expected_pricing.shipping_fee,
          total_amount: rawInput.expected_pricing.total_amount,
          items: Array.isArray(rawInput.expected_pricing.items)
            ? rawInput.expected_pricing.items.map((it) => ({
                offer_id: it?.offer_id,
                offer_item_id: it?.offer_item_id,
                variant_id: it?.variant_id,
                unit_price: it?.unit_price,
                quantity: it?.quantity,
              }))
            : undefined,
        }
      : undefined;

  const input: CreateOrderInput = {
    client_operation_id: rawInput.client_operation_id,
    store_id: rawInput.store_id,
    items: rawInput.items.map(({ offer_id, offer_item_id, variant_id, quantity }) => ({ offer_id, offer_item_id, variant_id, quantity })),
    ...(normalizedExpectedPricing ? { expected_pricing: normalizedExpectedPricing } : {}),
    customer_name: rawInput.customer_name.trim(), customer_phone: rawInput.customer_phone.trim(),
    customer_email: rawInput.customer_email?.trim() || undefined,
    fulfillment_method: rawInput.fulfillment_method, fulfillment_method_type: requestedFulfillment, shipping_method_id: rawInput.shipping_method_id || (requestedFulfillment === "STORE_PICKUP" ? "sm-pickup" : undefined), payment_method: rawInput.payment_method,
    customer_notes: typeof rawInput.customer_notes === "string" ? rawInput.customer_notes : undefined,
    shipping_address: rawInput.shipping_address ? { ...rawInput.shipping_address, full_address: typeof rawInput.shipping_address.full_address === "string" ? rawInput.shipping_address.full_address.trim() : "" } : undefined,
  };
  if (!input.client_operation_id || input.client_operation_id.length > 160) throw new CommandError("INVALID_OPERATION_ID", "A durable client operation ID is required.");
  if (!input.customer_name || !input.customer_phone || !input.items.length) throw new CommandError("INVALID_ORDER", "Customer and order lines are required.");
  const fulfillmentMethod = input.fulfillment_method_type!;
  if (fulfillmentMethod === "DELIVERY" && !input.shipping_address?.full_address) throw new CommandError("SHIPPING_ADDRESS_REQUIRED", "Delivery address is required.");

  // Check idempotency replay FIRST before validating current prices (Condition C)
  const existing = mismatchOrReplay(db, actor.scope_id, "ORDER_CREATE", input.client_operation_id, input);
  if (existing) return existing;

  // For authenticated buyer order creation, expected_pricing is REQUIRED and strictly validated
  if (actor.role === "buyer") {
    const exp = input.expected_pricing;
    const isNonNegInt = (v: unknown): v is number =>
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    const isPosInt = (v: unknown): v is number =>
      typeof v === "number" && Number.isSafeInteger(v) && v > 0;
    const validItems =
      Array.isArray(exp?.items) &&
      exp.items.length === input.items.length &&
      exp.items.every(
        (it, idx) =>
          typeof it?.offer_id === "string" &&
          it.offer_id === input.items[idx].offer_id &&
          isNonNegInt(it.unit_price) &&
          isPosInt(it.quantity) &&
          it.quantity === input.items[idx].quantity
      );
    if (
      !exp ||
      !isNonNegInt(exp.subtotal) ||
      !isNonNegInt(exp.shipping_fee) ||
      !isNonNegInt(exp.total_amount) ||
      exp.total_amount !== exp.subtotal + exp.shipping_fee ||
      !validItems
    ) {
      throw new CommandError(
        "EXPECTED_PRICING_REQUIRED",
        "Thiếu hoặc sai định dạng thông tin giá món, phí vận chuyển và tổng tiền xác nhận.",
        400
      );
    }
  }
  const store = db.stores.find((candidate) => candidate.id === input.store_id && candidate.is_active !== false);
  if (!store) throw new CommandError("STORE_NOT_FOUND", "Store is unavailable.", 404);
  const organizationId = store.organization_id || store.owner_actor_id;
  type ComboComponentEntry = {
    item: OfferItem;
    offerType: string;
    productId?: string;
    productVariantId?: string;
    tracked: boolean;
    bundleQuantity: number;
  };
  const resolved = input.items.map((line) => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new CommandError("INVALID_LINE", "Order quantity must be a positive integer.");
    const offer = db.offers.find((candidate) => candidate.id === line.offer_id && candidate.store_id === store.id && candidate.status === "ACTIVE");
    if (!offer) throw new CommandError("OFFER_NOT_FOUND", "Offer is unavailable.", 404);
    if (offer.is_combo === true && Array.isArray(offer.items) && offer.items.length > 0) {
      if (line.offer_item_id) {
        throw new CommandError("COMBO_WHOLE_BUNDLE_REQUIRED", "Offer nhiều sản phẩm này là Combo trọn gói, bắt buộc mua nguyên bộ.", 409);
      }
      const unitPrice = Number(offer.price);
      if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) throw new CommandError("INVALID_SERVER_PRICE", "Server combo price is invalid.", 409);
      const comboComponents: ComboComponentEntry[] = (offer.items as OfferItem[]).map((comp: OfferItem) => {
        const compType = comp.offer_type || offer.offer_type;
        if (typeof compType !== "string" || !OFFER_TYPES.has(compType)) {
          throw new CommandError("UNKNOWN_STOCK_MAPPING", "Combo item classification is missing or unsupported.", 409);
        }
        const compVariants = comp.variants || [];
        const chosenVariant = compVariants.length ? compVariants[0] : undefined;
        const bundleQuantity = comp.bundle_quantity ?? 1;
        if (!Number.isSafeInteger(bundleQuantity) || bundleQuantity < 1) {
          throw new CommandError("UNKNOWN_STOCK_MAPPING", "Combo bundle quantity is invalid.", 409);
        }
        const compTracked = compType === "PRODUCT" && comp.inventory_tracking === true;
        if (compType === "PRODUCT" && typeof comp.inventory_tracking !== "boolean") {
          throw new CommandError("UNKNOWN_STOCK_MAPPING", "Combo component tracking classification is missing.", 409);
        }
        if (compType === "PRODUCT" && !comp.product_id) {
          throw new CommandError("UNKNOWN_STOCK_MAPPING", "Combo physical component has no canonical product link.", 409);
        }
        return {
          item: comp,
          offerType: compType,
          productId: comp.product_id,
          productVariantId: chosenVariant?.product_variant_id,
          tracked: compTracked,
          bundleQuantity,
        };
      });
      const hasShippable = comboComponents.some((c: { offerType: string }) => c.offerType === "PRODUCT");
      const hasDigital = comboComponents.some((c: { offerType: string }) => c.offerType === "DIGITAL_PRODUCT");
      const hasService = comboComponents.some((c: { offerType: string }) => c.offerType === "SERVICE");
      const primaryCompType = hasShippable ? "PRODUCT" : hasDigital ? "DIGITAL_PRODUCT" : "SERVICE";
      return {
        request: line,
        offer,
        item: offer,
        variant: undefined,
        offerType: primaryCompType,
        productId: undefined,
        productVariantId: undefined,
        tracked: comboComponents.some((c: { tracked: boolean }) => c.tracked),
        unitPrice,
        name: offer.name,
        isCombo: true as const,
        comboComponents,
        hasShippable,
        hasDigital,
        hasService,
      };
    }
    const lineInfo = getOfferLine(offer, line);
    return {
      request: line,
      offer,
      ...lineInfo,
      isCombo: false as const,
      comboComponents: [] as Array<{
        item: OfferItem;
        offerType: string;
        productId?: string;
        productVariantId?: string;
        tracked: boolean;
        bundleQuantity: number;
      }>,
      hasShippable: lineInfo.offerType === "PRODUCT",
      hasDigital: lineInfo.offerType === "DIGITAL_PRODUCT",
      hasService: lineInfo.offerType === "SERVICE",
    };
  });

  const inventoryLines: InventoryLine[] = [];
  const validateAndQueueInventory = (
    offer: Offer,
    compItem: Offer | OfferItem,
    offerType: string,
    productId: string | undefined,
    productVariantId: string | undefined,
    tracked: boolean,
    quantity: number,
    isChildItem: boolean
  ) => {
    if (offerType !== "PRODUCT") return;
    const product = db.products.find((candidate) => candidate.id === productId);
    if (!product || product.organization_id !== organizationId || (product.store_id && product.store_id !== store.id)) {
      throw new CommandError("UNKNOWN_STOCK_MAPPING", "Canonical product does not belong to this seller.", 409);
    }
    if (!isPurchasableProductStatus(product.product_status)) {
      throw new CommandError("PRODUCT_UNAVAILABLE", "Product is not available for purchase.", 409);
    }
    if (product.inventory_tracking !== offer.inventory_tracking && !(isChildItem && (compItem as OfferItem).inventory_tracking === product.inventory_tracking)) {
      throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer and canonical product tracking settings disagree.", 409);
    }
    if (tracked) {
      if (product.inventory_tracking !== true) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Tracked offer is linked to an untracked product.", 409);
      const hasVariants = Boolean(product.variants?.length);
      if (hasVariants && !productVariantId) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer variant has no canonical product variant link.", 409);
      if (!hasVariants && productVariantId) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Offer variant link does not match a product variant.", 409);
      inventoryLines.push({ product_id: product.id, product_variant_id: productVariantId, quantity });
    }
  };

  for (const line of resolved) {
    if (line.isCombo) {
      for (const comp of line.comboComponents) {
        validateAndQueueInventory(
          line.offer,
          comp.item,
          comp.offerType,
          comp.productId,
          comp.productVariantId,
          comp.tracked,
          line.request.quantity * comp.bundleQuantity,
          true
        );
      }
    } else {
      validateAndQueueInventory(
        line.offer,
        line.item,
        line.offerType,
        line.productId,
        line.productVariantId,
        line.tracked,
        line.request.quantity,
        Boolean(line.request.offer_item_id)
      );
    }
  }

  const reservation = reserveTrackedLines(db.products as unknown as InventoryProduct[], organizationId, inventoryLines);
  if (!reservation.ok) {
    const shortages = reservation.shortages.map((item) => {
      const product = db.products.find((candidate) => candidate.id === item.product_id);
      const variant = product?.variants?.find((candidate: any) => candidate.id === item.product_variant_id);
      return { ...item, product_name: product?.name, variant_name: variant?.name };
    });
    throw new CommandError(reservation.code, reservation.code === "PRODUCT_UNAVAILABLE" ? "Some items are currently unavailable." : reservation.code === "INSUFFICIENT_STOCK" ? "Some items exceed available stock." : "Order stock mapping is invalid.", 409, { shortages });
  }

  const now = new Date().toISOString();
  const orderId = `order_${randomUUID()}`;
  const orderNumber = `LOCAL-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
  const orderItems: OrderItem[] = resolved.map((line) => {
    if (line.isCombo) {
      const componentCosts = line.comboComponents.map((comp) => ({
        comp,
        resolved: resolveCanonicalCostPrice(db.products, comp.offerType, store.id, comp.productId, comp.productVariantId),
      }));
      const allDeclared = componentCosts.every((entry) => entry.resolved.cost_price_declared);
      const comboCost = allDeclared
        ? componentCosts.reduce((sum, entry) => sum + (entry.resolved.cost_price || 0) * entry.comp.bundleQuantity, 0)
        : 0;
      return {
        id: `item_${randomUUID()}`,
        order_id: orderId,
        offer_id: line.offer.id,
        offer_type: line.offerType,
        item_name: line.name,
        unit_price: line.unitPrice,
        cost_price: allDeclared ? comboCost : 0,
        cost_price_declared: allDeclared,
        quantity: line.request.quantity,
        total_price: Number.isSafeInteger(line.unitPrice * line.request.quantity) ? line.unitPrice * line.request.quantity : NaN,
        metadata: {
          is_combo: true,
          combo_original_total: line.offer.combo_original_total,
          combo_discount_percent: line.offer.combo_discount_percent,
          combo_components: line.comboComponents.map((comp) => ({
            name: comp.item.name,
            offer_type: comp.offerType,
            bundle_quantity: comp.bundleQuantity,
            product_id: comp.productId,
            product_variant_id: comp.productVariantId,
            inventory_tracking: comp.tracked,
            warehouse_id: comp.productId ? db.products.find((p) => p.id === comp.productId)?.warehouse_id : undefined,
          })),
        },
      };
    }
    const resolvedCost = resolveCanonicalCostPrice(db.products, line.offerType, store.id, line.productId, line.productVariantId);
    return {
      id: `item_${randomUUID()}`, order_id: orderId, offer_id: line.offer.id, variant_id: line.request.variant_id,
      offer_type: line.offerType, item_name: line.name, variant_name: line.variant?.name,
      unit_price: line.unitPrice, cost_price: resolvedCost.cost_price, cost_price_declared: resolvedCost.cost_price_declared,
      quantity: line.request.quantity,
      total_price: Number.isSafeInteger(line.unitPrice * line.request.quantity) ? line.unitPrice * line.request.quantity : NaN,
      metadata: line.offerType === "PRODUCT" ? { product_id: line.productId, product_variant_id: line.productVariantId, warehouse_id: db.products.find((p) => p.id === line.productId)?.warehouse_id, inventory_tracking: line.tracked } : undefined,
    };
  });
  const subtotal = orderItems.reduce((sum, item) => sum + item.total_price, 0);
  if (!Number.isSafeInteger(subtotal)) throw new CommandError("INVALID_TOTAL", "Order total is outside the supported range.");
  const isPickup = fulfillmentMethod === "STORE_PICKUP";
  if (orderItems.some((item) => !Number.isSafeInteger(item.total_price))) throw new CommandError("INVALID_TOTAL", "Order line total is outside the supported range.");
  const primaryOffer = resolved[0].offer;
  const hasShippable = resolved.some((line) => line.hasShippable);
  const hasDigital = resolved.some((line) => line.hasDigital);
  const hasService = resolved.some((line) => line.hasService);
  if (!hasShippable && ["DELIVERY", "STORE_PICKUP", "SHIPPING_QUOTE_LATER"].includes(fulfillmentMethod)) throw new CommandError("FULFILLMENT_NOT_APPLICABLE", "Physical fulfillment is not applicable to service or digital-only orders.", 409);
  if (!hasShippable && hasDigital && !hasService && fulfillmentMethod === "ON_SITE_SERVICE") throw new CommandError("FULFILLMENT_NOT_APPLICABLE", "Digital-only orders cannot use on-site service fulfillment.", 409);
  if (!hasShippable && hasService && !hasDigital && fulfillmentMethod === "DIGITAL") throw new CommandError("FULFILLMENT_NOT_APPLICABLE", "Service-only orders cannot use digital fulfillment.", 409);
  if (hasShippable && ["ON_SITE_SERVICE", "DIGITAL", "NO_DELIVERY"].includes(fulfillmentMethod)) throw new CommandError("FULFILLMENT_NOT_APPLICABLE", "A physical item requires a supported shipping or pickup method.", 409);
  if (resolved.some((line) => stable(line.offer.fulfillment_override || {}) !== stable(primaryOffer.fulfillment_override || {}))) throw new CommandError("MIXED_FULFILLMENT_POLICY", "Items with different fulfillment policies require separate orders.", 409);
  const shippingResult = ShippingCalculationService.calculate({ store, items: resolved.map((line) => ({ id: line.offer.id, name: line.name, price: line.unitPrice, quantity: line.request.quantity, offer_type: line.offerType, fulfillment_type: (line.offer as any).fulfillment_type })), subtotal, delivery_address: input.shipping_address as any, selected_method_id: input.shipping_method_id, shipping_methods: db.shippingMethods || [], shipping_zones: db.shippingZones || [], offer_fulfillment_override: primaryOffer.fulfillment_override });
  const selectedShipping = shippingResult.selected_option;
  if (hasShippable && !selectedShipping) throw new CommandError("FULFILLMENT_UNAVAILABLE", "No server-approved fulfillment option is available.", 409);
  if (input.shipping_method_id && selectedShipping?.method_id !== input.shipping_method_id) throw new CommandError("FULFILLMENT_UNAVAILABLE", "Selected shipping method is not available for this order.", 409);
  if (isPickup && selectedShipping?.method_type !== "PICKUP") throw new CommandError("FULFILLMENT_UNAVAILABLE", "Pickup is disabled or unavailable.", 409);
  const isQuoteLater = fulfillmentMethod === "SHIPPING_QUOTE_LATER" || selectedShipping?.is_quote_later === true;
  const shippingFee = isPickup || isQuoteLater || !shippingResult.requires_shipping ? 0 : shippingResult.final_shipping_fee;
  if (!Number.isSafeInteger(shippingFee) || shippingFee < 0) throw new CommandError("INVALID_SHIPPING_FEE", "Store shipping configuration is invalid.", 409);

  // Server-side price & total verification against buyer's confirmed snapshot (DEC-MUA-02C)
  if (rawInput.expected_pricing && typeof rawInput.expected_pricing === "object") {
    const exp = rawInput.expected_pricing;
    const serverTotal = subtotal + shippingFee;
    let priceChanged = false;
    if (typeof exp.subtotal === "number" && exp.subtotal !== subtotal) priceChanged = true;
    if (typeof exp.shipping_fee === "number" && exp.shipping_fee !== shippingFee) priceChanged = true;
    if (typeof exp.total_amount === "number" && exp.total_amount !== serverTotal) priceChanged = true;
    if (Array.isArray(exp.items) && exp.items.length === resolved.length) {
      for (let idx = 0; idx < resolved.length; idx++) {
        if (typeof exp.items[idx]?.unit_price === "number" && exp.items[idx].unit_price !== resolved[idx].unitPrice) {
          priceChanged = true;
          break;
        }
      }
    }
    if (priceChanged) {
      throw new CommandError(
        "PRICE_CHANGED",
        "Giá sản phẩm hoặc phí vận chuyển đã thay đổi. Vui lòng kiểm tra lại tổng tiền mới và xác nhận lại.",
        409,
        {
          current_subtotal: subtotal,
          current_shipping_fee: shippingFee,
          current_total_amount: serverTotal,
          items: orderItems.map((it) => ({
            offer_id: it.offer_id,
            variant_id: it.variant_id,
            unit_price: it.unit_price,
            quantity: it.quantity,
          })),
        }
      );
    }
  }
  const configuredFulfillment = FulfillmentService.getEffectiveFulfillmentMethods(store, primaryOffer, subtotal, input.shipping_address?.province);
  if (hasShippable && !configuredFulfillment.methods.some((method) => method.type === fulfillmentMethod) && fulfillmentMethod !== "SHIPPING_QUOTE_LATER") throw new CommandError("FULFILLMENT_DISABLED", "Selected fulfillment method is disabled.", 409);
  const paymentMethod = input.payment_method === "BANK_TRANSFER" ? "VIETQR" : input.payment_method;
  const effectivePayment = PaymentSettingsService.getEffectivePaymentMethods(store, primaryOffer, db.paymentAccounts || []);
  if (!effectivePayment.methods.some((method) => method.type === paymentMethod)) throw new CommandError("PAYMENT_DISABLED", "Selected payment method is disabled.", 409);
  const compatibility = PaymentSettingsService.validatePaymentFulfillmentCompatibility(paymentMethod, fulfillmentMethod);
  if (!compatibility.isValid) throw new CommandError("PAYMENT_FULFILLMENT_CONFLICT", compatibility.errorMessage || "Payment method does not match fulfillment.", 409);
  const activePaymentAccount = effectivePayment.active_account;
  const paymentSnapshot = PaymentSettingsService.createOrderPaymentSnapshot(paymentMethod, subtotal + shippingFee, activePaymentAccount, primaryOffer.payment_override);
  const qrSupported = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(paymentMethod);
  const resolvedQrAssetId = (() => {
    const rawUrl = activePaymentAccount?.qr_image_url || "";
    const match = rawUrl.match(/[?&]asset_id=([^&]+)/);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
    return undefined;
  })();
  if (qrSupported && activePaymentAccount?.qr_image_url && paymentSnapshot.bank_account_snapshot) {
    (paymentSnapshot.bank_account_snapshot as Record<string, unknown>).qr_image_url =
      activePaymentAccount.qr_image_url;
  }
  const payableAmount = paymentMethod === "DEPOSIT" && paymentSnapshot.deposit_amount ? paymentSnapshot.deposit_amount : subtotal + shippingFee;
  const qrCodeUrl = qrSupported
    ? buildVietQrUrl(payableAmount, orderNumber, paymentSnapshot.bank_account_snapshot || store.payment_settings)
    : undefined;
  const shippingSnapshot = ShippingCalculationService.createSnapshot(selectedShipping, shippingResult.requires_shipping);
  const fulfillmentSnapshot = hasShippable
    ? FulfillmentService.createOrderFulfillmentSnapshot(fulfillmentMethod, store, primaryOffer, subtotal, input.shipping_address?.province)
    : { method_type: fulfillmentMethod, method_name: fulfillmentMethod === "ON_SITE_SERVICE" ? "Dịch vụ" : fulfillmentMethod === "DIGITAL" ? "Giao hàng số" : "Không cần giao hàng", fee_rule_type: "FREE" as const, base_shipping_fee: 0, shipping_discount: 0, final_shipping_fee: 0 };
  const buyerUserId = actor.user_id || actor.user?.id || undefined;
  const order: Order = {
    id: orderId, organization_id: organizationId, store_id: store.id, order_number: orderNumber,
    source_type: "SOURCE_OFFER", buyer_user_id: buyerUserId, customer_name: input.customer_name, customer_phone: input.customer_phone,
    customer_email: input.customer_email, buyer_participant_type: buyerUserId ? "ACTOR" : "GUEST", has_physical_items: hasShippable,
    order_status: "NEW", payment_status: paymentSnapshot.payment_status, subtotal, discount_amount: 0, shipping_fee: shippingFee, total_amount: subtotal + shippingFee,
    shipping_status: isPickup ? "PICKUP_PENDING" : isQuoteLater ? "QUOTING" : shippingSnapshot.shipping_status, shipping_snapshot: shippingSnapshot, payment_snapshot: paymentSnapshot, payment: { id: `pay_${randomUUID()}`, organization_id: organizationId, order_id: orderId, payment_method: input.payment_method as any, payment_status: paymentSnapshot.payment_status, amount: subtotal + shippingFee, currency: "VND", provider: "LOCAL", qr_code_url: qrCodeUrl, created_at: now, updated_at: now }, fulfillment_snapshot: fulfillmentSnapshot,
    shipping_address: input.shipping_address, customer_notes: input.customer_notes, version: 1, items: orderItems, metadata: { created_by_scope_id: actor.scope_id, reservation_stock_keys: reservation.ok ? reservation.stock_keys : [], ...(qrSupported && activePaymentAccount?.id && !activePaymentAccount.id.startsWith("legacy-") ? { payment_account_id: activePaymentAccount.id } : {}), ...(qrSupported && resolvedQrAssetId ? { qr_asset_id: resolvedQrAssetId } : {}) }, created_at: now, updated_at: now,
  };
  db.products = reservation.ok ? reservation.products as unknown as Product[] : db.products;
  db.orders.unshift(order);
  db.inventoryMovements ||= [];
  const movementGroups = new Map<string, { product: Product; variantId?: string; quantity: number }>();
  for (const invLine of inventoryLines) {
    const product = db.products.find((candidate) => candidate.id === invLine.product_id)!;
    const groupKey = `${product.id}\u0000${invLine.product_variant_id || "DEFAULT"}`;
    const group = movementGroups.get(groupKey) || { product, variantId: invLine.product_variant_id, quantity: 0 };
    group.quantity += invLine.quantity;
    movementGroups.set(groupKey, group);
  }
  for (const { product, variantId, quantity } of movementGroups.values()) {
    const target: any = variantId ? product.variants?.find((candidate) => candidate.id === variantId) : product;
    const afterReserved = Number(target.reserved_quantity);
    const onHand = Number(target.on_hand_quantity);
    db.inventoryMovements.push({ id: `movement_${randomUUID()}`, organization_id: organizationId, store_id: store.id, warehouse_id: product.warehouse_id, product_id: product.id, product_variant_id: variantId, movement_type: "RESERVATION", quantity, available_before: onHand - (afterReserved - quantity), available_after: Number(target.available_quantity), on_hand_before: onHand, on_hand_after: onHand, reserved_before: afterReserved - quantity, reserved_after: afterReserved, reference_type: "ORDER", reference_id: order.id, business_event_key: `order:${order.id}:reserve:${product.id}:${variantId || "DEFAULT"}`, created_by: actor.actor_id, created_at: now });
  }
  db.idempotency_records ||= {};
  const key = operationKey(actor.scope_id, "ORDER_CREATE", input.client_operation_id);
  db.idempotency_records[key] = { scope_id: actor.scope_id, action_type: "ORDER_CREATE", client_operation_id: input.client_operation_id, request_hash: hash(input), status: "COMMITTED", resource_type: "ORDER", resource_id: order.id, response_status: 201, response_payload: { order }, created_at: now, updated_at: now };
  return order;
}

function collectOrderStockTargets(
  db: Db,
  items: OrderItem[] | undefined
): Map<string, { product: Product; variantId?: string; quantity: number }> {
  const groups = new Map<string, { product: Product; variantId?: string; quantity: number }>();
  const pushTarget = (productId: unknown, variantId: unknown, quantity: number) => {
    const product = db.products.find((candidate) => candidate.id === productId);
    if (variantId !== undefined && typeof variantId !== "string") {
      throw new CommandError("UNKNOWN_STOCK_MAPPING", "Order variant mapping is invalid.", 409);
    }
    const variant =
      typeof variantId === "string"
        ? product?.variants?.find((candidate: any) => candidate.id === variantId)
        : undefined;
    if (!product || (variantId && !variant) || (!variantId && product.variants?.length)) {
      throw new CommandError("UNKNOWN_STOCK_MAPPING", "Order product/variant mapping is missing or ambiguous.", 409);
    }
    const key = `${product.id}\u0000${variantId || "DEFAULT"}`;
    const group = groups.get(key) || { product, variantId, quantity: 0 };
    group.quantity += quantity;
    if (!Number.isSafeInteger(group.quantity)) {
      throw new CommandError("STOCK_INVARIANT", "Aggregate order quantity is invalid.", 409);
    }
    groups.set(key, group as { product: Product; variantId?: string; quantity: number });
  };

  for (const item of items || []) {
    if (item.metadata?.is_combo === true && Array.isArray(item.metadata?.combo_components)) {
      for (const comp of item.metadata.combo_components as Array<Record<string, unknown>>) {
        if (comp.offer_type !== "PRODUCT") continue;
        if (comp.inventory_tracking === false) continue;
        if (comp.inventory_tracking !== true) {
          throw new CommandError("UNKNOWN_STOCK_MAPPING", "Combo stock tracking classification is unknown.", 409);
        }
        const qtyPerBundle = Number(comp.bundle_quantity ?? 1);
        const totalCompQty = item.quantity * (Number.isSafeInteger(qtyPerBundle) && qtyPerBundle > 0 ? qtyPerBundle : 1);
        pushTarget(comp.product_id, comp.product_variant_id, totalCompQty);
      }
      continue;
    }
    if (item.offer_type !== "PRODUCT") continue;
    if (item.metadata?.inventory_tracking === false) continue;
    if (item.metadata?.inventory_tracking !== true) {
      throw new CommandError("UNKNOWN_STOCK_MAPPING", "Legacy order tracking classification is unknown.", 409);
    }
    pushTarget(item.metadata?.product_id, item.metadata?.product_variant_id, item.quantity);
  }
  return groups;
}

export function transitionOrder(db: Db, actor: Actor, input: { order_id: string; target_status: string; expected_version: number; client_operation_id: string }): Order {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  if (!input || typeof input.order_id !== "string" || typeof input.client_operation_id !== "string" || !Number.isSafeInteger(input.expected_version)) throw new CommandError("INVALID_TRANSITION", "Malformed transition request.");
  const replay = mismatchOrReplay(db, actor.scope_id, "ORDER_TRANSITION", input.client_operation_id, input);
  if (replay) return replay;
  const order = db.orders.find((candidate) => candidate.id === input.order_id);
  if (!order) throw new CommandError("ORDER_NOT_FOUND", "Order not found.", 404);
  if (order.organization_id !== actor.actor_id && order.store_id !== actor.scope_id.replace(/^seller:/, "")) {
    const store = db.stores.find((candidate) => candidate.id === order.store_id);
    if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) throw new CommandError("ORDER_FORBIDDEN", "Order is outside this seller scope.", 403);
  }
  if (order.order_status === input.target_status) return order;
  if (input.expected_version !== order.version) throw new CommandError("VERSION_CONFLICT", "Order changed; refresh before retrying.", 409);
  if (!(ORDER_TRANSITIONS[order.order_status] || []).includes(input.target_status)) throw new CommandError("INVALID_TRANSITION", "Order status transition is not allowed.", 409);
  if ((input.target_status === "DELIVERING" || input.target_status === "COMPLETED") && order.shipping_status === "QUOTING") {
    throw new CommandError("SHIPPING_QUOTE_PENDING", "Shipping quote must be confirmed before delivery or completion.", 409);
  }
  const now = new Date().toISOString();
  const pickup = order.fulfillment_snapshot?.method_type === "STORE_PICKUP";
  const noDelivery = !order.has_physical_items || ["ON_SITE_SERVICE", "DIGITAL", "NO_DELIVERY"].includes(order.fulfillment_snapshot?.method_type || "");
  if (input.target_status === "DELIVERING" && pickup) throw new CommandError("INVALID_TRANSITION", "Pickup orders complete at handover.", 409);
  const deductAtHandover = input.target_status === "DELIVERING" || (input.target_status === "COMPLETED" && pickup);
  if (input.target_status === "DELIVERING") order.shipping_status = "IN_TRANSIT";
  if (input.target_status === "COMPLETED" && !pickup && !noDelivery && order.order_status !== "DELIVERING") throw new CommandError("INVALID_TRANSITION", "Delivery must be handed to the carrier before completion.", 409);
  if (deductAtHandover) {
    const groups = collectOrderStockTargets(db, order.items);
    for (const { product, variantId, quantity } of groups.values()) {
      const variant = variantId ? product.variants?.find((candidate) => candidate.id === variantId) : undefined;
      const target: any = variant || product;
      const onHand = Number(target.on_hand_quantity); const reserved = Number(target.reserved_quantity);
      if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) || onHand < quantity || reserved < quantity) throw new CommandError("STOCK_INVARIANT", "Reserved stock cannot be safely deducted.", 409);
      target.on_hand_quantity = onHand - quantity; target.reserved_quantity = reserved - quantity; target.available_quantity = target.on_hand_quantity - target.reserved_quantity;
      if (variant) {
        product.on_hand_quantity = (product.variants || []).reduce((sum: number, row: any) => sum + Number(row.on_hand_quantity), 0);
        product.reserved_quantity = (product.variants || []).reduce((sum: number, row: any) => sum + Number(row.reserved_quantity), 0);
        product.available_quantity = Number(product.on_hand_quantity) - Number(product.reserved_quantity);
      } else product.available_quantity = Number(product.on_hand_quantity) - Number(product.reserved_quantity);
      syncTrackedProductAvailability(product as unknown as InventoryProduct);
      db.inventoryMovements.push({ id: `movement_${randomUUID()}`, organization_id: order.organization_id, store_id: order.store_id, warehouse_id: product.warehouse_id, product_id: product.id, product_variant_id: variantId, movement_type: "SALE", quantity, available_before: onHand - reserved, available_after: Number(target.available_quantity), on_hand_before: onHand, on_hand_after: Number(target.on_hand_quantity), reserved_before: reserved, reserved_after: Number(target.reserved_quantity), reference_type: "ORDER", reference_id: order.id, business_event_key: `order:${order.id}:sale:${product.id}:${variantId || "DEFAULT"}`, created_by: actor.actor_id, created_at: now });
    }
  }
  if (input.target_status === "COMPLETED") order.shipping_status = pickup ? "READY" : noDelivery ? "NOT_REQUIRED" : "DELIVERED";
  if (input.target_status === "CANCELLED") {
    const releaseGroups = collectOrderStockTargets(db, order.items);
    for (const { product, variantId, quantity } of releaseGroups.values()) {
      const variant = variantId ? product.variants?.find((candidate: any) => candidate.id === variantId) : undefined;
      const target: any = variant || product;
      const onHand = Number(target.on_hand_quantity); const reserved = Number(target.reserved_quantity);
      if (!Number.isSafeInteger(onHand) || onHand < 0 || !Number.isSafeInteger(reserved) || reserved < quantity || reserved > onHand) throw new CommandError("STOCK_INVARIANT", "Reserved quantity cannot be safely released.", 409);
    }
    for (const { product, variantId, quantity } of releaseGroups.values()) {
      const variant = variantId ? product.variants?.find((candidate: any) => candidate.id === variantId) : undefined;
      const target: any = variant || product;
      const onHand = Number(target.on_hand_quantity); const reserved = Number(target.reserved_quantity);
      const availableBefore = onHand - reserved;
      target.reserved_quantity = reserved - quantity;
      target.available_quantity = onHand - Number(target.reserved_quantity);
      if (variant) {
        product.reserved_quantity = (product.variants || []).reduce((sum: number, row: any) => sum + Number(row.reserved_quantity), 0);
        product.available_quantity = Number(product.on_hand_quantity) - Number(product.reserved_quantity);
      } else {
        product.available_quantity = Number(product.on_hand_quantity) - Number(product.reserved_quantity);
      }
      syncTrackedProductAvailability(product as unknown as InventoryProduct);
      db.inventoryMovements.push({ id: `movement_${randomUUID()}`, organization_id: order.organization_id, store_id: order.store_id, warehouse_id: product.warehouse_id, product_id: product.id, product_variant_id: variantId, movement_type: "RESERVATION_RELEASE", quantity, available_before: availableBefore, available_after: Number(target.available_quantity), on_hand_before: onHand, on_hand_after: onHand, reserved_before: reserved, reserved_after: Number(target.reserved_quantity), reference_type: "ORDER", reference_id: order.id, business_event_key: `order:${order.id}:release:${product.id}:${variantId || "DEFAULT"}`, created_by: actor.actor_id, created_at: now });
    }
  }
  order.order_status = input.target_status as any;
  order.version = (order.version || 0) + 1;
  order.updated_at = now;
  const idemKey = operationKey(actor.scope_id, "ORDER_TRANSITION", input.client_operation_id);
  db.idempotency_records[idemKey] = { scope_id: actor.scope_id, action_type: "ORDER_TRANSITION", client_operation_id: input.client_operation_id, request_hash: hash(input), status: "COMMITTED", resource_type: "ORDER", resource_id: order.id, response_payload: { order: structuredClone(order) }, created_at: now, updated_at: now };
  return order;
}

export function markOrderDeliveredBySeller(
  db: Db,
  actor: Actor,
  input: { order_id: string }
): Order {
  if (actor.role !== "seller") {
    throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  }
  const order = db.orders.find((candidate) => candidate.id === input.order_id);
  if (!order) {
    throw new CommandError("ORDER_NOT_FOUND", "Không tìm thấy đơn hàng.", 404);
  }
  if (order.organization_id !== actor.actor_id && order.store_id !== actor.scope_id.replace(/^seller:/, "")) {
    const store = db.stores.find((candidate) => candidate.id === order.store_id);
    if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) {
      throw new CommandError("ORDER_FORBIDDEN", "Đơn hàng không thuộc cửa hàng của bạn.", 403);
    }
  }
  if (order.order_status !== "DELIVERING") {
    throw new CommandError("INVALID_TRANSITION", "Chỉ có thể báo đã giao khi đơn đang ở trạng thái Đang giao hàng.", 409);
  }
  const now = new Date().toISOString();
  const autoCompleteAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  order.shipping_status = "DELIVERED";
  order.metadata = {
    ...(order.metadata || {}),
    delivery_confirmation: {
      ...((order.metadata?.delivery_confirmation as Record<string, unknown>) || {}),
      seller_delivered_at: now,
      auto_complete_at: autoCompleteAt,
    },
  };
  order.timeline = [
    ...(Array.isArray(order.timeline) ? order.timeline : []),
    {
      status: "DELIVERING",
      timestamp: now,
      note: "Người bán đã báo giao hàng thành công — chờ khách hàng xác nhận đã nhận.",
    },
  ];
  order.version = (order.version || 0) + 1;
  order.updated_at = now;
  return order;
}

export function confirmBuyerOrderReceipt(
  db: Db,
  input: { order_id_or_number: string; buyer_user_id: string }
): { order: Order } {
  const order = db.orders.find(
    (candidate) =>
      candidate.id === input.order_id_or_number ||
      candidate.order_number === input.order_id_or_number
  );
  if (!order) {
    throw new CommandError("ORDER_NOT_FOUND", "Không tìm thấy đơn hàng.", 404);
  }
  if (!order.buyer_user_id || order.buyer_user_id !== input.buyer_user_id) {
    throw new CommandError("ORDER_FORBIDDEN", "Bạn không có quyền xác nhận đơn hàng này.", 403);
  }
  if (order.order_status === "COMPLETED") {
    return { order };
  }
  if (order.order_status !== "DELIVERING") {
    throw new CommandError(
      "INVALID_TRANSITION",
      "Chỉ có thể xác nhận đã nhận hàng khi đơn đang ở trạng thái Đang giao hàng.",
      409
    );
  }
  const now = new Date().toISOString();
  order.order_status = "COMPLETED";
  order.shipping_status = "DELIVERED";
  order.metadata = {
    ...(order.metadata || {}),
    delivery_confirmation: {
      ...((order.metadata?.delivery_confirmation as Record<string, unknown>) || {}),
      buyer_confirmed_at: now,
      confirmed_by: input.buyer_user_id,
    },
  };
  order.timeline = [
    ...(Array.isArray(order.timeline) ? order.timeline : []),
    {
      status: "COMPLETED",
      timestamp: now,
      note: "Khách hàng đã xác nhận nhận được hàng.",
    },
  ];
  order.version = (order.version || 0) + 1;
  order.updated_at = now;
  return { order };
}

export function restockProduct(db: Db, actor: Actor, input: { product_id: string; product_variant_id?: string; quantity: number; client_operation_id: string }) {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0 || !input.client_operation_id) throw new CommandError("INVALID_RESTOCK", "A positive integer and durable operation ID are required.");
  const replay = mismatchOrReplay(db, actor.scope_id, "RESTOCK", input.client_operation_id, input);
  if (replay) return replay;
  const product = db.products.find((candidate) => candidate.id === input.product_id);
  if (!product || product.inventory_tracking !== true) throw new CommandError("PRODUCT_NOT_TRACKED", "Tracked product is unavailable.", 404);
  const store = db.stores.find((candidate) => candidate.id === product.store_id);
  if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id && product.organization_id !== actor.actor_id)) throw new CommandError("PRODUCT_FORBIDDEN", "Product is outside this seller scope.", 403);
  const variant = input.product_variant_id ? product.variants?.find((candidate: any) => candidate.id === input.product_variant_id) : undefined;
  if ((input.product_variant_id && !variant) || (!input.product_variant_id && product.variants?.length)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Restock variant mapping is missing or ambiguous.", 409);
  const target: any = variant || product;
  const onHand = Number(target.on_hand_quantity); const reserved = Number(target.reserved_quantity);
  if (!Number.isSafeInteger(onHand) || onHand < 0 || !Number.isSafeInteger(reserved) || reserved < 0 || reserved > onHand || !Number.isSafeInteger(onHand + input.quantity)) throw new CommandError("STOCK_INVARIANT", "Stock counters cannot be safely updated.", 409);
  const availableBefore = onHand - reserved;
  target.on_hand_quantity = onHand + input.quantity;
  target.available_quantity = Number(target.on_hand_quantity) - reserved;
  if (variant) {
    product.on_hand_quantity = (product.variants || []).reduce((sum: number, row: any) => sum + Number(row.on_hand_quantity), 0);
    product.reserved_quantity = (product.variants || []).reduce((sum: number, row: any) => sum + Number(row.reserved_quantity), 0);
    product.available_quantity = product.on_hand_quantity - product.reserved_quantity;
  } else product.available_quantity = target.on_hand_quantity - target.reserved_quantity;
  syncTrackedProductAvailability(product as unknown as InventoryProduct);
  const now = new Date().toISOString();
  const available = Number(target.on_hand_quantity) - Number(target.reserved_quantity);
  const result = { product_id: product.id, product_variant_id: input.product_variant_id, on_hand_quantity: target.on_hand_quantity, reserved_quantity: target.reserved_quantity, available_quantity: available, product_on_hand_quantity: product.on_hand_quantity, product_reserved_quantity: product.reserved_quantity, product_available_quantity: product.available_quantity };
  db.inventoryMovements.push({ id: `movement_${randomUUID()}`, organization_id: product.organization_id, store_id: product.store_id, warehouse_id: product.warehouse_id, product_id: product.id, product_variant_id: input.product_variant_id, movement_type: "RESTOCK", quantity: input.quantity, available_before: availableBefore, available_after: available, on_hand_before: onHand, on_hand_after: Number(target.on_hand_quantity), reserved_before: reserved, reserved_after: Number(target.reserved_quantity), reference_type: "RESTOCK", reference_id: input.client_operation_id, business_event_key: `restock:${actor.scope_id}:${input.client_operation_id}`, created_by: actor.actor_id, created_at: now });
  const key = operationKey(actor.scope_id, "RESTOCK", input.client_operation_id);
  db.idempotency_records[key] = { scope_id: actor.scope_id, action_type: "RESTOCK", client_operation_id: input.client_operation_id, request_hash: hash(input), status: "COMMITTED", resource_type: "PRODUCT", resource_id: product.id, response_payload: { result }, created_at: now, updated_at: now };
  return result;
}

export function recordPayment(db: Db, actor: Actor, input: { order_id: string; amount: number; provider_reference: string; payment_method: PaymentMethod; client_operation_id: string; is_simulation?: boolean }) {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Chỉ chủ shop mới có quyền xác nhận đã thu tiền đơn hàng.", 403);
  if (!input || !Number.isSafeInteger(input.amount) || input.amount <= 0 || !input.order_id || !input.provider_reference || !input.client_operation_id) throw new CommandError("INVALID_PAYMENT", "Malformed payment confirmation.");
  if (input.is_simulation !== true) throw new CommandError("SIMULATION_ONLY", "Local Test Pay must be marked as a simulation.", 403);
  const replay = mismatchOrReplay(db, actor.scope_id, "PAYMENT", input.client_operation_id, input);
  if (replay) return replay;
  const order = db.orders.find((candidate) => candidate.id === input.order_id || candidate.order_number === input.order_id);
  if (!order) throw new CommandError("ORDER_NOT_FOUND", "Order not found.", 404);
  const store = db.stores.find((candidate) => candidate.id === order.store_id);
  if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id && order.organization_id !== actor.actor_id)) throw new CommandError("ORDER_FORBIDDEN", "Order is outside this seller scope.", 403);
  const existingRef = db.ledger.find((entry) => entry.provider_reference === input.provider_reference || entry.idempotency_key === `provider:${input.provider_reference}`);
  if (existingRef) {
    if (existingRef.reference_id !== order.id || existingRef.amount !== input.amount) throw new CommandError("PROVIDER_REFERENCE_CONFLICT", "Provider reference was already used for a different payment.", 409);
    return { order, ledger_entry: existingRef, reconciliation_required: order.order_status === "CANCELLED" };
  }
  if (order.shipping_status === "QUOTING") throw new CommandError("SHIPPING_QUOTE_PENDING", "Shipping quote must be confirmed before payment.", 409);
  if (order.payment_status === "PAID" || order.payment?.payment_status === "PAID") throw new CommandError("ALREADY_PAID", "Order is already fully paid; additional references require manual reconciliation.", 409);
  if (input.amount !== order.total_amount) throw new CommandError("INVALID_AMOUNT", "Payment amount does not match the order total.", 409);
  const now = new Date().toISOString();
  const cancelled = order.order_status === "CANCELLED";
  order.payment_status = "PAID";
  if (order.order_status === "NEW") {
    order.order_status = "CONFIRMED";
  }
  order.payment = { ...(order.payment || {} as any), payment_method: order.payment?.payment_method || input.payment_method, payment_status: "PAID", amount: input.amount, amount_paid: input.amount, provider_reference: input.provider_reference, is_simulation: Boolean(input.is_simulation), paid_at: now, updated_at: now } as any;
  order.payment_snapshot = { ...(order.payment_snapshot || {} as any), method_type: order.payment_snapshot?.method_type || input.payment_method, payment_status: "PAID", amount_paid: input.amount } as any;
  if (cancelled) order.metadata = { ...order.metadata, payment_reconciliation_required: true, payment_reconciliation_reason: "PAYMENT_RECEIVED_AFTER_CANCELLATION", payment_reconciliation_at: now };
  order.version = (order.version || 0) + 1;
  order.updated_at = now;
  const ledger = { id: `led_local_${randomUUID()}`, organization_id: order.organization_id || store.organization_id || store.owner_actor_id || actor.actor_id, store_id: order.store_id, order_id: order.id, entry_type: "PAYMENT_RECEIVED", direction: "CREDIT", amount: input.amount, reference_type: "ORDER", reference_id: order.id, provider_reference: input.provider_reference, description: `Thu tiền đơn ${order.order_number}`, is_simulation: Boolean(input.is_simulation), idempotency_key: `provider:${input.provider_reference}`, created_at: now };
  db.ledger.push(ledger as any);
  const result = { order: structuredClone(order), ledger_entry: ledger, reconciliation_required: cancelled };
  const key = operationKey(actor.scope_id, "PAYMENT", input.client_operation_id);
  db.idempotency_records[key] = { scope_id: actor.scope_id, action_type: "PAYMENT", client_operation_id: input.client_operation_id, request_hash: hash(input), status: "COMMITTED", resource_type: "ORDER", resource_id: order.id, response_payload: result, created_at: now, updated_at: now };
  return result;
}

/**
 * Buyer marks "Khách báo đã chuyển" on their own order.
 * Records payment_claim without changing order payment_status to PAID or writing Ledger.
 */
export function recordBuyerPaymentClaim(
  db: Db,
  input: { order_id_or_number: string; buyer_user_id: string; note?: string }
): { order: Order } {
  if (!input.buyer_user_id) {
    throw new CommandError("AUTH_SESSION_REQUIRED", "Vui lòng đăng nhập.", 401);
  }
  const order = db.orders.find(
    (candidate) => candidate.id === input.order_id_or_number || candidate.order_number === input.order_id_or_number
  );
  if (!order) throw new CommandError("ORDER_NOT_FOUND", "Không tìm thấy đơn hàng.", 404);
  if (!order.buyer_user_id || order.buyer_user_id !== input.buyer_user_id) {
    throw new CommandError("ORDER_FORBIDDEN", "Bạn không có quyền cập nhật đơn hàng này.", 403);
  }
  if (order.order_status === "CANCELLED") {
    throw new CommandError("ORDER_CANCELLED", "Không thể báo đã chuyển cho đơn hàng đã hủy.", 409);
  }
  const method = order.payment_snapshot?.method_type || order.payment?.payment_method || "COD";
  if (!["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(method)) {
    throw new CommandError(
      "PAYMENT_CLAIM_NOT_APPLICABLE",
      "Chỉ đơn hàng thanh toán chuyển khoản mới hỗ trợ báo đã chuyển.",
      409
    );
  }
  if (order.payment_status === "PAID" || order.payment?.payment_status === "PAID") {
    throw new CommandError("ALREADY_PAID", "Đơn hàng đã được xác nhận thanh toán.", 409);
  }
  const now = new Date().toISOString();
  const cleanNote = typeof input.note === "string" ? input.note.trim().slice(0, 300) : undefined;
  const claim = {
    status: "CLAIMED" as const,
    claimed_at: now,
    claimed_by_user_id: input.buyer_user_id,
    ...(cleanNote ? { note: cleanNote } : {}),
  };
  order.payment_claim = claim;
  order.metadata = {
    ...(order.metadata || {}),
    payment_claim: claim,
    payment_claim_status: "CLAIMED",
  };
  order.version = (order.version || 1) + 1;
  order.updated_at = now;
  return { order: structuredClone(order) };
}

/**
 * Seller issues a replacement payment instruction (QD-08).
 * Keeps immutable payment_snapshot intact and records replacement + audit trail in metadata.
 */
export function issueReplacementPaymentInstruction(
  db: Db,
  actor: Actor,
  input: {
    order_id: string;
    payment_account_id?: string;
    bank_name?: string;
    account_number?: string;
    account_holder?: string;
    qr_image_url?: string;
    transfer_content?: string;
    reason: string;
    created_by_user_id?: string;
  }
): { order: Order } {
  if (actor.role !== "seller") {
    throw new CommandError("SELLER_ROLE_REQUIRED", "Chỉ chủ shop mới có quyền cập nhật hướng dẫn thanh toán thay thế.", 403);
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3) {
    throw new CommandError("REASON_REQUIRED", "Vui lòng nhập lý do phát hành hướng dẫn thanh toán thay thế (tối thiểu 3 ký tự).", 400);
  }
  const order = db.orders.find(
    (candidate) => candidate.id === input.order_id || candidate.order_number === input.order_id
  );
  if (!order) throw new CommandError("ORDER_NOT_FOUND", "Không tìm thấy đơn hàng.", 404);
  const store = db.stores.find((candidate) => candidate.id === order.store_id);
  if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id && order.organization_id !== actor.actor_id)) {
    throw new CommandError("ORDER_FORBIDDEN", "Đơn hàng không thuộc phạm vi cửa hàng của bạn.", 403);
  }
  if (order.order_status === "CANCELLED") {
    throw new CommandError("ORDER_CANCELLED", "Không thể đổi hướng dẫn thanh toán cho đơn đã hủy.", 409);
  }
  if (order.payment_status === "PAID" || order.payment?.payment_status === "PAID") {
    throw new CommandError("ALREADY_PAID", "Đơn hàng đã thanh toán, không thể đổi hướng dẫn thanh toán.", 409);
  }

  const selectedAcc = input.payment_account_id
    ? (db.paymentAccounts || []).find((a) => a.id === input.payment_account_id)
    : undefined;
  if (input.payment_account_id && (!selectedAcc || (selectedAcc.actor_id !== store.owner_actor_id && selectedAcc.actor_id !== store.organization_id))) {
    throw new CommandError("PAYMENT_ACCOUNT_NOT_FOUND", "Không tìm thấy tài khoản ngân hàng hợp lệ của cửa hàng.", 404);
  }
  if (selectedAcc?.verification_status === "SUSPENDED") {
    throw new CommandError("PAYMENT_ACCOUNT_SUSPENDED", "Không thể chọn tài khoản đang tạm ngưng làm hướng dẫn thay thế.", 409);
  }

  const bankName = (selectedAcc?.bank_short_name || selectedAcc?.bank_name || input.bank_name || "").trim();
  const accountNumber = (selectedAcc?.account_number || input.account_number || "").trim();
  const accountHolder = (selectedAcc?.account_name || input.account_holder || "").trim();
  const qrImageUrl = selectedAcc?.qr_image_url || (typeof input.qr_image_url === "string" ? input.qr_image_url.trim() : undefined);

  if (!bankName || !accountNumber || !accountHolder) {
    throw new CommandError("INVALID_PAYMENT_INSTRUCTION", "Thiếu thông tin ngân hàng, số tài khoản hoặc chủ tài khoản thay thế.", 400);
  }

  const now = new Date().toISOString();
  const transferContent =
    (typeof input.transfer_content === "string" && input.transfer_content.trim()) ||
    (typeof order.metadata?.transfer_note === "string" && order.metadata.transfer_note) ||
    order.order_number;

  const replacement = {
    ...(selectedAcc ? { payment_account_id: selectedAcc.id, bank_bin: selectedAcc.bank_bin } : {}),
    bank_name: bankName,
    account_number: accountNumber,
    account_holder: accountHolder,
    ...(qrImageUrl ? { qr_image_url: qrImageUrl } : {}),
    transfer_content: transferContent,
    reason,
    created_at: now,
    created_by_user_id: input.created_by_user_id || actor.user_id || actor.actor_id,
  };

  const prevLog = Array.isArray(order.metadata?.payment_instruction_audit_log)
    ? (order.metadata.payment_instruction_audit_log as unknown[])
    : [];

  order.metadata = {
    ...(order.metadata || {}),
    active_payment_instruction: replacement,
    payment_instruction_audit_log: [
      ...prevLog,
      {
        action: "REPLACEMENT_ISSUED",
        at: now,
        by: replacement.created_by_user_id,
        reason,
        payment_account_id: selectedAcc?.id || null,
        bank_name: bankName,
        account_number: accountNumber,
      },
    ],
  };
  order.version = (order.version || 1) + 1;
  order.updated_at = now;
  return { order: structuredClone(order) };
}


export function quoteOrderShipping(
  db: Db,
  actor: Actor,
  input: { order_id: string; shipping_fee: number; quote_notes?: string; expected_version: number; client_operation_id: string }
): Order {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  if (
    !input ||
    typeof input.order_id !== "string" ||
    !input.order_id ||
    typeof input.client_operation_id !== "string" ||
    !input.client_operation_id ||
    input.client_operation_id.length > 160 ||
    !Number.isSafeInteger(input.expected_version) ||
    !Number.isSafeInteger(input.shipping_fee) ||
    input.shipping_fee < 0
  ) {
    throw new CommandError("INVALID_SHIPPING_QUOTE", "Valid order ID, non-negative integer shipping fee, expected version, and operation ID are required.");
  }

  const replay = mismatchOrReplay(db, actor.scope_id, "ORDER_SHIPPING_QUOTE", input.client_operation_id, input);
  if (replay) return replay;

  const order = db.orders.find((candidate) => candidate.id === input.order_id);
  if (!order) throw new CommandError("ORDER_NOT_FOUND", "Order not found.", 404);

  if (order.organization_id !== actor.actor_id && order.store_id !== actor.scope_id.replace(/^seller:/, "")) {
    const store = db.stores.find((candidate) => candidate.id === order.store_id);
    if (!store || (store.owner_actor_id !== actor.actor_id && store.organization_id !== actor.actor_id)) {
      throw new CommandError("ORDER_FORBIDDEN", "Order is outside this seller scope.", 403);
    }
  }

  const isQuoteLaterOrder =
    order.shipping_status === "QUOTING" ||
    order.shipping_snapshot?.method_type === "QUOTE_LATER" ||
    order.fulfillment_snapshot?.method_type === "SHIPPING_QUOTE_LATER";
  if (!isQuoteLaterOrder) {
    throw new CommandError("SHIPPING_QUOTE_NOT_APPLICABLE", "Order is not configured for quote-later shipping.", 409);
  }

  const isPaid = order.payment_status === "PAID" || order.payment?.payment_status === "PAID";
  if (isPaid || ["DELIVERING", "COMPLETED", "CANCELLED"].includes(order.order_status)) {
    throw new CommandError("ORDER_SHIPPING_QUOTE_LOCKED", "Shipping quote cannot be changed after payment, handover, completion, or cancellation.", 409);
  }

  if (input.expected_version !== order.version) {
    throw new CommandError("VERSION_CONFLICT", "Order changed; refresh before retrying.", 409);
  }

  const newTotal = order.subtotal - (order.discount_amount || 0) + (order.tax_amount || 0) + input.shipping_fee;
  if (!Number.isSafeInteger(newTotal) || newTotal < 0) {
    throw new CommandError("INVALID_TOTAL", "Order total is outside the supported range.");
  }

  const now = new Date().toISOString();
  order.shipping_fee = input.shipping_fee;
  order.total_amount = newTotal;
  order.shipping_status = "QUOTED";
  order.shipping_snapshot = {
    ...(order.shipping_snapshot || {
      method_name: "Báo phí vận chuyển sau",
      method_type: "QUOTE_LATER",
      fulfillment_type: "SHIPPING",
      shipping_discount: 0,
    }),
    method_type: order.shipping_snapshot?.method_type || "QUOTE_LATER",
    shipping_fee: input.shipping_fee,
    shipping_fee_original: input.shipping_fee,
    shipping_discount: 0,
    shipping_status: "QUOTED",
    quote_notes: input.quote_notes !== undefined ? input.quote_notes : order.shipping_snapshot?.quote_notes,
    quoted_at: now,
    quoted_by: actor.actor_id,
  };
  order.fulfillment_snapshot = {
    ...(order.fulfillment_snapshot || {
      method_type: "SHIPPING_QUOTE_LATER",
      method_name: "Báo phí giao hàng sau",
      fee_rule_type: "QUOTE_LATER",
    }),
    base_shipping_fee: input.shipping_fee,
    shipping_discount: 0,
    final_shipping_fee: input.shipping_fee,
  };
  const quoteStore = db.stores.find((candidate) => candidate.id === order.store_id) || db.stores[0];
  const methodType = (order.payment?.payment_method || order.payment_snapshot?.method_type || "VIETQR") as PaymentMethodType;
  const qrSupported = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(methodType);
  const payableAmount = methodType === "DEPOSIT" && order.payment_snapshot?.deposit_amount ? order.payment_snapshot.deposit_amount : newTotal;
  const bankInfo =
    order.payment_snapshot?.bank_account_snapshot ||
    quoteStore?.payment_settings ||
    db.paymentAccounts?.find(
      (acc) =>
        (acc.actor_id === quoteStore?.owner_actor_id ||
          acc.actor_id === quoteStore?.organization_id ||
          acc.actor_id === order.organization_id) &&
        acc.is_default
    ) ||
    db.paymentAccounts?.find(
      (acc) =>
        acc.actor_id === quoteStore?.owner_actor_id ||
        acc.actor_id === quoteStore?.organization_id ||
        acc.actor_id === order.organization_id
    );
  const updatedQr = qrSupported ? buildVietQrUrl(payableAmount, order.order_number, bankInfo) : undefined;
  if (order.payment) {
    order.payment = {
      ...order.payment,
      amount: newTotal,
      qr_code_url: updatedQr || order.payment.qr_code_url,
      updated_at: now,
    };
  }
  if (order.payment_snapshot) {
    order.payment_snapshot = {
      ...order.payment_snapshot,
      amount_due: newTotal,
    };
  }
  order.version = (order.version || 0) + 1;
  order.updated_at = now;

  db.idempotency_records ||= {};
  const key = operationKey(actor.scope_id, "ORDER_SHIPPING_QUOTE", input.client_operation_id);
  db.idempotency_records[key] = {
    scope_id: actor.scope_id,
    action_type: "ORDER_SHIPPING_QUOTE",
    client_operation_id: input.client_operation_id,
    request_hash: hash(input),
    status: "COMMITTED",
    resource_type: "ORDER",
    resource_id: order.id,
    response_payload: { order: structuredClone(order) },
    created_at: now,
    updated_at: now,
  };
  return order;
}


const VALID_EXPENSE_CATEGORIES = new Set(["DELIVERY", "MARKETING", "RENT", "UTILITIES", "LABOR", "MATERIALS", "OTHER"]);

export function createExpenseCommand(
  db: Db,
  actor: Actor,
  rawInput: {
    client_operation_id: string;
    category: string;
    amount: number;
    paid_at?: string;
    description: string;
    receipt_url?: string;
  }
) {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  if (
    !rawInput ||
    typeof rawInput !== "object" ||
    typeof rawInput.client_operation_id !== "string" ||
    !rawInput.client_operation_id ||
    rawInput.client_operation_id.length > 160 ||
    typeof rawInput.category !== "string" ||
    !VALID_EXPENSE_CATEGORIES.has(rawInput.category) ||
    !Number.isSafeInteger(rawInput.amount) ||
    rawInput.amount <= 0 ||
    typeof rawInput.description !== "string" ||
    !rawInput.description.trim()
  ) {
    throw new CommandError("INVALID_EXPENSE", "Valid operation ID, category, positive integer amount, and non-empty description are required.");
  }

  const input = {
    client_operation_id: rawInput.client_operation_id,
    category: rawInput.category,
    amount: rawInput.amount,
    paid_at: typeof rawInput.paid_at === "string" && rawInput.paid_at.trim() ? rawInput.paid_at.trim() : undefined,
    description: rawInput.description.trim(),
    receipt_url: typeof rawInput.receipt_url === "string" && rawInput.receipt_url.trim() ? rawInput.receipt_url.trim() : undefined,
  };

  const replay = mismatchOrReplay(db, actor.scope_id, "EXPENSE_CREATE", input.client_operation_id, input);
  if (replay) return replay as { expense: any; ledger_entry: any };

  const store = db.stores.find(
    (candidate) =>
      (candidate.owner_actor_id === actor.actor_id || candidate.organization_id === actor.actor_id) &&
      candidate.is_active !== false
  );
  if (!store) throw new CommandError("STORE_NOT_FOUND", "Seller store is unavailable.", 404);

  const organizationId = store.organization_id || store.owner_actor_id || actor.actor_id;
  const now = new Date().toISOString();
  const expense = {
    id: `exp_local_${randomUUID()}`,
    organization_id: organizationId,
    category: input.category,
    amount: input.amount,
    paid_at: input.paid_at || now.split("T")[0],
    description: input.description,
    receipt_url: input.receipt_url,
    created_by: actor.actor_id,
    created_at: now,
  };
  const ledger_entry = {
    id: `led_local_${randomUUID()}`,
    organization_id: organizationId,
    entry_type: "EXPENSE_LOGGED",
    direction: "DEBIT",
    amount: input.amount,
    reference_type: "EXPENSE",
    reference_id: expense.id,
    description: `Chi phí ${expense.category}: ${expense.description}`,
    created_at: now,
  };

  db.expenses ||= [];
  db.ledger ||= [];
  db.expenses.unshift(expense);
  db.ledger.unshift(ledger_entry);

  const result = { expense: structuredClone(expense), ledger_entry: structuredClone(ledger_entry) };
  db.idempotency_records ||= {};
  const key = operationKey(actor.scope_id, "EXPENSE_CREATE", input.client_operation_id);
  db.idempotency_records[key] = {
    scope_id: actor.scope_id,
    action_type: "EXPENSE_CREATE",
    client_operation_id: input.client_operation_id,
    request_hash: hash(input),
    status: "COMMITTED",
    resource_type: "EXPENSE",
    resource_id: expense.id,
    response_payload: result,
    created_at: now,
    updated_at: now,
  };

  return result;
}


export function validateStoreTemplateAssignment(
  db: Db,
  actor: Actor,
  existingStore: any,
  requestedTemplateId: string
) {
  if (actor.role !== "seller") {
    throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  }
  if (
    !existingStore ||
    (existingStore.owner_actor_id !== actor.actor_id && existingStore.organization_id !== actor.actor_id)
  ) {
    throw new CommandError("STORE_FORBIDDEN", "Store is outside this seller scope.", 403);
  }
  const template = STORE_TEMPLATES.find((t) => t.id === requestedTemplateId || t.code === requestedTemplateId);
  if (!template) {
    throw new CommandError("TEMPLATE_NOT_FOUND", "Template not found.", 404);
  }
  if (template.pricing_type === "PAID") {
    const ownerIds = new Set(
      [actor.actor_id, existingStore.owner_actor_id, existingStore.organization_id].filter(Boolean)
    );
    const hasLicense = (db.template_licenses || []).some(
      (lic: any) =>
        lic &&
        lic.status === "ACTIVE" &&
        ownerIds.has(lic.actor_id) &&
        (lic.template_id === template.id || lic.template_code === template.code)
    );
    if (!hasLicense) {
      throw new CommandError(
        "UNAUTHORIZED_TEMPLATE_PURCHASE_REQUIRED",
        `Seller does not own an active license for template ${template.name}`,
        403
      );
    }
  }
  return template;
}

export function applyTemplateToStoreCommand(
  db: Db,
  actor: Actor,
  input: { storeId?: string; templateId?: string }
) {
  if (actor.role !== "seller") {
    throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  }
  if (!input || typeof input.templateId !== "string" || !input.templateId || typeof input.storeId !== "string" || !input.storeId) {
    throw new CommandError("INVALID_TEMPLATE_APPLY", "storeId and templateId are required.", 400);
  }
  const idx = db.stores.findIndex((s) => s.id === input.storeId || s.slug === input.storeId);
  if (idx < 0) {
    throw new CommandError("STORE_NOT_FOUND", "Store not found.", 404);
  }
  const existing = db.stores[idx];
  const template = validateStoreTemplateAssignment(db, actor, existing, input.templateId);
  const now = new Date().toISOString();
  const isTemplateChanging = existing.active_template_id !== template.id;
  const savedStore = {
    ...existing,
    active_template_id: template.id,
    template_version: template.version,
    customization: {
      ...(existing.customization || {}),
      active_template_id: template.id,
      active_template_name: template.name,
      is_premium_template: template.pricing_type === "PAID",
      ...(isTemplateChanging
        ? {
            brand_color:
              template.design_tokens?.color_palette_default?.primary ||
              existing.customization?.brand_color ||
              "#00BB94",
            accent_color:
              template.design_tokens?.color_palette_default?.accent ||
              existing.customization?.accent_color ||
              "#0F172A",
          }
        : {}),
    },
    updated_at: now,
  };
  db.stores[idx] = savedStore;
  return { store: savedStore, appliedTemplate: template };
}

export function purchaseSimulatedTemplateLicenseCommand(
  db: Db,
  actor: Actor,
  input: { templateId?: string }
) {
  if (actor.role !== "seller") {
    throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  }
  if (!input || typeof input.templateId !== "string" || !input.templateId) {
    throw new CommandError("INVALID_TEMPLATE_PURCHASE", "templateId is required.", 400);
  }
  const template = STORE_TEMPLATES.find((t) => t.id === input.templateId || t.code === input.templateId);
  if (!template) {
    throw new CommandError("TEMPLATE_NOT_FOUND", "Template not found.", 404);
  }
  db.template_licenses ||= [];
  const now = new Date().toISOString();
  const existingIdx = db.template_licenses.findIndex(
    (lic: any) => lic.actor_id === actor.actor_id && lic.template_id === template.id
  );
  const license = {
    id: existingIdx >= 0 ? db.template_licenses[existingIdx].id : `lic_local_${randomUUID()}`,
    actor_id: actor.actor_id,
    actor_type: "PERSONAL",
    template_id: template.id,
    template_code: template.code,
    price_paid: template.price || 0,
    status: "ACTIVE",
    purchased_at: existingIdx >= 0 ? db.template_licenses[existingIdx].purchased_at : now,
    updated_at: now,
    simulation_only: true,
  };
  if (existingIdx >= 0) db.template_licenses[existingIdx] = license;
  else db.template_licenses.push(license);
  return { license };
}
