import crypto from "node:crypto";
import type { Order, OrderStatus } from "../../types/index.ts";

export const VALID_ORDER_STATUSES: readonly OrderStatus[] = [
  "NEW",
  "CONFIRMED",
  "PREPARING",
  "DELIVERING",
  "COMPLETED",
  "CANCELLED",
];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: "Đơn hàng mới",
  CONFIRMED: "Shop đã xác nhận",
  PREPARING: "Shop đang chuẩn bị hàng",
  DELIVERING: "Đang giao hàng",
  COMPLETED: "Đã hoàn thành",
  CANCELLED: "Đã hủy",
};

export interface ActivePaymentInstructionInput {
  is_active?: boolean;
  is_replacement?: boolean;
  bank_name: string;
  account_number: string;
  account_holder: string;
  qr_image_url?: string;
  transfer_content?: string;
}

export interface PublicOrderTokenLevel2Payload {
  access_level: "TOKEN_LEVEL_2";
  order_number: string;
  order_status: OrderStatus;
  payment_status: string;
  updated_at: string;
  customer: {
    name: string;
    phone_masked: string;
    shipping_address_masked: string;
  };
  items: Array<{
    product_name: string;
    variant_name: string | null;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  pricing: {
    subtotal: number;
    shipping_fee: number;
    total_amount: number;
    currency: "VND";
  };
  payment: {
    method: string;
    claim_status: string;
    active_instruction: {
      is_replacement: boolean;
      bank_name: string;
      account_number: string;
      account_holder: string;
      qr_image_url: string;
      transfer_content: string;
    } | null;
  };
  timeline: Array<{
    status: OrderStatus;
    at: string;
    label: string;
  }>;
}

export interface PublicOrderLookupSummaryPayload {
  access_level: "LOOKUP_SUMMARY";
  order_number: string;
  order_status: OrderStatus;
  payment_status: string;
  updated_at: string;
  total_amount: number;
  currency: "VND";
  customer: {
    name_masked: string;
    phone_masked: string;
    shipping_address_masked: string;
  };
  timeline_summary: {
    status: OrderStatus;
    label: string;
    updated_at: string;
  };
}

/**
 * Mask customer name safely. Never falls back to raw name.
 */
export function maskCustomerName(rawName: unknown): string {
  if (typeof rawName !== "string") return "***";
  const parts = rawName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "***";
  if (parts.length === 1) {
    const firstChar = Array.from(parts[0])[0] || "*";
    return `${firstChar}***`;
  }
  if (parts.length === 2) {
    const secondChar = Array.from(parts[1])[0] || "*";
    return `${parts[0]} ${secondChar}***`;
  }
  const first = parts[0];
  const last = parts[parts.length - 1];
  const middle = parts
    .slice(1, -1)
    .map((word) => `${Array.from(word)[0] || "*"}**`)
    .join(" ");
  return `${first} ${middle} ${last}`;
}

/**
 * Mask phone number safely (e.g. 090***4567). Never falls back to raw phone.
 */
export function maskPhone(rawPhone: unknown): string {
  if (typeof rawPhone !== "string") return "***";
  const digits = rawPhone.replace(/\D+/g, "");
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}***${digits.slice(-4)}`;
  }
  if (digits.length >= 3) {
    return `***${digits.slice(-2)}`;
  }
  return "***";
}

/**
 * Mask shipping address to only District + Province/City.
 * When structured district/province are missing, returns a safe placeholder — never the raw street.
 */
export function maskShippingAddress(
  shippingAddress: Order["shipping_address"] | string | null | undefined
): string {
  if (!shippingAddress) return "Đã ẩn địa chỉ chi tiết";

  if (typeof shippingAddress === "object") {
    const district = typeof shippingAddress.district === "string" ? shippingAddress.district.trim() : "";
    const province = typeof shippingAddress.province === "string" ? shippingAddress.province.trim() : "";
    if (district && province) {
      return `${district}, ${province}`;
    }
    if (typeof shippingAddress.full_address === "string") {
      return maskAddressFromFullString(shippingAddress.full_address);
    }
    return "Đã ẩn địa chỉ chi tiết";
  }

  if (typeof shippingAddress === "string") {
    return maskAddressFromFullString(shippingAddress);
  }

  return "Đã ẩn địa chỉ chi tiết";
}

function maskAddressFromFullString(fullAddress: string): string {
  const segments = fullAddress
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Require at least 3 segments (street/ward, district, province) so street is never exposed
  if (segments.length >= 3) {
    return `${segments[segments.length - 2]}, ${segments[segments.length - 1]}`;
  }
  return "Đã ẩn địa chỉ chi tiết";
}

function normalizeOrderStatus(status: unknown): OrderStatus {
  if (typeof status === "string" && (VALID_ORDER_STATUSES as readonly string[]).includes(status)) {
    return status as OrderStatus;
  }
  return "NEW";
}

function buildOrderTimeline(order: Order): Array<{ status: OrderStatus; at: string; label: string }> {
  const status = normalizeOrderStatus(order.order_status);
  const timeline: Array<{ status: OrderStatus; at: string; label: string }> = [
    {
      status: "NEW",
      at: order.created_at,
      label: ORDER_STATUS_LABELS.NEW,
    },
  ];
  if (status !== "NEW") {
    timeline.push({
      status,
      at: order.updated_at || order.created_at,
      label: ORDER_STATUS_LABELS[status],
    });
  }
  return timeline;
}

/**
 * Level 2 payload (requires valid, non-revoked order public_access_token).
 * Strips internal IDs, free-text notes, internal notes, private files, and raw payment_snapshot.
 */
export function serializeOrderTokenLevel2(
  order: Order,
  activeInstruction?: ActivePaymentInstructionInput | null
): PublicOrderTokenLevel2Payload {
  const status = normalizeOrderStatus(order.order_status);
  const claimStatus =
    typeof order.metadata?.payment_claim_status === "string"
      ? order.metadata.payment_claim_status
      : "NONE";

  const instruction =
    activeInstruction && activeInstruction.is_active !== false
      ? {
          is_replacement: Boolean(activeInstruction.is_replacement),
          bank_name: activeInstruction.bank_name,
          account_number: activeInstruction.account_number,
          account_holder: activeInstruction.account_holder,
          qr_image_url:
            activeInstruction.qr_image_url ||
            `/api/orders/${encodeURIComponent(order.order_number)}/payment-qr`,
          transfer_content: activeInstruction.transfer_content || order.order_number,
        }
      : null;

  return {
    access_level: "TOKEN_LEVEL_2",
    order_number: order.order_number,
    order_status: status,
    payment_status: order.payment_status || "UNPAID",
    updated_at: order.updated_at,
    customer: {
      name: (order.customer_name || "").trim() || "Khách hàng",
      phone_masked: maskPhone(order.customer_phone),
      shipping_address_masked: maskShippingAddress(order.shipping_address),
    },
    items: (order.items || []).map((item) => ({
      product_name: item.item_name,
      variant_name: item.variant_name ?? null,
      quantity: item.quantity,
      unit_price: item.unit_price,
      line_total: item.total_price,
    })),
    pricing: {
      subtotal: order.subtotal,
      shipping_fee: order.shipping_fee,
      total_amount: order.total_amount,
      currency: "VND",
    },
    payment: {
      method: order.payment_snapshot?.method_type || "COD",
      claim_status: claimStatus,
      active_instruction: instruction,
    },
    timeline: buildOrderTimeline(order),
  };
}

/**
 * Lookup summary payload (no token, verified via order_number + phone).
 * Masks customer name as well, and omits items, payment instructions, notes, and internal IDs.
 */
export function serializeOrderLookupSummary(order: Order): PublicOrderLookupSummaryPayload {
  const status = normalizeOrderStatus(order.order_status);
  return {
    access_level: "LOOKUP_SUMMARY",
    order_number: order.order_number,
    order_status: status,
    payment_status: order.payment_status || "UNPAID",
    updated_at: order.updated_at,
    total_amount: order.total_amount,
    currency: "VND",
    customer: {
      name_masked: maskCustomerName(order.customer_name),
      phone_masked: maskPhone(order.customer_phone),
      shipping_address_masked: maskShippingAddress(order.shipping_address),
    },
    timeline_summary: {
      status,
      label: ORDER_STATUS_LABELS[status],
      updated_at: order.updated_at,
    },
  };
}

export function hashPublicAccessToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function generatePublicAccessToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(24).toString("base64url");
  return {
    token,
    tokenHash: hashPublicAccessToken(token),
  };
}

export function verifyPublicAccessToken(
  providedToken: string | null | undefined,
  storedTokenHash: string | null | undefined
): boolean {
  if (!providedToken || !storedTokenHash) return false;
  const trimmed = providedToken.trim();
  if (!trimmed) return false;
  const providedHash = hashPublicAccessToken(trimmed);
  const a = Buffer.from(providedHash, "utf8");
  const b = Buffer.from(storedTokenHash, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export type MediaVisibility = "PUBLIC_STOREFRONT" | "PRIVATE_ORDER_QR" | "PRIVATE_INTERNAL";

export interface PublicMediaAssetRecord {
  id: string;
  actor_id: string;
  store_id?: string | null;
  product_id?: string | null;
  order_id?: string | null;
  visibility: MediaVisibility;
  storage_bucket: string;
  storage_path: string;
  mime_type: string;
  byte_size: number;
  sha256_hex: string;
  status: "ACTIVE" | "ARCHIVED" | "DELETED";
  inline_bytes_base64?: string;
}

export function evaluatePublicMediaAccess(
  asset: PublicMediaAssetRecord | null | undefined,
  context?: {
    storeIsActive?: boolean;
    productStatus?: string;
  }
): { allowed: true; status: 200 } | { allowed: false; status: 403 | 404; code: string } {
  if (!asset || asset.status !== "ACTIVE") {
    return { allowed: false, status: 404, code: "MEDIA_NOT_FOUND" };
  }
  if (asset.visibility !== "PUBLIC_STOREFRONT") {
    return { allowed: false, status: 403, code: "PRIVATE_MEDIA_FORBIDDEN" };
  }
  if (asset.store_id && context?.storeIsActive === false) {
    return { allowed: false, status: 403, code: "STORE_INACTIVE" };
  }
  if (
    asset.product_id &&
    (context?.productStatus === "HIDDEN" || context?.productStatus === "DISCONTINUED")
  ) {
    return { allowed: false, status: 403, code: "PRODUCT_NOT_PUBLIC" };
  }
  return { allowed: true, status: 200 };
}

export function evaluatePaymentQrAccess(params: {
  order: Order | null | undefined;
  providedToken?: string | null;
  isAuthorizedShopOwner?: boolean;
  paymentAccount?: {
    verification_status?: string;
    is_active?: boolean;
  } | null;
}): { allowed: true; status: 200 } | { allowed: false; status: 401 | 403 | 404; code: string } {
  const { order, providedToken, isAuthorizedShopOwner, paymentAccount } = params;
  if (!order) {
    return { allowed: false, status: 404, code: "ORDER_NOT_FOUND" };
  }

  const meta = order.metadata as Record<string, unknown> | undefined;
  const storedHash =
    typeof meta?.public_access_token_hash === "string" && meta.public_access_token_hash
      ? meta.public_access_token_hash
      : typeof meta?.public_access_token === "string" && meta.public_access_token
      ? hashPublicAccessToken(meta.public_access_token)
      : null;

  const hasValidToken = verifyPublicAccessToken(providedToken, storedHash);
  if (!isAuthorizedShopOwner && !hasValidToken) {
    return { allowed: false, status: 401, code: "QR_ACCESS_UNAUTHORIZED" };
  }

  const paymentAccountId =
    typeof meta?.payment_account_id === "string"
      ? meta.payment_account_id
      : undefined;
  const hasAccountRef = Boolean(paymentAccountId);
  const accountInactive =
    (hasAccountRef && !paymentAccount) ||
    paymentAccount?.verification_status === "SUSPENDED" ||
    paymentAccount?.is_active === false;

  if (accountInactive && !isAuthorizedShopOwner) {
    return { allowed: false, status: 403, code: "PAYMENT_ACCOUNT_INACTIVE" };
  }

  return { allowed: true, status: 200 };
}
