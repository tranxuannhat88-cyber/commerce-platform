"use client";

import { DarkSelect } from "@/components/shared/dark-select";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  ShoppingBag,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  Truck,
  CheckCheck,
  XCircle,
  QrCode,
  Zap,
  ChevronRight,
  User,
  Phone,
  MapPin,
  FileText,
  CreditCard,
  Star,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND, formatDateTime } from "@/lib/utils";
import { Order, OrderStatus } from "@/types";
import { QRModal } from "@/components/shared/qr-modal";
import { ReviewModal } from "@/components/reviews/review-modal";
import confetti from "canvas-confetti";
import { shouldApplyServerSnapshot } from "@/lib/client/server-revision";

export default function SalesOrdersPage() {
  const { orders, paymentAccounts, updateOrderStatus, confirmPayment, updateOrderShippingQuote, reviews } = useCommerceStore();
  const [activeStatus, setActiveStatus] = useState<"ALL" | OrderStatus>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [simulatingPaymentId, setSimulatingPaymentId] = useState<string | null>(null);
  const [transitioningOrderId, setTransitioningOrderId] = useState<string | null>(null);
  const [showQRModal, setShowQRModal] = useState<string | null>(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  
  // Seller Shipping Quote State
  const [quoteFeeInput, setQuoteFeeInput] = useState<number>(0);
  const [quoteNotesInput, setQuoteNotesInput] = useState<string>("");
  const [quoteSuccessMsg, setQuoteSuccessMsg] = useState(false);
  const [quoteErrorMsg, setQuoteErrorMsg] = useState<string | null>(null);
  const [quotingOrder, setQuotingOrder] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [repAccountId, setRepAccountId] = useState<string>("");
  const [repReason, setRepReason] = useState<string>("");
  const [issuingReplacement, setIssuingReplacement] = useState(false);
  const [repSuccessMsg, setRepSuccessMsg] = useState<string | null>(null);
  const [repErrorMsg, setRepErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/sync/orders", { cache: "no-store" })
      .then(async (res) => { if (res.status === 401 || res.status === 403) { setSessionError("Chưa mở phiên người bán local. Hãy mở phiên Seller tại /local-qa để đồng bộ và xác nhận đơn hàng."); return null; } setSessionError(null); return res.ok ? res.json() : null; })
      .then((data) => {
        if (data?.success && Array.isArray(data.orders) && shouldApplyServerSnapshot(localStorage, data.revision)) {
          try {
            localStorage.setItem("commerce_orders", JSON.stringify(data.orders));
          } catch {
            // ignore storage errors
          }
          window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key: "commerce_orders" } }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedOrder) return;
    const latest = orders.find((o) => o.id === selectedOrder.id);
    if (
      latest &&
      (latest.version !== selectedOrder.version ||
        latest.updated_at !== selectedOrder.updated_at ||
        latest.order_status !== selectedOrder.order_status ||
        latest.payment_status !== selectedOrder.payment_status ||
        latest.payment?.payment_status !== selectedOrder.payment?.payment_status)
    ) {
      setSelectedOrder(latest);
    }
  }, [orders, selectedOrder]);

  const filteredOrders = orders.filter((o) => {
    const matchStatus = activeStatus === "ALL" || o.order_status === activeStatus;
    const matchSearch =
      o.order_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customer_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customer_phone.includes(searchQuery);
    return matchStatus && matchSearch;
  });

  const activeIdempotencyKeysRef = useRef<Record<string, string>>({});

  const handleOrderTransition = async (orderId: string, target: OrderStatus) => {
    if (transitioningOrderId === orderId) return;
    setTransitioningOrderId(orderId);
    try {
      const updated = await updateOrderStatus(orderId, target);
      setSelectedOrder(updated);
      if (target === "COMPLETED") confetti({ particleCount: 70, origin: { y: 0.6 } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "ORDER_TRANSITION_FAILED";
      alert(
        message === "AUTH_SESSION_REQUIRED"
          ? "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại."
          : message === "LOCAL_SELLER_SESSION_REQUIRED"
            ? "Mở phiên seller tại /local-qa rồi thử lại."
            : message
      );
    } finally { setTransitioningOrderId(null); }
  };

  const handleSimulateWebhook = async (orderId: string) => {
    if (simulatingPaymentId === orderId) return;
    setSimulatingPaymentId(orderId);

    if (!activeIdempotencyKeysRef.current[orderId]) {
      activeIdempotencyKeysRef.current[orderId] = `IDEM-SIM-${orderId}-${Date.now()}`;
    }
    const currentKey = activeIdempotencyKeysRef.current[orderId];

    try {
      const res = await confirmPayment(orderId, currentKey, true);
      if (res && res.success) {
        delete activeIdempotencyKeysRef.current[orderId];
        confetti({
          particleCount: 80,
          spread: 60,
          origin: { y: 0.7 },
        });
        if (selectedOrder && selectedOrder.id === orderId) {
          setSelectedOrder((prev) =>
            res.order
              ? res.order
              : prev
                ? {
                    ...prev,
                    payment_status: "PAID",
                    payment: prev.payment ? { ...prev.payment, payment_status: "PAID" } : undefined,
                  }
                : null
          );
        }
      } else {
        alert(res?.error || "Lỗi xử lý thanh toán trên máy chủ");
      }
    } catch (err: any) {
      alert("Lỗi kết nối máy chủ: " + (err?.message || "Không xác định"));
    } finally {
      setSimulatingPaymentId(null);
    }
  };

  const ORDER_STATUS_TAB_LABELS: Record<"ALL" | OrderStatus, string> = {
    ALL: `Tất cả (${orders.length})`,
    NEW: "Mới tạo",
    CONFIRMED: "Đã xác nhận",
    PREPARING: "Đang chuẩn bị",
    DELIVERING: "Đang giao",
    COMPLETED: "Hoàn tất",
    CANCELLED: "Đã hủy",
  };

  const getStatusBadge = (status: OrderStatus, order?: Order) => {
    const sellerDeliveredAt = (order?.metadata as Record<string, any> | undefined)?.delivery_confirmation?.seller_delivered_at;
    switch (status) {
      case "NEW":
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">Mới tạo</span>;
      case "CONFIRMED":
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Đã xác nhận</span>;
      case "PREPARING":
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300">Đang chuẩn bị</span>;
      case "DELIVERING":
        if (sellerDeliveredAt) {
          return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 dark:border-teal-800 whitespace-nowrap">Đã báo giao • Chờ khách</span>;
        }
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">Đang giao</span>;
      case "COMPLETED":
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 text-white">Hoàn tất</span>;
      case "CANCELLED":
        return <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">Đã hủy</span>;
    }
  };

  const isBuyerClaimedTransfer = (order: Order) =>
    order.payment_claim?.status === "CLAIMED" ||
    (order.metadata as Record<string, any> | undefined)?.payment_claim?.status === "CLAIMED";

  const getPaymentBadge = (order: Order) => {
    const method = order.payment_snapshot?.method_type || order.payment?.payment_method || "VIETQR";
    const status = order.payment?.payment_status;

    if (status === "PAID") {
      return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500 text-white">✓ Đã thanh toán</span>;
    }

    if (isBuyerClaimedTransfer(order)) {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700/80">
          Khách báo đã CK
        </span>
      );
    }

    switch (method) {
      case "COD":
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500 text-white">COD Chờ thu</span>;
      case "DEPOSIT":
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white">
            Cọc ({order.payment_snapshot?.deposit_amount ? formatVND(order.payment_snapshot.deposit_amount) : "30%"})
          </span>
        );
      case "PAY_LATER":
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-600 text-white">
            Công nợ ({order.payment_snapshot?.terms?.replace('_', ' ') || "NET 30"})
          </span>
        );
      case "PAY_AT_STORE":
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-600 text-white">Tại cửa hàng</span>;
      default:
        return <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-300">VietQR Chưa trả</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div>
        <h2 className="text-xl md:text-2xl font-black text-neutral-900 dark:text-neutral-100">
          Quản Lý Đơn Bán Hàng
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Theo dõi đơn hàng phát sinh từ Trang cửa hàng, Offer và Báo giá đã chốt
        </p>
      </div>

      {sessionError && (
        <div role="alert" className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>{sessionError}</span>
          <Link href="/login?next=/sell/orders" className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs">
            Đăng nhập lại
          </Link>
        </div>
      )}

      {/* Filter Tabs & Search */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto w-full md:w-auto p-1 bg-neutral-200/60 dark:bg-neutral-800 rounded-xl">
          {(["ALL", "NEW", "CONFIRMED", "PREPARING", "DELIVERING", "COMPLETED", "CANCELLED"] as const).map((st) => (
            <button
              key={st}
              onClick={() => setActiveStatus(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeStatus === st
                  ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-xs"
                  : "text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
              }`}
            >
              {ORDER_STATUS_TAB_LABELS[st]}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            placeholder="Tìm theo mã đơn, tên, SĐT..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100"
          />
        </div>
      </div>

      {/* ORDERS LIST TABLE */}
      <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-400 font-bold uppercase">
              <tr>
                <th className="py-3 px-4">Mã Đơn & Nguồn</th>
                <th className="py-3 px-4">Khách Hàng</th>
                <th className="py-3 px-4">Sản Phẩm</th>
                <th className="py-3 px-4">Tổng Tiền</th>
                <th className="py-3 px-4">Thanh Toán</th>
                <th className="py-3 px-4">Trạng Thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-neutral-400 text-xs">
                    Không tìm thấy đơn hàng nào
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order) => (
                  <tr
                    key={order.id}
                    onClick={() => { setSelectedOrder(order); setQuoteFeeInput(order.shipping_fee ?? 0); setQuoteNotesInput(order.shipping_snapshot?.quote_notes || ""); setQuoteSuccessMsg(false); setQuoteErrorMsg(null); }}
                    className="hover:bg-[#E6F7F4]/50 dark:hover:bg-teal-950/20 cursor-pointer transition-all group"
                  >
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-neutral-900 dark:text-neutral-100 group-hover:text-[#007C73] dark:group-hover:text-[#00D1C2] transition-colors">
                        {order.order_number}
                      </div>
                      <div className="text-[10px] text-neutral-400 mt-0.5">
                        {order.source_type === "SOURCE_QUOTATION" ? "📑 Từ Báo giá" : "🏪 Từ Trang cửa hàng"} • {formatDateTime(order.created_at)}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-neutral-800 dark:text-neutral-200">
                        {order.customer_name}
                      </div>
                      <div className="text-[11px] text-neutral-500">{order.customer_phone}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="text-neutral-700 dark:text-neutral-300 font-medium">
                        {order.items?.[0]?.item_name || "Sản phẩm"}
                      </div>
                      {(order.items?.length || 0) > 1 && (
                        <div className="text-[10px] text-neutral-400">
                          + {(order.items?.length || 0) - 1} mục khác
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 font-bold text-neutral-900 dark:text-neutral-100">
                      {formatVND(order.total_amount)}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        {getPaymentBadge(order)}
                        {order.order_status !== "CANCELLED" &&
                          order.payment?.payment_status !== "PAID" &&
                          order.payment_status !== "PAID" &&
                          order.shipping_status !== "QUOTING" &&
                          ["UNPAID", "COD_PENDING"].includes(order.payment?.payment_status || order.payment_status || "UNPAID") &&
                          (!["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(order.payment_snapshot?.method_type || order.payment?.payment_method || "VIETQR") ||
                            isBuyerClaimedTransfer(order)) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSimulateWebhook(order.id);
                            }}
                            disabled={simulatingPaymentId === order.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
                            title={
                              (order.payment_snapshot?.method_type || order.payment?.payment_method) === "COD"
                                ? "Ghi nhận đã thu tiền COD"
                                : "Xác nhận đã nhận tiền chuyển khoản từ khách"
                            }
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>
                              {simulatingPaymentId === order.id
                                ? "..."
                                : (order.payment_snapshot?.method_type || order.payment?.payment_method) === "COD"
                                  ? "Thu COD"
                                  : "Xác nhận đã nhận"}
                            </span>
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      {getStatusBadge(order.order_status, order)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ORDER DETAILS MODAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-neutral-900 rounded-3xl shadow-2xl border border-neutral-200 dark:border-neutral-800 max-h-[90vh] overflow-y-auto p-6 space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold text-neutral-900 dark:text-neutral-100">
                    Đơn hàng {selectedOrder.order_number}
                  </h3>
                  {getStatusBadge(selectedOrder.order_status, selectedOrder)}
                  <Link
                    href={`/transaction/${selectedOrder.id}/verify`}
                    target="_blank"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-[#007C73] dark:text-[#00D1C2] bg-[#E6F7F4] dark:bg-teal-950/60 hover:bg-teal-100 transition-colors"
                    title="Xem Hộ Chiếu Giao Dịch"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Hộ chiếu</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Ngày tạo: {formatDateTime(selectedOrder.created_at)}
                </p>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 text-neutral-400 hover:text-neutral-600 rounded-full"
              >
                ✕
              </button>
            </div>

            {/* Customer & Shipping Info */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/60 dark:border-neutral-700 text-xs">
              <div>
                <p className="font-bold text-neutral-900 dark:text-neutral-100 mb-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  <span>Khách hàng</span>
                </p>
                <p className="font-semibold text-neutral-800 dark:text-neutral-200">{selectedOrder.customer_name}</p>
                <p className="text-neutral-500 mt-0.5 flex items-center gap-1">
                  <Phone className="w-3 h-3" />
                  <span>{selectedOrder.customer_phone}</span>
                </p>
                {selectedOrder.customer_email && (
                  <p className="text-neutral-500">{selectedOrder.customer_email}</p>
                )}
              </div>

              <div>
                <p className="font-bold text-neutral-900 dark:text-neutral-100 mb-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-red-500" />
                  <span>Địa chỉ nhận hàng & Định vị</span>
                </p>
                <p className="text-neutral-700 dark:text-neutral-300">
                  {selectedOrder.shipping_address?.full_address || "Giao dịch trực tiếp / Dịch vụ kỹ thuật"}
                </p>

                {(selectedOrder.shipping_address?.map_url || (selectedOrder.shipping_address?.latitude && selectedOrder.shipping_address?.longitude)) && (
                  <div className="mt-2 pt-2 border-t border-neutral-200/60 dark:border-neutral-700/60 flex items-center gap-2">
                    <a
                      href={selectedOrder.shipping_address.map_url || `https://maps.google.com/?q=${selectedOrder.shipping_address.latitude},${selectedOrder.shipping_address.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1 shadow-xs transition-all"
                    >
                      <MapPin className="w-3 h-3" />
                      <span>📍 Mở Google Maps chỉ đường ↗</span>
                    </a>
                  </div>
                )}

                {selectedOrder.customer_notes && (
                  <p className="mt-1.5 text-amber-700 dark:text-amber-400 font-medium">
                    Ghi chú: {selectedOrder.customer_notes}
                  </p>
                )}
              </div>
            </div>

            {/* Line Items */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400 mb-2">
                Danh sách sản phẩm & dịch vụ
              </h4>
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden">
                {selectedOrder.items?.map((item) => (
                  <div key={item.id} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-neutral-900 dark:text-neutral-100">{item.item_name}</p>
                      {item.variant_name && (
                        <p className="text-[11px] text-neutral-500">Phân loại: {item.variant_name}</p>
                      )}
                      <p className="text-[11px] text-neutral-400">
                        {formatVND(item.unit_price)} × {item.quantity}
                      </p>
                    </div>
                    <div className="font-bold text-neutral-900 dark:text-neutral-100">
                      {formatVND(item.total_price)}
                    </div>
                  </div>
                ))}

                <div className="p-3 bg-neutral-50 dark:bg-neutral-800/40 space-y-1.5 text-xs">
                  <div className="flex justify-between text-neutral-500">
                    <span>Tạm tính:</span>
                    <span>{formatVND(selectedOrder.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-neutral-500">
                    <span className="flex items-center gap-1">
                      <span>Phí giao hàng:</span>
                      {selectedOrder.shipping_snapshot?.method_name && (
                        <span className="text-[10px] text-neutral-400">({selectedOrder.shipping_snapshot.method_name})</span>
                      )}
                    </span>
                    <span className="font-bold">
                      {selectedOrder.shipping_status === "QUOTING" ? (
                        <span className="text-amber-600">⏳ Đang chờ báo phí ship</span>
                      ) : selectedOrder.shipping_fee === 0 ? (
                        <span className="text-emerald-600">0đ (Miễn phí)</span>
                      ) : (
                        <span className="text-neutral-800 dark:text-neutral-200">{formatVND(selectedOrder.shipping_fee)}</span>
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-neutral-900 dark:text-neutral-100 pt-1 border-t border-neutral-200 dark:border-neutral-700">
                    <span>Tổng tiền thanh toán:</span>
                    <span className="text-blue-600">{formatVND(selectedOrder.total_amount)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* PAYMENT & FULFILLMENT SNAPSHOT CARD */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Payment Snapshot (Bất biến) */}
              <div className="p-3.5 rounded-2xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/50 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-blue-950 dark:text-blue-200 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-blue-600" />
                    <span>Điều Kiện Thanh Toán (Snapshot gốc)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300">
                    {selectedOrder.payment_snapshot?.method_type || selectedOrder.payment?.payment_method || "VIETQR"}
                  </span>
                </div>

                <div className="space-y-1 text-neutral-600 dark:text-neutral-400 text-[11px]">
                  <p>
                    <strong>Phương thức:</strong> {selectedOrder.payment_snapshot?.method_name || selectedOrder.payment?.payment_method}
                  </p>
                  {selectedOrder.payment_snapshot?.deposit_amount !== undefined && (
                    <div className="p-2 rounded-lg bg-white dark:bg-neutral-800 border border-blue-100 dark:border-blue-900/40 text-blue-900 dark:text-blue-200 space-y-0.5">
                      <p>Tiền cọc cần thu: <strong>{formatVND(selectedOrder.payment_snapshot.deposit_amount)}</strong></p>
                      <p className="text-neutral-500">Còn lại thu khi giao: {formatVND(selectedOrder.payment_snapshot.remaining_amount || 0)}</p>
                    </div>
                  )}
                  {selectedOrder.payment_snapshot?.payment_due_date && (
                    <p className="text-purple-700 dark:text-purple-300 font-medium">
                      Hạn thanh toán công nợ: <strong>{new Date(selectedOrder.payment_snapshot.payment_due_date).toLocaleDateString("vi-VN")}</strong> ({selectedOrder.payment_snapshot.terms})
                    </p>
                  )}
                  {selectedOrder.payment_snapshot?.bank_account_snapshot && (
                    <p className="text-neutral-500">
                      TK gốc: {selectedOrder.payment_snapshot.bank_account_snapshot.bank_short_name} - {selectedOrder.payment_snapshot.bank_account_snapshot.account_number} ({selectedOrder.payment_snapshot.bank_account_snapshot.account_name})
                    </p>
                  )}
                  {selectedOrder.payment?.payment_status !== "PAID" &&
                    selectedOrder.payment_status !== "PAID" &&
                    (selectedOrder.payment_claim?.status === "CLAIMED" || selectedOrder.metadata?.payment_claim_status === "CLAIMED") && (
                    <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-semibold">
                      Khách báo đã chuyển khoản
                      {selectedOrder.payment_claim?.claimed_at ? ` lúc ${formatDateTime(selectedOrder.payment_claim.claimed_at)}` : ""}
                      {selectedOrder.payment_claim?.note ? ` (${selectedOrder.payment_claim.note})` : ""}
                      . Vui lòng kiểm tra biến động số dư trước khi xác nhận đã thu tiền.
                    </div>
                  )}
                </div>
              </div>

              {/* Fulfillment Snapshot */}
              <div className="p-3.5 rounded-2xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-900/50 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-purple-950 dark:text-purple-200 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-purple-600" />
                    <span>Hình Thức Giao Nhận (Snapshot)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300">
                    {selectedOrder.fulfillment_snapshot?.method_type || "DELIVERY"}
                  </span>
                </div>

                <div className="space-y-1 text-neutral-600 dark:text-neutral-400 text-[11px]">
                  <p>
                    <strong>Hình thức:</strong> {selectedOrder.fulfillment_snapshot?.method_name || "Giao hàng tận nơi"}
                  </p>
                  {selectedOrder.fulfillment_snapshot?.pickup_location && (
                    <p className="text-neutral-700 dark:text-neutral-300 font-medium">
                      Điểm nhận: {selectedOrder.fulfillment_snapshot.pickup_location}
                    </p>
                  )}
                  {selectedOrder.fulfillment_snapshot?.estimated_delivery && (
                    <p className="text-neutral-500">
                      Thời gian dự kiến: {selectedOrder.fulfillment_snapshot.estimated_delivery}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* SELLER SHIPPING QUOTE INPUT (For Quote Later Orders) */}
            {(selectedOrder.shipping_status === "QUOTING" || selectedOrder.shipping_snapshot?.method_type === "QUOTE_LATER" || selectedOrder.fulfillment_snapshot?.method_type === "SHIPPING_QUOTE_LATER") && (() => {
              const isQuoteLocked =
                selectedOrder.payment_status === "PAID" ||
                selectedOrder.payment?.payment_status === "PAID" ||
                ["DELIVERING", "COMPLETED", "CANCELLED"].includes(selectedOrder.order_status);
              return (
                <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-amber-600" />
                      <span>Xác Nhận Cước Vận Chuyển Cho Đơn Hàng (Báo Phí Sau)</span>
                    </h4>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      selectedOrder.shipping_status === "QUOTED"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}>
                      {selectedOrder.shipping_status === "QUOTED" ? "✓ Đã báo phí" : "⏳ Chờ báo giá"}
                    </span>
                  </div>

                  {isQuoteLocked ? (
                    <p className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                      Cước vận chuyển đã khóa ({selectedOrder.shipping_fee.toLocaleString("vi-VN")}đ) vì đơn đã thanh toán hoặc đang giao / hoàn tất / đã hủy.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="block text-[11px] font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                            Cước vận chuyển thực tế (đ) *
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={Number.isFinite(quoteFeeInput) ? quoteFeeInput : 0}
                            onChange={(e) => setQuoteFeeInput(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                            className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 font-bold"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                            Ghi chú cước xe tải / quy cách giao
                          </label>
                          <input
                            type="text"
                            value={quoteNotesInput}
                            onChange={(e) => setQuoteNotesInput(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                          />
                        </div>
                      </div>

                      {quoteSuccessMsg && (
                        <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          ✓ Đã cập nhật cước vận chuyển và gửi thông báo tới khách hàng thành công!
                        </p>
                      )}
                      {quoteErrorMsg && (
                        <p className="text-[11px] font-bold text-red-600 dark:text-red-400">
                          {quoteErrorMsg}
                        </p>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={quotingOrder}
                          onClick={async () => {
                            if (!Number.isSafeInteger(quoteFeeInput) || quoteFeeInput < 0) {
                              setQuoteErrorMsg("Cước vận chuyển phải là số nguyên >= 0đ.");
                              return;
                            }
                            setQuoteErrorMsg(null);
                            setQuotingOrder(true);
                            try {
                              const updated = await updateOrderShippingQuote(selectedOrder.id, quoteFeeInput, quoteNotesInput);
                              setSelectedOrder(updated);
                              setQuoteSuccessMsg(true);
                              setTimeout(() => setQuoteSuccessMsg(false), 2500);
                            } catch (err) {
                              setQuoteErrorMsg(err instanceof Error ? err.message : "Không thể lưu báo phí vận chuyển.");
                            } finally {
                              setQuotingOrder(false);
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>{quotingOrder ? "Đang lưu..." : "Lưu & Báo Phí Vận Chuyển Cho Khách"}</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            {/* REPLACEMENT PAYMENT INSTRUCTION (QD-08) */}
            {selectedOrder.payment?.payment_status !== "PAID" &&
              selectedOrder.payment_status !== "PAID" &&
              selectedOrder.order_status !== "CANCELLED" && (() => {
                const activeRep = selectedOrder.metadata?.active_payment_instruction as
                  | { bank_name?: string; account_number?: string; account_holder?: string; reason?: string; created_at?: string }
                  | undefined;
                const activePayAccounts = (paymentAccounts || []).filter((a) => a.verification_status !== "SUSPENDED");
                return (
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <h4 className="font-bold text-neutral-900 dark:text-neutral-100">
                        Hướng Dẫn Thanh Toán Thay Thế (QD-08)
                      </h4>
                      {activeRep?.account_number && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                          Đang dùng hướng dẫn thay thế
                        </span>
                      )}
                    </div>
                    {activeRep?.account_number && (
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
                        TK thay thế hiện tại: <strong>{activeRep.bank_name}</strong> - <span className="font-mono">{activeRep.account_number}</span> ({activeRep.account_holder}) • Lý do: {activeRep.reason}
                      </p>
                    )}
                    {activePayAccounts.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <DarkSelect
                          value={repAccountId}
                          options={[
                            { value: "", label: "-- Chọn tài khoản nhận thay thế --" },
                            ...activePayAccounts.map((acc) => ({
                              value: acc.id,
                              label: `${acc.bank_short_name} - ${acc.account_number} (${acc.account_name})`,
                            })),
                          ]}
                          onChange={(val) => setRepAccountId(val)}
                        />
                        <input
                          type="text"
                          value={repReason}
                          onChange={(e) => setRepReason(e.target.value)}
                          placeholder="Lý do đổi TK nhận (VD: TK cũ bảo trì)"
                          className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                        />
                      </div>
                    )}
                    {repErrorMsg && <p className="text-[11px] font-bold text-red-600">{repErrorMsg}</p>}
                    {repSuccessMsg && <p className="text-[11px] font-bold text-emerald-600">{repSuccessMsg}</p>}
                    {activePayAccounts.length > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={issuingReplacement || !repAccountId || repReason.trim().length < 3}
                          onClick={async () => {
                            setRepErrorMsg(null);
                            setRepSuccessMsg(null);
                            setIssuingReplacement(true);
                            try {
                              const res = await fetch(`/api/orders/${encodeURIComponent(selectedOrder.id)}/payment-instruction`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "same-origin",
                                body: JSON.stringify({ payment_account_id: repAccountId, reason: repReason }),
                              });
                              const json = await res.json().catch(() => null);
                              if (!res.ok || !json?.success) {
                                throw new Error(json?.error || "Không thể phát hành hướng dẫn thay thế.");
                              }
                              setSelectedOrder(json.order as Order);
                              setRepReason("");
                              setRepSuccessMsg("Đã phát hành hướng dẫn thanh toán thay thế (giữ nguyên Snapshot gốc).");
                            } catch (err) {
                              setRepErrorMsg(err instanceof Error ? err.message : "Lỗi kết nối máy chủ.");
                            } finally {
                              setIssuingReplacement(false);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                        >
                          {issuingReplacement ? "Đang cập nhật..." : "Phát Hành Hướng Dẫn Thay Thế"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Status Change Controls */}
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700 space-y-3">
              <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                Cập nhật trạng thái đơn:
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {selectedOrder.order_status === "NEW" && (() => {
                  const payMethod = selectedOrder.payment_snapshot?.method_type || selectedOrder.payment?.payment_method || "VIETQR";
                  const isPaid = selectedOrder.payment?.payment_status === "PAID" || selectedOrder.payment_status === "PAID";
                  const isPrepaidTransfer = ["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(payMethod);
                  if (selectedOrder.shipping_status === "QUOTING") {
                    return (
                      <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                        Chờ báo phí vận chuyển
                      </span>
                    );
                  }
                  if (isPrepaidTransfer && !isPaid) {
                    if (isBuyerClaimedTransfer(selectedOrder)) {
                      return null;
                    }
                    return (
                      <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                        Chờ khách chuyển khoản
                      </span>
                    );
                  }
                  return (
                    <button
                      disabled={transitioningOrderId === selectedOrder.id}
                      onClick={() => void handleOrderTransition(selectedOrder.id, "CONFIRMED")}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-100 text-emerald-800 hover:bg-emerald-200 disabled:opacity-50 cursor-pointer"
                    >
                      Xác nhận đơn
                    </button>
                  );
                })()}
                {selectedOrder.order_status === "CONFIRMED" && <button disabled={transitioningOrderId === selectedOrder.id} onClick={() => void handleOrderTransition(selectedOrder.id, "PREPARING")} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-purple-100 text-purple-800 hover:bg-purple-200 disabled:opacity-50">Đang chuẩn bị</button>}
                {selectedOrder.order_status === "PREPARING" && selectedOrder.fulfillment_snapshot?.method_type !== "STORE_PICKUP" && selectedOrder.has_physical_items && !["ON_SITE_SERVICE", "DIGITAL", "NO_DELIVERY"].includes(selectedOrder.fulfillment_snapshot?.method_type || "") && <button disabled={transitioningOrderId === selectedOrder.id} onClick={() => void handleOrderTransition(selectedOrder.id, "DELIVERING")} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-100 text-amber-800 hover:bg-amber-200 disabled:opacity-50">Bàn giao cho đơn vị giao</button>}
                {selectedOrder.order_status === "PREPARING" && (selectedOrder.fulfillment_snapshot?.method_type === "STORE_PICKUP" || !selectedOrder.has_physical_items || ["ON_SITE_SERVICE", "DIGITAL", "NO_DELIVERY"].includes(selectedOrder.fulfillment_snapshot?.method_type || "")) && (
                  <button
                    disabled={transitioningOrderId === selectedOrder.id}
                    onClick={() => void handleOrderTransition(selectedOrder.id, "COMPLETED")}
                    className="px-4 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    ✓ {selectedOrder.fulfillment_snapshot?.method_type === "STORE_PICKUP" ? "Đã bàn giao khách (Trừ kho)" : "Hoàn tất dịch vụ"}
                  </button>
                )}
                {selectedOrder.order_status === "DELIVERING" && (() => {
                  const dc = (selectedOrder.metadata as Record<string, any> | undefined)?.delivery_confirmation as
                    | { seller_delivered_at?: string; auto_complete_at?: string }
                    | undefined;
                  const deliveredAt = dc?.seller_delivered_at;
                  const autoCompleteAt = dc?.auto_complete_at;
                  const isOverdueForAutoComplete = autoCompleteAt ? Date.now() >= new Date(autoCompleteAt).getTime() : false;

                  if (!deliveredAt) {
                    return (
                      <button
                        type="button"
                        disabled={transitioningOrderId === selectedOrder.id}
                        onClick={async () => {
                          setTransitioningOrderId(selectedOrder.id);
                          try {
                            const res = await fetch(`/api/orders/${encodeURIComponent(selectedOrder.id)}/mark-delivered`, {
                              method: "POST",
                              credentials: "same-origin",
                            });
                            const json = await res.json().catch(() => null);
                            if (!res.ok || !json?.success) {
                              throw new Error(json?.error || "Không thể báo đã giao hàng.");
                            }
                            setSelectedOrder(json.order as Order);
                          } catch (err) {
                            alert(err instanceof Error ? err.message : "Không thể báo đã giao hàng.");
                          } finally {
                            setTransitioningOrderId(null);
                          }
                        }}
                        className="px-4 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm disabled:opacity-50 cursor-pointer"
                      >
                        ✓ Báo đã giao hàng
                      </button>
                    );
                  }

                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                        ✓ Đã báo giao lúc {formatDateTime(deliveredAt)} • Chờ khách xác nhận nhận hàng
                      </span>
                      {isOverdueForAutoComplete && (
                        <button
                          disabled={transitioningOrderId === selectedOrder.id}
                          onClick={() => void handleOrderTransition(selectedOrder.id, "COMPLETED")}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm disabled:opacity-50 cursor-pointer"
                        >
                          ✓ Chốt hoàn tất (quá hạn chờ)
                        </button>
                      )}
                    </div>
                  );
                })()}
                {["NEW", "CONFIRMED", "PREPARING"].includes(selectedOrder.order_status) && <button disabled={transitioningOrderId === selectedOrder.id} onClick={() => void handleOrderTransition(selectedOrder.id, "CANCELLED")} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-100 text-red-800 hover:bg-red-200 disabled:opacity-50">Hủy đơn (Nhả giữ chỗ)</button>}
                {selectedOrder.payment?.payment_status !== "PAID" &&
                  selectedOrder.payment_status !== "PAID" &&
                  selectedOrder.order_status !== "CANCELLED" &&
                  selectedOrder.shipping_status !== "QUOTING" &&
                  (!["VIETQR", "BANK_TRANSFER", "DEPOSIT"].includes(selectedOrder.payment_snapshot?.method_type || selectedOrder.payment?.payment_method || "VIETQR") ||
                    isBuyerClaimedTransfer(selectedOrder)) && (
                  <button
                    type="button"
                    disabled={simulatingPaymentId === selectedOrder.id}
                    onClick={() => void handleSimulateWebhook(selectedOrder.id)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {simulatingPaymentId === selectedOrder.id
                        ? "Đang ghi nhận..."
                        : (selectedOrder.payment_snapshot?.method_type || selectedOrder.payment?.payment_method) === "COD"
                          ? "Ghi nhận đã thu COD"
                          : "Xác nhận đã nhận tiền"}
                    </span>
                  </button>
                )}
              </div>

              {/* Review Buyer Option when Completed */}
              {selectedOrder.order_status === "COMPLETED" && (
                <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-700/60 flex items-center justify-between">
                  <div className="text-xs text-neutral-500">
                    Giao dịch đã hoàn tất. Bạn có thể đánh giá độ tin cậy của khách hàng.
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5 fill-white text-white" />
                    <span>Đánh Giá Người Mua</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Verified Review Modal for Seller -> Buyer */}
      {showReviewModal && selectedOrder && (
        <ReviewModal
          isOpen={showReviewModal}
          onClose={() => setShowReviewModal(false)}
          order={selectedOrder}
          forcedRole="SELLER"
        />
      )}
    </div>
  );
}
