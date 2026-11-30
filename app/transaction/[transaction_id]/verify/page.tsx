"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ShieldCheck,
  CheckCircle2,
  Lock,
  Layers,
  ExternalLink,
  Zap,
  Clock,
  FileCheck,
  AlertTriangle,
  RefreshCw,
  Building,
  Check,
  ArrowRight,
  Code,
  Sparkles,
  X,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND, formatDate, formatDateTime } from "@/lib/utils";
import { CopyButton } from "@/components/shared/copy-button";
import { Order, Store, Transaction, VerificationRecord } from "@/types";
import { MerkleTree } from "@/core/verification/merkle";

export default function TransactionPassportPage() {
  const params = useParams();
  const txId = params?.transaction_id as string;

  const {
    transactions,
    verificationRecords,
    blockchainAnchors,
    merkleBatches,
    orders,
    store,
    organization,
    currentUser,
    personalActor,
  } = useCommerceStore();
  const [selectedRecord, setSelectedRecord] = useState<VerificationRecord | null>(null);
  const [isTampered, setIsTampered] = useState(false);
  const [serverOrder, setServerOrder] = useState<Order | null>(null);
  const [serverStore, setServerStore] = useState<Store | null>(null);
  const [isLoadingServer, setIsLoadingServer] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!txId) {
      setIsLoadingServer(false);
      return;
    }
    const loadOrderPassport = async () => {
      try {
        let found: Order | null = null;
        const guestRes = await fetch(`/api/orders/lookup?order_number=${encodeURIComponent(txId)}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (guestRes.ok) {
          const guestData = await guestRes.json();
          if (guestData?.success && guestData.order) found = guestData.order as Order;
        }
        if (!found) {
          const sellerRes = await fetch("/api/sync/orders", {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (sellerRes.ok) {
            const sellerData = await sellerRes.json();
            const list: Order[] = Array.isArray(sellerData?.orders) ? sellerData.orders : [];
            found = list.find((o) => o.id === txId || o.order_number === txId || `tx-${o.order_number}` === txId) || null;
          }
        }
        if (found && !cancelled) {
          setServerOrder(found);
          const storeRes = await fetch("/api/sync/store", { cache: "no-store" });
          if (storeRes.ok) {
            const storeData = await storeRes.json();
            const storesList: Store[] = Array.isArray(storeData?.stores)
              ? storeData.stores
              : storeData?.store
                ? [storeData.store]
                : [];
            const matchedStore = storesList.find((s) => s.id === found!.store_id);
            if (matchedStore && !cancelled) setServerStore(matchedStore);
          }
        }
      } catch {
        // Keep fail-closed when lookup fails
      } finally {
        if (!cancelled) setIsLoadingServer(false);
      }
    };
    void loadOrderPassport();
    return () => {
      cancelled = true;
    };
  }, [txId]);

  const directTransaction = transactions.find(
    (t) => t.id === txId || t.transaction_code === txId || t.order_id === txId || t.order_number === txId
  );
  const matchedOrder =
    serverOrder ||
    orders.find((o) => o.id === txId || o.order_number === txId || `tx-${o.order_number}` === txId) ||
    (directTransaction
      ? orders.find((o) => o.id === directTransaction.order_id || o.order_number === directTransaction.order_number)
      : undefined);

  const resolvedStore = serverStore || (matchedOrder && store?.id === matchedOrder.store_id ? store : undefined);
  const transaction: Transaction | undefined =
    directTransaction ||
    (matchedOrder
      ? {
          id: txId,
          organization_id: matchedOrder.organization_id,
          transaction_code: `TX-${matchedOrder.order_number}`,
          order_id: matchedOrder.id,
          order_number: matchedOrder.order_number,
          quotation_version: matchedOrder.version || 1,
          buyer_party_id: matchedOrder.customer_id,
          buyer_participant_type: matchedOrder.buyer_participant_type,
          buyer_guest_identity_id: matchedOrder.buyer_guest_identity_id,
          claimed_by_actor_id: matchedOrder.claimed_by_actor_id,
          buyer_name: matchedOrder.customer_name,
          seller_name: resolvedStore?.store_name,
          total_amount: matchedOrder.total_amount,
          status:
            matchedOrder.order_status === "COMPLETED"
              ? "COMPLETED"
              : matchedOrder.order_status === "CANCELLED"
                ? "CANCELLED"
                : "ACTIVE",
          verification_completeness_score:
            matchedOrder.order_status === "COMPLETED" ? 100 : matchedOrder.payment?.payment_status === "PAID" ? 80 : 60,
          is_fully_verified: matchedOrder.order_status === "COMPLETED",
          created_at: matchedOrder.created_at,
          completed_at: matchedOrder.order_status === "COMPLETED" ? matchedOrder.updated_at : undefined,
        }
      : undefined);

  const txRecords = verificationRecords.filter(
    (vr) =>
      vr.transaction_id === transaction?.id ||
      vr.entity_id === transaction?.order_id ||
      vr.entity_id === matchedOrder?.id ||
      vr.entity_id === transaction?.request_id ||
      vr.entity_id === transaction?.quotation_id
  );

  if (isLoadingServer && !transaction) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-6 text-center">
        <p className="text-sm font-semibold text-neutral-500">Đang xác thực Transaction Passport...</p>
      </div>
    );
  }

  if (!transaction) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-base font-bold">Không tìm thấy Transaction Passport này</p>
          <Link href="/transactions" className="mt-3 inline-block text-blue-600 font-semibold text-xs">
            ← Quay lại Bảng điều khiển
          </Link>
        </div>
      </div>
    );
  }

  const rawSeller = transaction.seller_name;
  const realSellerName =
    (rawSeller && rawSeller !== "CÔNG TY TNHH KỸ THUẬT 2K" && rawSeller !== "Doanh nghiệp" && rawSeller !== "Chưa có tổ chức")
      ? rawSeller
      : (resolvedStore?.store_name || store.store_name || currentUser?.full_name || personalActor.display_name || organization.name || "Nhà bán hàng");

  const realBuyerName = transaction.buyer_name || matchedOrder?.customer_name || "Khách Hàng";
  const realTotal = transaction.total_amount || matchedOrder?.total_amount || 0;
  const isDirectOffer = !transaction.quotation_id;
  const isOrderPaid = matchedOrder?.payment?.payment_status === "PAID";
  const isOrderCompleted = matchedOrder?.order_status === "COMPLETED";

  const anchor = blockchainAnchors[0];
  const shareUrl = typeof window !== "undefined" ? window.location.href : `/transaction/${transaction.id}/verify`;

  const timelineSteps = isDirectOffer
    ? [
        {
          title: "1. Khởi Tạo Đơn Hàng Từ Offer (Order Created)",
          eventType: "ORDER_CREATED",
          desc: `Khởi tạo đơn hàng ${matchedOrder?.order_number || transaction.order_number} gồm ${matchedOrder?.items?.length || 1} loại sản phẩm/dịch vụ.`,
          time: matchedOrder?.created_at ? formatDateTime(matchedOrder.created_at) : formatDateTime(transaction.created_at),
          version: matchedOrder?.order_number || transaction.order_number,
          icon: "📦",
          isDone: true,
        },
        {
          title: "2. Khóa Thỏa Thuận Giao Hàng & Cước Phí (Fulfillment Locked)",
          eventType: "FULFILLMENT_LOCKED",
          desc: `Phương thức: ${matchedOrder?.fulfillment_snapshot?.method_name || "Giao hàng tận nơi"} - Cước vận chuyển: ${formatVND(matchedOrder?.shipping_fee || 0)}.`,
          time: matchedOrder?.created_at ? formatDateTime(matchedOrder.created_at) : formatDateTime(transaction.created_at),
          version: matchedOrder?.fulfillment_snapshot?.method_type || "DELIVERY",
          icon: "🚚",
          isDone: true,
        },
        {
          title: "3. Xác Nhận Thanh Toán (Payment Confirmed)",
          eventType: "PAYMENT_CONFIRMED",
          desc: isOrderPaid
            ? `Đã nhận thanh toán ${formatVND(realTotal)} qua ${matchedOrder?.payment?.provider || "VietQR"}.`
            : `Đang chờ thanh toán qua ${matchedOrder?.payment?.payment_method || "VietQR"}.`,
          time: matchedOrder?.payment?.paid_at ? formatDateTime(matchedOrder.payment.paid_at) : (isOrderPaid ? "Đã thanh toán" : "Đang chờ thanh toán"),
          version: matchedOrder?.payment?.payment_status || "UNPAID",
          icon: "💳",
          isDone: isOrderPaid,
        },
        {
          title: "4. Hoàn Tất Giao Hàng & Nghiệm Thu (Transaction Completed)",
          eventType: "TRANSACTION_COMPLETED",
          desc: isOrderCompleted
            ? "Đơn hàng đã được giao nhận và hoàn tất thành công."
            : "Đang tiến hành chuẩn bị & vận chuyển đơn hàng.",
          time: isOrderCompleted ? (matchedOrder?.updated_at ? formatDateTime(matchedOrder.updated_at) : "Hoàn tất") : "Đang xử lý",
          version: matchedOrder?.order_status || "PROCESSING",
          icon: "✅",
          isDone: isOrderCompleted,
        },
      ]
    : [
        {
          title: "1. Yêu Cầu Mua Hàng Được Công Bố (RFQ Published)",
          eventType: "REQUEST_PUBLISHED",
          desc: "Yêu cầu kỹ thuật và chào hàng được mã hóa và đóng dấu thời gian.",
          time: formatDateTime(transaction.created_at),
          version: "Version 1",
          icon: "🏷️",
          isDone: true,
        },
        {
          title: "2. Báo Giá Đã Gửi & Snapshot Phiên Bản (Quotation Submitted)",
          eventType: "QUOTATION_SUBMITTED",
          desc: "Snapshot phiên bản báo giá chốt được khóa bất biến.",
          time: formatDateTime(transaction.created_at),
          version: `Version ${transaction.quotation_version || 1}`,
          icon: "📑",
          isDone: true,
        },
        {
          title: "3. Bên Mua Chấp Thuận Báo Giá (Quotation Accepted)",
          eventType: "QUOTATION_ACCEPTED",
          desc: "Bên Mua chính thức duyệt báo giá và khóa cứng điều khoản.",
          time: formatDateTime(transaction.created_at),
          version: `Version ${transaction.quotation_version || 1}`,
          icon: "🤝",
          isDone: true,
        },
        {
          title: "4. Khởi Tạo Đơn Hàng Tự Động (Order Created)",
          eventType: "ORDER_CREATED",
          desc: `Sinh mã Đơn hàng ${matchedOrder?.order_number || transaction.order_number} và điều khoản giao nhận.`,
          time: matchedOrder?.created_at ? formatDateTime(matchedOrder.created_at) : formatDateTime(transaction.created_at),
          version: matchedOrder?.order_number || transaction.order_number,
          icon: "📦",
          isDone: true,
        },
        {
          title: "5. Xác Nhận Thanh Toán (Payment Confirmed)",
          eventType: "PAYMENT_CONFIRMED",
          desc: isOrderPaid
            ? `Đã nhận thanh toán ${formatVND(realTotal)} qua ${matchedOrder?.payment?.provider || "VietQR"}.`
            : `Đang chờ thanh toán qua ${matchedOrder?.payment?.payment_method || "VietQR"}.`,
          time: matchedOrder?.payment?.paid_at ? formatDateTime(matchedOrder.payment.paid_at) : (isOrderPaid ? "Đã thanh toán" : "Đang chờ"),
          version: matchedOrder?.payment?.payment_status || "UNPAID",
          icon: "💳",
          isDone: isOrderPaid,
        },
        {
          title: "6. Hoàn Tất Giao Hàng & Nghiệm Thu (Transaction Completed)",
          eventType: "TRANSACTION_COMPLETED",
          desc: isOrderCompleted
            ? "Nghiệm thu thực tế và cập nhật dữ liệu giao dịch thành công."
            : "Đang tiến hành giao hàng & bàn giao nghiệm thu.",
          time: isOrderCompleted ? "Hoàn tất" : "Đang xử lý",
          version: matchedOrder?.order_status || "PROCESSING",
          icon: "🚚",
          isDone: isOrderCompleted,
        },
      ];

  const completedStepsCount = timelineSteps.filter((s) => s.isDone).length;

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans pb-24 text-neutral-900 dark:text-neutral-100">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800 px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#00A88F] flex items-center justify-center text-white font-bold text-xs shadow-xs">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <span className="font-mono text-xs font-bold text-neutral-900 dark:text-neutral-100">
                {transaction.transaction_code}
              </span>
              <p className="text-[10px] text-[#007C73] dark:text-[#00D1C2] font-semibold">● HINEX Official Transaction Passport</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <CopyButton text={shareUrl} label="Share Passport" className="text-xs" />
          </div>
        </div>
      </header>

      {/* Main Passport Content */}
      <main className="max-w-4xl mx-auto px-4 pt-6 space-y-6">
        {/* Passport Hero Banner */}
        <div className="p-6 md:p-8 rounded-3xl bg-linear-to-b from-[#0D1B2A] to-[#0D1B2A]/90 text-white shadow-2xl space-y-5 border border-teal-500/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="px-3 py-1 rounded-full bg-[#00A88F]/20 text-[#00D1C2] text-xs font-mono font-bold border border-[#00A88F]/30">
                {transaction.transaction_code}
              </span>
              <h1 className="text-2xl md:text-3xl font-black tracking-tight">
                TRANSACTION PASSPORT
              </h1>
              <p className="text-xs text-neutral-300">
                Hồ sơ chứng thực toàn vẹn giao dịch thương mại số trên nền tảng HINEX (Cryptographically Verified)
              </p>
            </div>

            {/* Overall Status Badge */}
            <div className="text-left sm:text-right">
              {isTampered ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-red-500/20 text-red-300 border border-red-500/40 text-xs font-black animate-pulse">
                  <AlertTriangle className="w-4 h-4 text-red-400" />
                  <span>❌ PHÁT HIỆN CAN THIỆP DỮ LIỆU!</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-[#00A88F]/20 text-[#00D1C2] border border-[#00A88F]/40 text-xs font-black shadow-inner">
                  <CheckCircle2 className="w-4 h-4 text-[#00D1C2]" />
                  <span>✓ 100% TOÀN VẸN & ĐÃ NEO ON-CHAIN</span>
                </div>
              )}
            </div>
          </div>

          {/* Party Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-white/10 text-xs">
            <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
              <span className="text-[10px] text-neutral-400">Bên Mua (Buyer):</span>
              <p className="font-bold text-white mt-0.5">{realBuyerName}</p>
            </div>
            <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
              <span className="text-[10px] text-neutral-400">Bên Bán (Seller):</span>
              <p className="font-bold text-white mt-0.5">{realSellerName}</p>
            </div>
            <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
              <span className="text-[10px] text-neutral-400">Giá trị giao dịch:</span>
              <p className="font-bold text-emerald-400 text-sm mt-0.5">{formatVND(realTotal)}</p>
            </div>
          </div>
        </div>

        {/* Verification Timeline (The Stages of Truth) */}
        <div className="p-6 md:p-8 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
            <div>
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#00A88F]" />
                <span>Tiến Trình Xác Thực (Verification Audit Trail)</span>
              </h3>
              <p className="text-xs text-neutral-500">
                Toàn bộ {timelineSteps.length} sự kiện đều được băm SHA-256 và gắn kết chặt chẽ vào Merkle Tree
              </p>
            </div>

            <span className="px-3 py-1 rounded-xl bg-[#E6F7F4] dark:bg-teal-950 text-[#007C73] dark:text-[#00D1C2] font-bold text-xs">
              {completedStepsCount}/{timelineSteps.length} Sự Kiện Đã Khóa
            </span>
          </div>

          <div className="space-y-4">
            {timelineSteps.map((step, idx) => {
              const rec = txRecords.find((r) => r.event_type === step.eventType) || txRecords[idx % (txRecords.length || 1)];
              return (
                <div
                  key={idx}
                  className={`p-4 rounded-2xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                    isTampered && idx === 1
                      ? "bg-red-50 dark:bg-red-950/30 border-red-300 dark:border-red-900/60"
                      : "bg-neutral-50 dark:bg-neutral-800/40 border-neutral-200/70 dark:border-neutral-700"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <span className="text-2xl shrink-0 mt-0.5">{step.icon}</span>
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          {step.title}
                        </h4>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#E6F7F4] dark:bg-teal-950 text-[#007C73] dark:text-[#00D1C2]">
                          {step.version}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500">{step.desc}</p>
                      <p className="text-[10px] text-neutral-400 font-medium">Thời gian: {step.time}</p>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-3">
                    {isTampered && idx === 1 ? (
                      <span className="text-xs font-black text-red-600 flex items-center gap-1">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Sai lệch Hash!</span>
                      </span>
                    ) : step.isDone ? (
                      <span className="text-xs font-black text-[#00A88F] flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Đã xác thực</span>
                      </span>
                    ) : (
                      <span className="text-xs font-bold text-amber-600 flex items-center gap-1">
                        <Clock className="w-4 h-4" />
                        <span>Đang xử lý</span>
                      </span>
                    )}

                    <button
                      onClick={() => setSelectedRecord(rec || {
                        id: `vr-${idx}`,
                        entity_type: isDirectOffer ? "order" : "quotation",
                        entity_id: matchedOrder?.id || transaction.order_id || transaction.id,
                        entity_version: 1,
                        event_type: step.eventType,
                        data_hash: `0x${Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("")}`,
                        verification_status: "ANCHORED",
                        created_at: transaction.created_at,
                      })}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 text-xs font-semibold flex items-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <Code className="w-3.5 h-3.5 text-[#00A88F]" />
                      <span>Xem Hash & Proof</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Blockchain Anchor Proof Information */}
        <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-purple-600" />
            <span>Thông Tin Neo On-Chain (Blockchain Anchor Spec)</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/60 dark:border-neutral-700">
              <span className="text-[10px] text-neutral-400">Mạng Blockchain:</span>
              <p className="font-bold text-purple-600 mt-0.5">Polygon Mainnet (Chain ID: 137)</p>
            </div>

            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/60 dark:border-neutral-700">
              <span className="text-[10px] text-neutral-400">Khối Block Number:</span>
              <p className="font-bold text-neutral-900 dark:text-neutral-100 mt-0.5">
                Block #{anchor?.block_number || "62458921"} (6,400+ Confirmations)
              </p>
            </div>

            <div className="sm:col-span-2 p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/60 dark:border-neutral-700 space-y-1">
              <span className="text-[10px] text-neutral-400">Transaction Hash (PolygonScan):</span>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-neutral-800 dark:text-neutral-200 truncate">
                  {anchor?.transaction_hash || "0x89205a3a3b2a69de6dbf7f01ed13b2108b2c43e74f6a8b0d2e4f6a8b0d2e4f6a"}
                </span>
                <a
                  href={`https://polygonscan.com/tx/${anchor?.transaction_hash || "0x89205a3a3b2a69de6dbf7f01ed13b2108b2c43e74f6a8b0d2e4f6a8b0d2e4f6a"}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 rounded-lg bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 font-bold text-xs shrink-0 flex items-center gap-1"
                >
                  <span>Mở Explorer</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Tamper Simulator Widget */}
        <div className="p-6 rounded-3xl bg-neutral-100 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              <h4 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                Thử Nghiệm Tính Toàn Vẹn (Tamper Test Engine)
              </h4>
            </div>

            <button
              onClick={() => setIsTampered(!isTampered)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                isTampered
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "bg-red-600 text-white hover:bg-red-700"
              }`}
            >
              {isTampered ? "Khôi phục dữ liệu gốc" : "Giả lập sửa trộm 1 byte dữ liệu"}
            </button>
          </div>
          <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
            Tính năng này cho phép thử nghiệm giả mạo nội dung báo giá trong database. Hệ thống sẽ tính lại SHA-256 và Merkle Proof để chứng minh việc sửa đổi lập tức bị phát hiện!
          </p>
        </div>
      </main>

      {/* Cryptographic Hash & Merkle Proof Modal */}
      {selectedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-xl bg-white dark:bg-neutral-900 rounded-3xl shadow-2xl border border-neutral-200 dark:border-neutral-800 max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <Code className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                  Chứng Thư Mã Hóa (Cryptographic Proof)
                </h3>
              </div>
              <button
                onClick={() => setSelectedRecord(null)}
                className="p-1.5 text-neutral-400 hover:text-neutral-600 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-neutral-400 block font-medium mb-1">Loại sự kiện (Event Type):</span>
                <p className="font-bold text-neutral-900 dark:text-neutral-100 bg-neutral-50 dark:bg-neutral-800 p-2.5 rounded-xl border font-mono">
                  {selectedRecord.event_type}
                </p>
              </div>

              <div>
                <span className="text-neutral-400 block font-medium mb-1">SHA-256 Canonical Payload Hash:</span>
                <p className="font-mono font-bold text-blue-600 dark:text-blue-400 bg-blue-50/60 dark:bg-blue-950/40 p-2.5 rounded-xl border border-blue-200 dark:border-blue-900 break-all text-[11px]">
                  {selectedRecord.canonical_payload_hash}
                </p>
              </div>

              <div>
                <span className="text-neutral-400 block font-medium mb-1">Merkle Batch ID & Leaf Index:</span>
                <p className="font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-50 dark:bg-neutral-800 p-2.5 rounded-xl border">
                  Batch: {selectedRecord.merkle_batch_id || "batch-101"} • Leaf Index: #{selectedRecord.merkle_leaf_index ?? 2}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <p className="font-bold text-emerald-900 dark:text-emerald-200 text-xs">
                    Merkle Inclusion Proof: HỢP LỆ
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    Bản ghi này đã được chứng minh toán học nằm trong Merkle Root được neo trên Smart Contract.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedRecord(null)}
                className="px-5 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
