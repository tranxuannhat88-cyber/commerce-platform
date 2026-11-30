"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Loader2, Package, QrCode, Store } from "lucide-react";
import { formatDateTime, formatVND } from "@/lib/utils";
import type { BuyerOrderView } from "@/lib/server/buyer-order-serializer";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  NEW: { label: "Chờ người bán xác nhận", cls: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" },
  CONFIRMED: { label: "Người bán đã xác nhận", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  PREPARING: { label: "Đang chuẩn bị", cls: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
  DELIVERING: { label: "Đang giao hàng", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-600 text-white" },
  CANCELLED: { label: "Đã hủy", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
};

export default function MyOrderDetailPage() {
  const params = useParams();
  const orderNumber = (params?.order_number as string) || "";
  const [order, setOrder] = useState<BuyerOrderView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimNote, setClaimNote] = useState("");
  const [claimingPayment, setClaimingPayment] = useState(false);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [confirmingReceipt, setConfirmingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  useEffect(() => {
    if (!orderNumber) return;
    let active = true;
    const load = () => {
      fetch(`/api/buyer/orders/${encodeURIComponent(orderNumber)}`, {
        cache: "no-store",
        credentials: "same-origin",
      })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (!active) return;
          if (!res.ok || !data?.success) {
            setError(data?.error || "Không thể tải chi tiết đơn hàng.");
            return;
          }
          setOrder(data.order as BuyerOrderView);
        })
        .catch(() => {
          if (active) setError("Lỗi kết nối máy chủ.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    load();
    const timer = setInterval(load, 8000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orderNumber]);

  if (loading) {
    return (
      <div className="p-12 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Đang tải chi tiết đơn hàng...</span>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="space-y-4">
        <Link href="/my-orders" className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:underline">
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại Đơn hàng của tôi</span>
        </Link>
        <div role="alert" className="p-5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">
          {error || "Không tìm thấy đơn hàng."}
        </div>
      </div>
    );
  }

  const sellerDeliveredAt = order.delivery_confirmation?.seller_delivered_at;
  const paymentMethod = order.payment.method || "COD";
  const isPaid = order.payment.status === "PAID" || order.payment_status === "PAID";
  const isTransferMethod = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(paymentMethod);
  const isClaimedTransfer = !isPaid && order.payment_claim?.status === "CLAIMED";
  const badge =
    order.order_status === "DELIVERING" && sellerDeliveredAt
      ? { label: "Đã giao • Chờ bạn xác nhận", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" }
      : order.order_status === "NEW" && isTransferMethod && !isPaid
      ? isClaimedTransfer
        ? { label: "Chờ shop xác nhận thanh toán", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300" }
        : { label: "Chờ thanh toán", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300" }
      : STATUS_BADGE[order.order_status] || {
          label: order.order_status,
          cls: "bg-neutral-100 text-neutral-700",
        };
  const paymentMethodLabel: Record<string, string> = {
    COD: "Thanh toán khi nhận hàng (COD)",
    VIETQR: "Chuyển khoản / VietQR",
    BANK_TRANSFER: "Chuyển khoản ngân hàng",
    DEPOSIT: "Đặt cọc trước",
    PAY_AT_STORE: "Thanh toán tại cửa hàng",
    PAY_LATER: "Thanh toán sau (Công nợ)",
  };
  const paymentStatusLabel = isPaid
    ? "Đã thanh toán"
    : paymentMethod === "COD"
    ? "Thanh toán khi nhận hàng"
    : order.order_status === "CANCELLED"
    ? "Không cần thanh toán"
    : "Chưa thanh toán";

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/my-orders" className="inline-flex items-center gap-1.5 text-xs font-bold text-neutral-600 dark:text-neutral-300 hover:text-blue-600">
          <ArrowLeft className="w-4 h-4" />
          <span>Đơn hàng của tôi</span>
        </Link>
        {order.store_slug && (
          <Link
            href={`/${order.store_slug}`}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:underline"
          >
            <Store className="w-3.5 h-3.5" />
            <span>Xem lại {order.store_name || "cửa hàng"}</span>
          </Link>
        )}
      </div>

      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h1 className="text-lg font-black font-mono text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-600" />
              <span>#{order.order_number}</span>
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Đặt lúc {formatDateTime(order.created_at)} • {order.store_name || "Cửa hàng"}
            </p>
          </div>
          <span data-testid="buyer-order-status" className={`px-3 py-1 rounded-xl text-xs font-bold ${badge.cls}`}>
            {badge.label}
          </span>
        </div>

        {order.order_status === "DELIVERING" && (
          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 text-xs">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                {sellerDeliveredAt
                  ? `Cửa hàng đã báo giao hàng lúc ${formatDateTime(sellerDeliveredAt)}`
                  : "Đơn hàng đang được giao đến bạn"}
              </p>
              <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/90">
                {sellerDeliveredAt
                  ? "Nếu bạn đã nhận đủ hàng, hãy bấm xác nhận để hoàn tất đơn hàng (tự động hoàn tất sau 3 ngày nếu không có khiếu nại)."
                  : "Sau khi nhận được hàng, bạn bấm nút bên cạnh để xác nhận hoàn tất đơn hàng."}
              </p>
              {receiptError && <p className="text-xs font-bold text-red-600 dark:text-red-400">{receiptError}</p>}
            </div>
            <button
              type="button"
              disabled={confirmingReceipt}
              onClick={async () => {
                setReceiptError(null);
                setConfirmingReceipt(true);
                try {
                  const res = await fetch(
                    `/api/buyer/orders/${encodeURIComponent(order.order_number)}/confirm-receipt`,
                    { method: "POST", credentials: "same-origin" }
                  );
                  const json = await res.json().catch(() => null);
                  if (!res.ok || !json?.success) {
                    throw new Error(json?.error || "Không thể xác nhận đã nhận hàng.");
                  }
                  setOrder(json.order as BuyerOrderView);
                } catch (err) {
                  setReceiptError(err instanceof Error ? err.message : "Không thể xác nhận đã nhận hàng.");
                } finally {
                  setConfirmingReceipt(false);
                }
              }}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{confirmingReceipt ? "Đang xác nhận..." : "Đã nhận được hàng"}</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-neutral-50 dark:bg-neutral-800/40 p-4 rounded-2xl">
          <div>
            <p className="text-neutral-400">Người nhận</p>
            <p className="font-bold text-neutral-900 dark:text-neutral-100">{order.customer_name}</p>
            <p className="font-mono text-neutral-600 dark:text-neutral-300">{order.customer_phone}</p>
          </div>
          {order.shipping_address?.full_address && (
            <div>
              <p className="text-neutral-400">Địa chỉ nhận hàng</p>
              <p className="font-medium text-neutral-800 dark:text-neutral-200">
                {order.shipping_address.full_address}
              </p>
            </div>
          )}
        </div>

        <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
          {order.items.map((item) => (
            <div key={item.id} className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="font-bold text-neutral-900 dark:text-neutral-100">{item.item_name}</p>
                {item.variant_name && <p className="text-neutral-500">Phân loại: {item.variant_name}</p>}
                <p className="text-neutral-500">
                  {formatVND(item.unit_price)} × {item.quantity}
                </p>
              </div>
              <span className="font-bold text-neutral-900 dark:text-neutral-100">
                {formatVND(item.total_price)}
              </span>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5 text-xs">
          <div className="flex justify-between text-neutral-500">
            <span>Tạm tính</span>
            <span>{formatVND(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-neutral-500">
            <span>Phí vận chuyển</span>
            <span>{order.shipping_fee === 0 ? "0đ" : formatVND(order.shipping_fee)}</span>
          </div>
          <div className="flex justify-between text-base font-black text-neutral-900 dark:text-neutral-100 pt-2 border-t border-neutral-200 dark:border-neutral-700">
            <span>Tổng thanh toán</span>
            <span className="text-blue-600 dark:text-blue-400">{formatVND(order.total_amount)}</span>
          </div>
        </div>
      </div>

      {/* Phương thức & Trạng thái thanh toán thực tế */}
      <div
        data-testid="buyer-payment-summary"
        className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 shadow-xs text-xs"
      >
        <div className="space-y-1">
          <p className="text-neutral-400">Phương thức thanh toán</p>
          <p className="font-bold text-neutral-900 dark:text-neutral-100">
            {paymentMethodLabel[paymentMethod] || paymentMethod}
          </p>
        </div>
        <div className="text-right space-y-1">
          <p className="text-neutral-400">Trạng thái thanh toán</p>
          <span
            data-testid="buyer-payment-status"
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-xl font-bold ${
              isPaid
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                : paymentMethod === "COD"
                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
            }`}
          >
            {isPaid && <CheckCircle2 className="w-3.5 h-3.5" />}
            <span>{paymentStatusLabel}</span>
          </span>
        </div>
      </div>

      {isTransferMethod && order.payment.account_suspended && !isPaid && order.order_status !== "CANCELLED" && (
        <div role="alert" className="p-5 rounded-3xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-bold">Tài khoản nhận tiền trước đó đang tạm ngưng</p>
          <p>Vui lòng không chuyển khoản theo thông tin cũ và chờ cửa hàng cập nhật hướng dẫn thanh toán thay thế.</p>
        </div>
      )}

      {isTransferMethod && order.order_status !== "CANCELLED" && !isPaid && !order.payment.account_suspended && (order.payment.qr_image_url || order.payment.account_number) && (
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#00A88F]" />
              <span>{order.payment.is_replacement ? "Hướng dẫn thanh toán thay thế" : "Thông tin thanh toán"}</span>
            </h2>
            {order.payment.is_replacement && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
                Đã cập nhật bởi shop
              </span>
            )}
          </div>

          {order.payment.is_replacement && order.payment.replacement_reason && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800">
              Lý do cập nhật: {order.payment.replacement_reason}
            </p>
          )}

          {order.payment.qr_image_url && (
            <div className="flex justify-center p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700">
              <img
                src={order.payment.qr_image_url}
                alt={`Mã QR thanh toán đơn ${order.order_number}`}
                className="w-52 h-52 object-contain rounded-xl bg-white p-2"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            </div>
          )}

          <div className="text-xs space-y-1 text-neutral-600 dark:text-neutral-300">
            {order.payment.bank_name && <p>Ngân hàng: <strong>{order.payment.bank_name}</strong></p>}
            {order.payment.account_number && <p>Số tài khoản: <strong className="font-mono">{order.payment.account_number}</strong></p>}
            {order.payment.account_holder && <p>Chủ tài khoản: <strong>{order.payment.account_holder}</strong></p>}
            <p>Nội dung chuyển khoản: <strong className="font-mono text-[#00A88F] dark:text-[#00D1C2]">{order.payment.transfer_content}</strong></p>
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5">
            {order.payment_claim?.status === "CLAIMED" ? (
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Đã gửi thông báo đã chuyển khoản cho shop</span>
                </p>
                {order.payment_claim.claimed_at && (
                  <p className="text-[11px]">Thời gian báo: {formatDateTime(order.payment_claim.claimed_at)} — Trạng thái đơn vẫn chờ chủ shop đối soát & xác nhận đã nhận tiền.</p>
                )}
                {order.payment_claim.note && <p className="text-[11px]">Ghi chú: {order.payment_claim.note}</p>}
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={claimNote}
                  onChange={(e) => setClaimNote(e.target.value)}
                  placeholder="Ghi chú chuyển khoản (tùy chọn, VD: mã tham chiếu)"
                  className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                />
                {claimError && <p className="text-xs font-bold text-red-600">{claimError}</p>}
                {claimMessage && <p className="text-xs font-bold text-emerald-600">{claimMessage}</p>}
                <button
                  type="button"
                  disabled={claimingPayment}
                  onClick={async () => {
                    setClaimError(null);
                    setClaimMessage(null);
                    setClaimingPayment(true);
                    try {
                      const res = await fetch(`/api/buyer/orders/${encodeURIComponent(order.order_number)}/payment-claim`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "same-origin",
                        body: JSON.stringify({ note: claimNote }),
                      });
                      const json = await res.json().catch(() => null);
                      if (!res.ok || !json?.success) {
                        throw new Error(json?.error || "Không thể gửi báo đã chuyển.");
                      }
                      setOrder(json.order as BuyerOrderView);
                      setClaimMessage("Đã báo cho shop biết bạn đã chuyển khoản.");
                    } catch (err) {
                      setClaimError(err instanceof Error ? err.message : "Lỗi kết nối máy chủ.");
                    } finally {
                      setClaimingPayment(false);
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] disabled:opacity-50 text-white font-bold text-xs cursor-pointer transition-colors"
                >
                  {claimingPayment ? "Đang gửi..." : "Xác nhận đã chuyển khoản"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
