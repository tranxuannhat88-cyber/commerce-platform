"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Package, ShoppingBag, Store } from "lucide-react";
import { formatDateTime, formatVND } from "@/lib/utils";
import type { BuyerOrderView } from "@/lib/server/buyer-order-serializer";
import { useCommerceStore } from "@/lib/db/store";
import { hasConfiguredStore } from "@/components/shared/store-required-notice";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  NEW: { label: "Chờ xác nhận", cls: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" },
  CONFIRMED: { label: "Đã xác nhận", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  PREPARING: { label: "Đang chuẩn bị", cls: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
  DELIVERING: { label: "Đang giao hàng", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  COMPLETED: { label: "Hoàn tất", cls: "bg-emerald-600 text-white" },
  CANCELLED: { label: "Đã hủy", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
};

export default function MyOrdersPage() {
  const { store } = useCommerceStore();
  const storeReady = hasConfiguredStore(store);
  const [orders, setOrders] = useState<BuyerOrderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/buyer/orders", { cache: "no-store", credentials: "same-origin" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !data?.success) {
          setError(data?.error || "Không thể tải danh sách đơn hàng của bạn.");
          return;
        }
        setOrders(Array.isArray(data.orders) ? data.orders : []);
      })
      .catch(() => {
        if (active) setError("Lỗi kết nối máy chủ khi tải đơn hàng.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Package className="w-5 h-5 text-blue-600" />
            <span>Đơn hàng của tôi</span>
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Theo dõi toàn bộ đơn bạn đã đặt trên mọi thiết bị khi đăng nhập bằng tài khoản này.
          </p>
        </div>

        <Link
          href={storeReady ? "/my-store" : "/store-settings"}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-100 transition-colors"
        >
          <Store className="w-4 h-4 text-[#00A88F]" />
          <span>{storeReady ? "Quản lý cửa hàng" : "Mở cửa hàng"}</span>
        </Link>
      </div>

      {loading ? (
        <div className="p-12 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Đang tải đơn hàng của bạn...</span>
        </div>
      ) : error ? (
        <div role="alert" className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : orders.length === 0 ? (
        <div className="p-12 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center mx-auto">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
            Bạn chưa có đơn hàng nào
          </p>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Khi bạn đặt hàng từ bất kỳ cửa hàng Hinex nào bằng tài khoản này, đơn hàng sẽ được hiển thị tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const isSellerDelivered =
              order.order_status === "DELIVERING" && Boolean(order.delivery_confirmation?.seller_delivered_at);
            const isTransferMethod = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(order.payment?.method || "");
            const isPaid = order.payment_status === "PAID" || order.payment?.status === "PAID";
            const isClaimedTransfer = !isPaid && order.payment_claim?.status === "CLAIMED";
            const badge = isSellerDelivered
              ? {
                  label: "Đã giao • Chờ bạn xác nhận",
                  cls: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 dark:border-teal-800",
                }
              : order.order_status === "NEW" && isTransferMethod && !isPaid
              ? isClaimedTransfer
                ? {
                    label: "Chờ shop xác nhận thanh toán",
                    cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
                  }
                : {
                    label: "Chờ thanh toán",
                    cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
                  }
              : STATUS_BADGE[order.order_status] || {
                  label: order.order_status,
                  cls: "bg-neutral-100 text-neutral-700",
                };
            return (
              <Link
                key={order.id}
                href={`/my-orders/${encodeURIComponent(order.order_number)}`}
                className="block p-4 sm:p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-blue-400 dark:hover:border-blue-600 transition-all shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sm text-neutral-900 dark:text-neutral-100">
                        #{order.order_number}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500">
                      {order.store_name || "Cửa hàng"} • {formatDateTime(order.created_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-sm font-black text-blue-600 dark:text-blue-400">
                        {formatVND(order.total_amount)}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {order.items.length} sản phẩm •{" "}
                        {order.payment_status === "PAID" ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Đã thanh toán</span>
                        ) : isClaimedTransfer ? (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">Đã báo CK • Chờ shop đối soát</span>
                        ) : (
                          "Chưa thanh toán"
                        )}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-neutral-400" />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
