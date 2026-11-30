import type { ActorPaymentAccount, Order, Store } from "@/types";

export interface BuyerOrderItemView {
  id: string;
  offer_id?: string;
  variant_id?: string;
  offer_type: string;
  item_name: string;
  variant_name?: string;
  unit_price: number;
  quantity: number;
  total_price: number;
}

export interface BuyerOrderView {
  id: string;
  order_number: string;
  store_id?: string;
  store_slug?: string;
  store_name?: string;
  order_status: Order["order_status"];
  payment_status: string;
  shipping_status?: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  shipping_address?: Order["shipping_address"];
  customer_notes?: string;
  subtotal: number;
  shipping_fee: number;
  discount_amount: number;
  total_amount: number;
  items: BuyerOrderItemView[];
  payment_claim?: {
    status: "NONE" | "CLAIMED";
    claimed_at?: string;
    note?: string;
  };
  delivery_confirmation?: {
    seller_delivered_at?: string;
    buyer_confirmed_at?: string;
    auto_complete_at?: string;
  };
  payment: {
    method: string;
    status: string;
    qr_image_url?: string;
    bank_name?: string;
    account_number?: string;
    account_holder?: string;
    transfer_content: string;
    is_replacement?: boolean;
    replacement_reason?: string;
    account_suspended?: boolean;
  };
  created_at: string;
  updated_at: string;
}

export function isOrderOwnedByBuyerUser(order: Order, userId: string): boolean {
  if (!userId) return false;
  return Boolean(order.buyer_user_id && order.buyer_user_id === userId);
}

/**
 * Buyer-safe order serializer: returns full buyer order details while
 * strictly stripping seller-internal fields (cost_price, cost_price_declared,
 * internal_notes, public_access_token_hash, etc.).
 */
export function serializeBuyerOrder(
  order: Order,
  store?: Store | null,
  paymentAccounts?: ActorPaymentAccount[]
): BuyerOrderView {
  const replacementRaw = order.metadata?.active_payment_instruction as
    | {
        payment_account_id?: string;
        bank_name?: string;
        account_number?: string;
        account_holder?: string;
        qr_image_url?: string;
        transfer_content?: string;
        reason?: string;
      }
    | undefined;
  const accountId =
    replacementRaw?.payment_account_id ||
    (typeof order.metadata?.payment_account_id === "string"
      ? order.metadata.payment_account_id
      : undefined);
  const matchedAccount = accountId
    ? (paymentAccounts || []).find((a) => a.id === accountId)
    : undefined;
  const isSuspendedAccount = matchedAccount?.verification_status === "SUSPENDED";
  const isReplacement = Boolean(replacementRaw?.account_number && replacementRaw?.bank_name);
  const bankSnap = order.payment_snapshot?.bank_account_snapshot as
    | (NonNullable<NonNullable<Order["payment_snapshot"]>["bank_account_snapshot"]> & {
        qr_image_url?: string;
      })
    | undefined;
  const paymentStatus = order.payment_status || order.payment?.payment_status || "UNPAID";
  const method =
    order.payment_snapshot?.method_type ||
    order.payment?.payment_method ||
    "COD";
  const qrSupported = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(method);
  const showTransferDetails =
    qrSupported &&
    order.order_status !== "CANCELLED" &&
    paymentStatus !== "PAID";
  const transferContent = showTransferDetails
    ? (isReplacement && replacementRaw?.transfer_content) ||
      (typeof order.metadata?.transfer_note === "string"
        ? order.metadata.transfer_note
        : order.order_number.replace(/[^a-zA-Z0-9]/g, ""))
    : "";
  const resolvedBankName = showTransferDetails && !isSuspendedAccount
    ? (isReplacement ? replacementRaw?.bank_name : undefined) ||
      matchedAccount?.bank_short_name ||
      matchedAccount?.bank_name ||
      bankSnap?.bank_short_name ||
      bankSnap?.bank_name
    : undefined;
  const resolvedAccountNumber = showTransferDetails && !isSuspendedAccount
    ? (isReplacement ? replacementRaw?.account_number : undefined) ||
      matchedAccount?.account_number ||
      bankSnap?.account_number
    : undefined;
  const resolvedAccountHolder = showTransferDetails && !isSuspendedAccount
    ? (isReplacement ? replacementRaw?.account_holder : undefined) ||
      matchedAccount?.account_name ||
      bankSnap?.account_name
    : undefined;
  const resolvedBankBin =
    (isReplacement ? (replacementRaw as { bank_bin?: string })?.bank_bin : undefined) ||
    matchedAccount?.bank_bin ||
    bankSnap?.bank_bin;
  const hasPrivateQrAsset = Boolean(
    (typeof order.metadata?.qr_asset_id === "string" && order.metadata.qr_asset_id) ||
      (isReplacement && replacementRaw?.qr_image_url) ||
      matchedAccount?.qr_image_url ||
      bankSnap?.qr_image_url
  );
  const payableAmount =
    method === "DEPOSIT" && order.payment_snapshot?.deposit_amount
      ? order.payment_snapshot.deposit_amount
      : order.total_amount;
  const fallbackVietQrUrl =
    !isReplacement && order.payment?.qr_code_url
      ? order.payment.qr_code_url
      : resolvedAccountNumber && Number.isFinite(payableAmount) && payableAmount > 0
      ? `https://img.vietqr.io/image/${(resolvedBankBin || "970422").trim()}-${resolvedAccountNumber.trim()}-compact2.png?amount=${payableAmount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent((resolvedAccountHolder || "").trim())}`
      : undefined;
  const claim = order.payment_claim ||
    (order.metadata?.payment_claim as { status?: "NONE" | "CLAIMED"; claimed_at?: string; note?: string } | undefined);

  return {
    id: order.id,
    order_number: order.order_number,
    store_id: order.store_id,
    store_slug: store?.slug,
    store_name: store?.store_name,
    order_status: order.order_status,
    payment_status: paymentStatus,
    shipping_status: order.shipping_status,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    customer_email: order.customer_email,
    shipping_address: order.shipping_address,
    customer_notes: order.customer_notes,
    subtotal: order.subtotal,
    shipping_fee: order.shipping_fee,
    discount_amount: order.discount_amount || 0,
    total_amount: order.total_amount,
    items: (order.items || []).map((it) => ({
      id: it.id,
      offer_id: it.offer_id,
      variant_id: it.variant_id,
      offer_type: it.offer_type,
      item_name: it.item_name,
      variant_name: it.variant_name,
      unit_price: it.unit_price,
      quantity: it.quantity,
      total_price: it.total_price,
    })),
    payment_claim: showTransferDetails
      ? claim
        ? {
            status: claim.status === "CLAIMED" ? "CLAIMED" : "NONE",
            claimed_at: claim.claimed_at,
            note: claim.note,
          }
        : {
            status: order.metadata?.payment_claim_status === "CLAIMED" ? "CLAIMED" : "NONE",
          }
      : { status: "NONE" },
    delivery_confirmation: (() => {
      const dc = order.metadata?.delivery_confirmation as
        | { seller_delivered_at?: string; buyer_confirmed_at?: string; auto_complete_at?: string }
        | undefined;
      if (!dc) return undefined;
      return {
        seller_delivered_at: dc.seller_delivered_at,
        buyer_confirmed_at: dc.buyer_confirmed_at,
        auto_complete_at: dc.auto_complete_at,
      };
    })(),
    payment: {
      method,
      status: paymentStatus,
      qr_image_url:
        showTransferDetails && !isSuspendedAccount
          ? hasPrivateQrAsset
            ? `/api/orders/${encodeURIComponent(order.order_number)}/payment-qr`
            : fallbackVietQrUrl
          : undefined,
      bank_name: resolvedBankName,
      account_number: resolvedAccountNumber,
      account_holder: resolvedAccountHolder,
      transfer_content: transferContent,
      is_replacement: showTransferDetails ? isReplacement : false,
      replacement_reason: showTransferDetails && isReplacement ? replacementRaw?.reason : undefined,
      account_suspended: showTransferDetails && isSuspendedAccount && !isReplacement,
    },
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}
