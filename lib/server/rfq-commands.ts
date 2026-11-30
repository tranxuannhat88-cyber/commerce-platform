import { createHash, randomUUID } from "node:crypto";
import type { Order, OrderItem, Quotation, QuotationItem, RequestItem, RequestRFQ } from "@/types";
import type { ServerDatabase } from "./db";
import { isPurchasableProductStatus, reserveTrackedLines, resolveCanonicalCostPrice, type InventoryLine, type InventoryProduct } from "./order-engine.ts";
import { CommandError, buildVietQrUrl } from "./order-commands.ts";

type Actor = { actor_id: string; role: "guest" | "seller"; scope_id: string };
type IdemRecord = { request_hash?: string; status?: string; response_payload?: { request?: RequestRFQ; quotation?: Quotation; order?: Order } };
type RfqDb = ServerDatabase;
export type RequestInput = Omit<RequestRFQ, "id" | "request_number" | "created_at" | "updated_at" | "quotations_count" | "items"> & { client_operation_id: string; items?: Array<Pick<RequestItem, "name" | "quantity" | "unit"> & Partial<Pick<RequestItem, "id" | "request_id" | "description" | "specification" | "target_price" | "attributes" | "created_at">>> };
export type QuoteInput = Omit<Quotation, "id" | "quotation_number" | "created_at" | "updated_at" | "submitted_at" | "version" | "subtotal" | "total" | "items"> & { client_operation_id: string; items: Array<Pick<QuotationItem, "request_item_id" | "unit_price" | "offer_type" | "product_id" | "product_variant_id" | "offer_id">> };

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function hash(value: unknown) { return createHash("sha256").update(stable(value)).digest("hex"); }
function idemKey(actor: Actor, action: string, id: string) { return JSON.stringify([actor.scope_id, action, id]); }
function nextNumber(prefix: string) { return `${prefix}${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${randomUUID().slice(0, 6).toUpperCase()}`; }
function replay<T>(db: RfqDb, actor: Actor, action: string, operationId: string, input: unknown, resource: "request" | "quotation" | "order"): T | null {
  const record = db.idempotency_records?.[idemKey(actor, action, operationId)] as IdemRecord | undefined;
  if (!record) return null;
  if (record.request_hash !== hash(input)) throw new CommandError("ERR_IDEMPOTENCY_PAYLOAD_MISMATCH", "This operation ID was used with different RFQ data.", 409);
  if (record.status !== "COMMITTED") throw new CommandError("IN_PROGRESS", "The RFQ operation is still processing.", 409);
  const result = record.response_payload?.[resource];
  if (!result) throw new CommandError("IDEMPOTENCY_RESOURCE_MISSING", "Saved RFQ response is unavailable.", 409);
  return structuredClone(result) as T;
}
function saveIdempotency(db: RfqDb, actor: Actor, action: string, operationId: string, input: unknown, resourceType: string, resourceId: string, response: unknown, now: string) {
  db.idempotency_records ||= {};
  db.idempotency_records[idemKey(actor, action, operationId)] = { scope_id: actor.scope_id, action_type: action, client_operation_id: operationId, request_hash: hash(input), status: "COMMITTED", resource_type: resourceType, resource_id: resourceId, response_payload: response, created_at: now, updated_at: now };
}

export function createRfqRequest(db: RfqDb, actor: Actor, input: RequestInput): RequestRFQ {
  if (actor.role !== "guest") throw new CommandError("GUEST_ROLE_REQUIRED", "Buyer guest session required.", 403);
  if (!input.client_operation_id || input.client_operation_id.length > 160 || !input.title?.trim() || !input.description?.trim() || !["PRODUCT_REQUEST", "SERVICE_REQUEST", "RFQ", "CUSTOM_MANUFACTURING", "REPAIR_REQUEST", "PROCUREMENT_REQUEST"].includes(input.request_type)) throw new CommandError("INVALID_REQUEST", "RFQ request fields are incomplete.");
  const saved = replay<RequestRFQ>(db, actor, "RFQ_REQUEST_CREATE", input.client_operation_id, input, "request");
  if (saved) return saved;
  const now = new Date().toISOString();
  const id = `request_${randomUUID()}`;
  const items = (input.items || []).map((item) => {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new CommandError("INVALID_REQUEST_ITEM", "Request item quantity must be a positive integer.");
    return { ...item, id: item.id || `request_item_${randomUUID()}`, request_id: id, created_at: now };
  });
  const attachments = (input.attachments || []).map((attachment) => ({ ...attachment, id: `request_attachment_${randomUUID()}`, request_id: id, created_at: now }));
  const { client_operation_id: _operationId, metadata: _untrustedMetadata, ...requestFields } = input;
  const request: RequestRFQ = {
    ...requestFields, id, request_number: nextNumber("RQ"), items, attachments,
    buyer_user_id: undefined, buyer_organization_id: undefined,
    status: input.visibility === "PUBLIC_LINK" ? "OPEN" : "DRAFT",
    quotations_count: 0, metadata: { ...(input.metadata || {}), buyer_guest_scope_id: actor.scope_id },
    created_at: now, updated_at: now,
  };
  db.requests ||= [];
  db.requests.unshift(request);
  saveIdempotency(db, actor, "RFQ_REQUEST_CREATE", input.client_operation_id, input, "REQUEST", id, { request }, now);
  return request;
}

export function submitRfqQuotation(db: RfqDb, actor: Actor, input: QuoteInput): Quotation {
  if (actor.role !== "seller") throw new CommandError("SELLER_ROLE_REQUIRED", "Seller session required.", 403);
  if (!input.client_operation_id || input.client_operation_id.length > 160 || !input.request_id || !Array.isArray(input.items) || !input.items.length) throw new CommandError("INVALID_QUOTATION", "Quotation items and operation ID are required.");
  const saved = replay<Quotation>(db, actor, "RFQ_QUOTATION_SUBMIT", input.client_operation_id, input, "quotation");
  if (saved) return saved;
  const request = db.requests?.find((candidate) => candidate.id === input.request_id && candidate.visibility === "PUBLIC_LINK" && ["OPEN", "QUOTING"].includes(candidate.status));
  if (!request) throw new CommandError("REQUEST_UNAVAILABLE", "RFQ is not open for quotation.", 404);
  const store = db.stores.find((candidate) => (candidate.owner_actor_id === actor.actor_id || candidate.organization_id === actor.actor_id) && (!input.store_id || candidate.id === input.store_id));
  if (!store) throw new CommandError("STORE_FORBIDDEN", "Seller store is unavailable.", 403);
  const requestItems = request.items || [];
  const quotationId = `quotation_${randomUUID()}`;
  const now = new Date().toISOString();
  const seenRequestItems = new Set<string>();
  const lines: QuotationItem[] = input.items.map((line) => {
    if (!line.request_item_id || seenRequestItems.has(line.request_item_id)) throw new CommandError("DUPLICATE_QUOTATION_ITEM", "Each RFQ item can appear only once in a quotation.", 409);
    seenRequestItems.add(line.request_item_id);
    const requestItem = requestItems.find((item) => item.id === line.request_item_id);
    if (!requestItem || !Number.isSafeInteger(requestItem.quantity) || requestItem.quantity <= 0 || !Number.isSafeInteger(line.unit_price) || line.unit_price < 0) throw new CommandError("INVALID_QUOTATION_ITEM", "Quotation line does not match a valid RFQ item.");
    if (!line.offer_type || !["PRODUCT", "SERVICE", "DIGITAL_PRODUCT"].includes(line.offer_type)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Seller must explicitly classify each RFQ line.", 409);
    if (line.offer_type === "SERVICE" || line.offer_type === "DIGITAL_PRODUCT") {
      if (line.product_id || line.product_variant_id) throw new CommandError("SERVICE_STOCK_MAPPING_INVALID", "Service/digital quote cannot link stock.", 409);
    } else {
      if (!line.product_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Physical quote must link a canonical seller product.", 409);
      const product = db.products.find((candidate) => candidate.id === line.product_id && candidate.organization_id === (store.organization_id || store.owner_actor_id) && (!candidate.store_id || candidate.store_id === store.id));
      if (!product || typeof product.inventory_tracking !== "boolean" || !product.warehouse_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Physical quote product mapping is missing or outside seller scope.", 409);
      if (!isPurchasableProductStatus(product.product_status)) throw new CommandError("PRODUCT_UNAVAILABLE", "Product is not available for quotation.", 409);
      if (product.variants?.length) {
        const variant = product.variants.find((candidate) => candidate.id === line.product_variant_id);
        if (!variant) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Physical quote must link a canonical product variant.", 409);
      } else if (line.product_variant_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Simple product quote cannot link a variant.", 409);
    }
    const total = requestItem.quantity * line.unit_price;
    if (!Number.isSafeInteger(total)) throw new CommandError("INVALID_QUOTATION_ITEM", "Quotation total is outside supported range.");
    return { id: `quotation_item_${randomUUID()}`, quotation_id: quotationId, request_item_id: requestItem.id, item_name: requestItem.name, specification: requestItem.specification, quantity: requestItem.quantity, unit: requestItem.unit, unit_price: line.unit_price, total_price: total, offer_type: line.offer_type, product_id: line.product_id, product_variant_id: line.product_variant_id, offer_id: line.offer_id };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.total_price, 0);
  const discount = input.discount;
  const tax = input.tax;
  const shippingFee = input.shipping_fee;
  if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(discount) || discount < 0 || discount > subtotal || !Number.isSafeInteger(tax) || tax < 0 || !Number.isSafeInteger(shippingFee) || shippingFee < 0) throw new CommandError("INVALID_QUOTATION", "Quotation totals must be safe non-negative integer amounts.");
  const quotation: Quotation = {
    ...input, id: quotationId, quotation_number: nextNumber("QT"), store_id: store.id,
    seller_organization_id: store.organization_id || store.owner_actor_id, seller_user_id: actor.actor_id,
    request_title: request.title, status: "SUBMITTED", version: 1,
    subtotal, discount, tax, shipping_fee: shippingFee,
    total: subtotal - discount + tax + shippingFee, items: lines,
    submitted_at: now, created_at: now, updated_at: now,
  };
  if (!Number.isSafeInteger(quotation.total)) throw new CommandError("INVALID_QUOTATION", "Quotation total is outside supported range.");
  db.quotations ||= [];
  db.quotations.unshift(quotation);
  request.status = "QUOTING";
  request.quotations_count = (request.quotations_count || 0) + 1;
  request.updated_at = now;
  saveIdempotency(db, actor, "RFQ_QUOTATION_SUBMIT", input.client_operation_id, input, "QUOTATION", quotation.id, { quotation }, now);
  return quotation;
}

export function acceptRfqQuotation(db: RfqDb, actor: Actor, input: { client_operation_id: string; quotation_id: string }): Order {
  if (actor.role !== "guest") throw new CommandError("GUEST_ROLE_REQUIRED", "Buyer guest session required.", 403);
  if (!input.client_operation_id || !input.quotation_id) throw new CommandError("INVALID_ACCEPTANCE", "Quotation and operation ID are required.");
  const saved = replay<Order>(db, actor, "RFQ_ACCEPT", input.client_operation_id, input, "order");
  if (saved) return saved;
  const quotation = db.quotations?.find((candidate) => candidate.id === input.quotation_id);
  const request = quotation && db.requests?.find((candidate) => candidate.id === quotation.request_id);
  if (!quotation || !request || request.metadata?.buyer_guest_scope_id !== actor.scope_id) throw new CommandError("RFQ_FORBIDDEN", "Quotation is not in this buyer session scope.", 403);
  if (quotation.status !== "SUBMITTED" && quotation.status !== "VIEWED") throw new CommandError("QUOTATION_UNAVAILABLE", "Quotation is no longer available for acceptance.", 409);
  const store = db.stores.find((candidate) => candidate.id === quotation.store_id && (candidate.owner_actor_id === quotation.seller_user_id || candidate.organization_id === quotation.seller_organization_id));
  if (!store) throw new CommandError("STORE_NOT_FOUND", "Seller store for quotation is unavailable.", 409);
  const lines = quotation.items || [];
  if (!lines.length) throw new CommandError("INVALID_QUOTATION", "Quotation has no items.", 409);
  const physicalLines: Array<{ product_id: string; product_variant_id?: string; quantity: number }> = [];
  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new CommandError("INVALID_QUOTATION_ITEM", "Quotation quantity must be a positive integer.");
    if (line.offer_type === "SERVICE" || line.offer_type === "DIGITAL_PRODUCT") {
      if (line.product_id || line.product_variant_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Service quote must not carry stock links.", 409);
      continue;
    }
    if (line.offer_type !== "PRODUCT" || !line.product_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "RFQ line classification/product mapping is unknown.", 409);
    const product = db.products.find((candidate) => candidate.id === line.product_id && candidate.store_id === store.id && candidate.organization_id === (store.organization_id || store.owner_actor_id));
    if (!product || typeof product.inventory_tracking !== "boolean" || !product.warehouse_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Canonical seller stock mapping is unavailable.", 409);
    if (!isPurchasableProductStatus(product.product_status)) throw new CommandError("PRODUCT_UNAVAILABLE", "Product is not available for purchase.", 409);
    if (product.variants?.length && !product.variants.some((variant) => variant.id === line.product_variant_id)) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Canonical quote variant is unavailable.", 409);
    if (!product.variants?.length && line.product_variant_id) throw new CommandError("UNKNOWN_STOCK_MAPPING", "Simple product quote has an invalid variant link.", 409);
    if (product.inventory_tracking) physicalLines.push({ product_id: product.id, product_variant_id: line.product_variant_id, quantity: line.quantity });
  }
  const reservation = reserveTrackedLines(db.products as unknown as InventoryProduct[], store.organization_id || store.owner_actor_id || "", physicalLines as InventoryLine[]);
  if (!reservation.ok) throw new CommandError(reservation.code, "Seller stock is insufficient or its canonical mapping is invalid.", 409, reservation.shortages);
  const now = new Date().toISOString();
  const orderId = `order_${randomUUID()}`;
  const orderNumber = nextNumber("DH");
  const hasPhysical = lines.some((line) => line.offer_type === "PRODUCT");
  db.products = reservation.products as unknown as typeof db.products;
  const items: OrderItem[] = lines.map((line) => {
    const resolvedCost = resolveCanonicalCostPrice(db.products, line.offer_type, store.id, line.product_id, line.product_variant_id);
    return {
      id: `order_item_${randomUUID()}`, order_id: orderId, offer_id: line.offer_id, offer_type: line.offer_type || "UNKNOWN", item_name: line.item_name,
      unit_price: line.unit_price, cost_price: resolvedCost.cost_price, cost_price_declared: resolvedCost.cost_price_declared,
      quantity: line.quantity, total_price: line.total_price,
      metadata: { product_id: line.product_id, product_variant_id: line.product_variant_id, warehouse_id: db.products.find((product) => product.id === line.product_id)?.warehouse_id, inventory_tracking: line.offer_type === "PRODUCT" && db.products.find((product) => product.id === line.product_id)?.inventory_tracking === true },
    };
  });
  const feeRuleType = quotation.shipping_fee === 0 ? "FREE" : "FIXED";
  const method: Order["fulfillment_snapshot"] = hasPhysical
    ? { method_type: "DELIVERY", method_name: "Giao hàng theo báo giá", fee_rule_type: feeRuleType, base_shipping_fee: quotation.shipping_fee, shipping_discount: 0, final_shipping_fee: quotation.shipping_fee }
    : { method_type: "ON_SITE_SERVICE", method_name: "Dịch vụ tại chỗ", fee_rule_type: "FREE", base_shipping_fee: 0, shipping_discount: 0, final_shipping_fee: 0 };
  const sellerBankAccount =
    db.paymentAccounts?.find(
      (acc) =>
        (acc.actor_id === store.owner_actor_id || acc.actor_id === store.organization_id) && acc.is_default
    ) ||
    db.paymentAccounts?.find((acc) => acc.actor_id === store.owner_actor_id || acc.actor_id === store.organization_id);
  const rfqQrUrl = buildVietQrUrl(quotation.total, orderNumber, sellerBankAccount || store.payment_settings);
  const order: Order = {
    id: orderId, organization_id: store.organization_id || store.owner_actor_id || "", store_id: store.id, order_number: orderNumber,
    source_type: "SOURCE_QUOTATION", source_id: quotation.id, customer_name: request.buyer_name || request.buyer_email || "Khách mua RFQ", customer_phone: request.buyer_phone || "",
    customer_email: request.buyer_email, has_physical_items: hasPhysical, order_status: "NEW", payment_status: "UNPAID",
    subtotal: quotation.subtotal, discount_amount: quotation.discount, shipping_fee: quotation.shipping_fee, tax_amount: quotation.tax,
    total_amount: quotation.total, shipping_status: hasPhysical ? "READY" : "NOT_REQUIRED", fulfillment_snapshot: method,
    shipping_snapshot: hasPhysical
      ? { method_name: "Giao hàng theo báo giá", method_type: feeRuleType, fulfillment_type: "SHIPPING", shipping_fee: quotation.shipping_fee, shipping_fee_original: quotation.shipping_fee, shipping_discount: 0, shipping_status: "READY" }
      : { method_name: "Không cần vận chuyển", method_type: "FREE", fulfillment_type: "ON_SITE_SERVICE", shipping_fee: 0, shipping_fee_original: 0, shipping_discount: 0, shipping_status: "NOT_REQUIRED" },
    payment_snapshot: {
      method_type: "BANK_TRANSFER",
      method_name: "Chuyển khoản theo báo giá",
      payment_status: "UNPAID",
      bank_account_snapshot: sellerBankAccount
        ? {
            bank_bin: sellerBankAccount.bank_bin,
            bank_name: sellerBankAccount.bank_name,
            bank_short_name: sellerBankAccount.bank_short_name,
            account_number: sellerBankAccount.account_number,
            account_name: sellerBankAccount.account_name,
          }
        : undefined,
    },
    version: 1, metadata: { quotation_id: quotation.id, rfq_id: request.id, created_by_scope_id: actor.scope_id, reservation_stock_keys: reservation.stock_keys }, items,
    payment: { id: `payment_${randomUUID()}`, organization_id: store.organization_id || store.owner_actor_id || "", order_id: orderId, payment_method: "BANK_TRANSFER", payment_status: "UNPAID", amount: quotation.total, currency: quotation.currency || "VND", provider: "VIETQR", qr_code_url: rfqQrUrl, created_at: now, updated_at: now },
    created_at: now, updated_at: now,
  };
  db.orders.unshift(order);
  db.inventoryMovements ||= [];
  const movementGroups = new Map<string, { product_id: string; product_variant_id?: string; quantity: number }>();
  for (const line of physicalLines) {
    const key = `${line.product_id}\u0000${line.product_variant_id || "DEFAULT"}`;
    const movement = movementGroups.get(key) || { product_id: line.product_id, product_variant_id: line.product_variant_id, quantity: 0 };
    movement.quantity += line.quantity;
    movementGroups.set(key, movement);
  }
  for (const movement of movementGroups.values()) db.inventoryMovements.push({ id: `movement_${randomUUID()}`, organization_id: store.organization_id || store.owner_actor_id || "", store_id: store.id, warehouse_id: db.products.find((product) => product.id === movement.product_id)?.warehouse_id, product_id: movement.product_id, product_variant_id: movement.product_variant_id, movement_type: "RESERVATION", quantity: movement.quantity, reference_type: "ORDER", reference_id: order.id, business_event_key: `order:${order.id}:reserve:${movement.product_id}:${movement.product_variant_id || "DEFAULT"}`, created_by: actor.actor_id, created_at: now });
  quotation.status = "ACCEPTED"; quotation.updated_at = now;
  request.status = "SELECTED"; request.updated_at = now;
  db.quotations?.filter((candidate) => candidate.request_id === request.id && candidate.id !== quotation.id && ["SUBMITTED", "VIEWED"].includes(candidate.status)).forEach((candidate) => { candidate.status = "REJECTED"; candidate.updated_at = now; });
  saveIdempotency(db, actor, "RFQ_ACCEPT", input.client_operation_id, input, "ORDER", order.id, { order }, now);
  return order;
}
