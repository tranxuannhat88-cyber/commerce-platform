"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  QrCode,
  Copy,
  Check,
  Zap,
  ShoppingBag,
  ArrowLeft,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Bookmark,
  Lock,
  User,
  Phone,
  Mail,
  ArrowRight,
  X,
  AlertCircle,
  KeyRound,
  RotateCcw,
  Smartphone,
  Star,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND, formatDateTime, isValidVietnamesePhone, getPhoneValidationError, cleanPhoneNumber } from "@/lib/utils";
import { GuestClaimCard } from "@/components/auth/guest-claim-card";
import { Order, OrderItem, Store, ActorPaymentAccount, TransactionReview } from "@/types";
import { ReviewModal } from "@/components/reviews/review-modal";
import confetti from "canvas-confetti";
import { shouldApplyServerSnapshot } from "@/lib/client/server-revision";

export default function OrderStatusPage() {
  const params = useParams();
  const router = useRouter();
  const storeSlug = (params?.store_slug as string) || "auto";
  const orderNumber = params?.order_number as string;

  const { orders, store, confirmPayment, reviews, reviewInvitations, currentContext, currentUser } = useCommerceStore();
  const [copiedBank, setCopiedBank] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);

  // Progressive Identity: Guest Claim Order Modal State
  const [showSaveOrderModal, setShowSaveOrderModal] = useState(false);
  const [modalStep, setModalStep] = useState<"FORM" | "OTP" | "SUCCESS">("FORM");
  const [isOrderSaved, setIsOrderSaved] = useState(false);
  const [regName, setRegName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // OTP State
  const [generatedOTP, setGeneratedOTP] = useState("686868");
  const [enteredOTP, setEnteredOTP] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpCountdown, setOtpCountdown] = useState(60);
  const [canResendOtp, setCanResendOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [serverOrder, setServerOrder] = useState<Order | null>(null);
  const [serverStore, setServerStore] = useState<Store | null>(null);
  const [serverPaymentAccounts, setServerPaymentAccounts] = useState<ActorPaymentAccount[]>([]);
  const [serverReviews, setServerReviews] = useState<TransactionReview[]>([]);
  const [paymentSimError, setPaymentSimError] = useState<string | null>(null);

  const localOrder = orders.find((o) => o.order_number === orderNumber || o.id === orderNumber);
  const order = serverOrder || localOrder;
  const mergedReviews =
    serverReviews.length > 0
      ? [...serverReviews, ...reviews.filter((r) => !serverReviews.some((sr) => sr.id === r.id))]
      : reviews;

  useEffect(() => {
    if (!orderNumber) return;
    let disposed = false;
    const token =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("token")?.trim() || ""
        : "";
    const customerPhone = localOrder?.customer_phone?.trim() || "";
    if (!token && !customerPhone) return;

    const refresh = async () => {
      try {
        if (token) {
          const res = await fetch(
            `/api/orders/${encodeURIComponent(orderNumber)}/public?token=${encodeURIComponent(token)}`,
            { cache: "no-store" }
          );
          if (!res.ok) return;
          const data = await res.json();
          if (!disposed && data?.success && data.order) {
            setServerOrder((prev) => ({ ...(prev || localOrder || {}), ...data.order } as Order));
          }
          return;
        }
        const res = await fetch("/api/orders/lookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_number: orderNumber, phone: customerPhone }),
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!disposed && data?.success && data.order && localOrder) {
          setServerOrder({
            ...localOrder,
            order_status: data.order.order_status ?? localOrder.order_status,
            payment_status: data.order.payment_status ?? localOrder.payment_status,
            updated_at: data.order.updated_at ?? localOrder.updated_at,
          });
        }
      } catch {
        // Ignore transient poll failures
      }
    };

    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [orderNumber, localOrder?.customer_phone]);

  useEffect(() => {
    if (storeSlug) {
      fetch(`/api/storefront/store?slug=${encodeURIComponent(storeSlug)}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.store) setServerStore(data.store);
          if (data?.paymentAccounts) setServerPaymentAccounts(data.paymentAccounts);
        })
        .catch(() => {});
    }
  }, [storeSlug]);

  useEffect(() => {
    if (!order?.order_number) return;
    let cancelled = false;
    const buyerActorId = order.buyer_guest_identity_id || `buyer:${order.id}`;
    const txId = `tx-${order.order_number}`;
    fetch(
      `/api/reviews?transaction_id=${encodeURIComponent(txId)}&current_actor_id=${encodeURIComponent(buyerActorId)}`,
      { cache: "no-store" }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.reviews)) {
          setServerReviews(data.reviews);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [order?.id, order?.order_number, order?.buyer_guest_identity_id, reviews.length]);

  useEffect(() => {
    if (order) {
      setRegName(order.customer_name || "");
      const cleaned = cleanPhoneNumber(order.customer_phone || "");
      setRegPhone(cleaned);
      setRegEmail(order.customer_email || "");
      if (cleaned) {
        setPhoneError(getPhoneValidationError(cleaned));
      }
    }
  }, [order]);

  // Countdown for OTP
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (modalStep === "OTP" && otpCountdown > 0) {
      timer = setInterval(() => {
        setOtpCountdown((prev) => prev - 1);
      }, 1000);
    } else if (otpCountdown === 0) {
      setCanResendOtp(true);
    }
    return () => clearInterval(timer);
  }, [modalStep, otpCountdown]);

  const paymentMethod = order?.payment_snapshot?.method_type || order?.payment?.payment_method || "VIETQR";
  const isDeposit = paymentMethod === "DEPOSIT";
  const isPayLater = paymentMethod === "PAY_LATER";
  const isPayAtStore = paymentMethod === "PAY_AT_STORE";
  const isPaid = order?.payment?.payment_status === "PAID";
  const isCOD = paymentMethod === "COD";
  const isQuoting = order?.shipping_status === "QUOTING";
  const isQuoted = order?.shipping_status === "QUOTED";

  const depositPayable = order?.payment_snapshot?.deposit_amount || (order ? order.total_amount * 0.3 : 0);
  const remainingBalance = order?.payment_snapshot?.remaining_amount || (order ? order.total_amount - depositPayable : 0);

  // Extract accurate bank account from snapshot, payment QR url, or server store
  const qrUrl = order?.payment?.qr_code_url || "";
  let qrBankBin = "";
  let qrAccountNo = "";
  let qrAccountName = "";

  if (qrUrl.includes("vietqr.io/image/")) {
    const match = qrUrl.match(/vietqr\.io\/image\/(\d+)-([a-zA-Z0-9]+)-/);
    if (match) {
      qrBankBin = match[1];
      qrAccountNo = match[2];
    }
    const nameMatch = qrUrl.match(/accountName=([^&]+)/);
    if (nameMatch) {
      qrAccountName = decodeURIComponent(nameMatch[1]);
    }
  }

  const defaultServerAcc = serverPaymentAccounts.find((a) => a.is_default) || serverPaymentAccounts[0];
  const targetStore = serverStore || store;

  const bankAccount =
    order?.payment_snapshot?.bank_account_snapshot?.account_number ||
    qrAccountNo ||
    defaultServerAcc?.account_number ||
    targetStore.payment_settings?.bank_account_no ||
    "";

  const bankName =
    order?.payment_snapshot?.bank_account_snapshot?.bank_short_name ||
    order?.payment_snapshot?.bank_account_snapshot?.bank_name ||
    (qrBankBin === "970436" ? "Vietcombank" : qrBankBin === "970422" ? "MBBank" : "") ||
    defaultServerAcc?.bank_short_name ||
    defaultServerAcc?.bank_name ||
    targetStore.payment_settings?.bank_name ||
    "Ngân hàng";

  const accountHolder =
    order?.payment_snapshot?.bank_account_snapshot?.account_name ||
    qrAccountName ||
    defaultServerAcc?.account_name ||
    targetStore.payment_settings?.bank_account_name ||
    targetStore.store_name ||
    "";

  // Trigger confetti when paid
  useEffect(() => {
    if (isPaid) {
      confetti({
        particleCount: 120,
        spread: 80,
        origin: { y: 0.6 },
      });
    }
  }, [isPaid]);

  if (!order) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-base font-bold">Không tìm thấy đơn hàng</p>
          <Link href={`/${storeSlug}`} className="mt-3 inline-block text-blue-600 font-semibold text-xs">
            ← Quay lại Cửa hàng
          </Link>
        </div>
      </div>
    );
  }

  const handleCopy = (text: string, setter: (val: boolean) => void) => {
    navigator.clipboard.writeText(text);
    setter(true);
    setTimeout(() => setter(false), 2000);
  };

  const handleSimulateWebhook = async () => {
    setIsSimulating(true);
    setPaymentSimError(null);
    try {
      const res = await confirmPayment(order.id, undefined, true, "guest", order);
      if (res.success && res.order) {
        setServerOrder(res.order);
      } else if (!res.success) {
        setPaymentSimError(res.error || "Không thể xác nhận thanh toán lúc này.");
      }
    } finally {
      setIsSimulating(false);
    }
  };

  // Realtime phone input handler with strict validation
  const handlePhoneChange = (val: string) => {
    // Only allow digits and leading +
    const cleaned = val.replace(/[^\d+]/g, "");
    setRegPhone(cleaned);
    setPhoneError(getPhoneValidationError(cleaned));
  };

  // Resend OTP
  const handleResendOTP = () => {
    const newOtp = Math.floor(100000 + Math.random() * 900000).toString();
    setGeneratedOTP(newOtp);
    setEnteredOTP("");
    setOtpError(null);
    setOtpCountdown(60);
    setCanResendOtp(false);
  };

  // Step 1: Request OTP
  const handleRequestOTP = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = cleanPhoneNumber(regPhone);
    const err = getPhoneValidationError(cleaned);
    if (err) {
      setPhoneError(err);
      return;
    }
    setPhoneError(null);
    setIsSendingOtp(true);

    const mockCode = "123456";
    setGeneratedOTP(mockCode);

    setTimeout(() => {
      setIsSendingOtp(false);
      setModalStep("OTP");
      setOtpCountdown(60);
      setCanResendOtp(false);
    }, 600);
  };

  // Step 2: Verify OTP
  const handleVerifyOTP = (e: React.FormEvent) => {
    e.preventDefault();
    if (enteredOTP.trim() !== generatedOTP) {
      setOtpError("Mã xác thực không đúng. Vui lòng thử lại.");
      return;
    }
    setOtpError(null);
    setIsVerifyingOtp(true);

    setTimeout(() => {
      setIsVerifyingOtp(false);
      setIsOrderSaved(true);
      setModalStep("SUCCESS");
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });
    }, 800);
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans pb-24 text-neutral-900 dark:text-neutral-100">
      {/* Header */}
      <header className="bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link
            href={`/${storeSlug}`}
            className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{targetStore.store_name}</span>
          </Link>
          <span className="font-mono text-xs font-bold text-neutral-500">
            {order.order_number}
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-6 space-y-6">
        {/* Status Hero Card */}
        {order.order_status === "CANCELLED" ? (
          isPaid ? (
            <div className="p-6 md:p-8 rounded-3xl bg-amber-700 text-white text-center space-y-3 shadow-xl">
              <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto text-white backdrop-blur-md">
                <AlertCircle className="w-10 h-10" />
              </div>
              <h2 className="text-2xl font-black tracking-tight">ĐƠN HÀNG ĐÃ HỦY (ĐÃ GHI NHẬN THANH TOÁN)</h2>
              <p className="text-xs text-amber-100 max-w-md mx-auto leading-relaxed">
                Đơn hàng này đã bị hủy trước khi giao nhưng hệ thống vẫn giữ nguyên lịch sử đã thanh toán{" "}
                <strong>{formatVND(order.total_amount)}</strong> để người bán đối soát. Không giao hàng và không phát sinh hoàn tiền tự động.
              </p>
            </div>
          ) : (
            <div className="p-6 md:p-8 rounded-3xl bg-rose-700 text-white text-center space-y-3 shadow-xl">
              <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto text-white backdrop-blur-md">
                <X className="w-10 h-10" />
              </div>
              <h2 className="text-2xl font-black tracking-tight">ĐƠN HÀNG ĐÃ HỦY</h2>
              <p className="text-xs text-rose-100 max-w-md mx-auto leading-relaxed">
                Đơn hàng này đã bị hủy và không còn hiệu lực giao hàng hay thu tiền. Bạn không cần thanh toán cho đơn hàng này.
              </p>
            </div>
          )
        ) : isPaid ? (
          <div className="p-6 md:p-8 rounded-3xl bg-emerald-600 text-white text-center space-y-3 shadow-xl animate-in zoom-in-95">
            <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto text-white backdrop-blur-md">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <h2 className="text-2xl font-black tracking-tight">✓ THANH TOÁN THÀNH CÔNG!</h2>
            <p className="text-xs text-emerald-100 max-w-md mx-auto">
              Hệ thống đã nhận được tiền và tự động gửi thông báo chuẩn bị hàng tới người bán.
            </p>
          </div>
        ) : isQuoting ? (
          <div className="p-6 md:p-8 rounded-3xl bg-amber-600 text-white text-center space-y-3 shadow-xl">
            <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto text-white backdrop-blur-md">
              <Clock className="w-10 h-10" />
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <span>Đang Chờ Báo Phí Vận Chuyển</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">YÊU CẦU ĐẶT HÀNG ĐÃ ĐƯỢC GỬI!</h2>
            <p className="text-xs text-amber-100 max-w-md mx-auto leading-relaxed">
              Đơn hàng của bạn đang được Người bán kiểm tra trọng lượng / vị trí để báo cước vận chuyển chính xác. <strong>Bạn chưa cần thanh toán ngay lúc này.</strong>
            </p>
          </div>
        ) : isQuoted && !isPaid && !isCOD ? (
          <div className="p-6 md:p-8 rounded-3xl bg-indigo-600 text-white text-center space-y-3 shadow-xl animate-in zoom-in-95">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <span>✓ Phí Vận Chuyển Đã Được Cập Nhật</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">
              {formatVND(order.total_amount)}
            </h2>
            <p className="text-xs text-indigo-100 max-w-md mx-auto">
              Người bán đã xác nhận cước vận chuyển {formatVND(order.shipping_fee)}. Quý khách vui lòng quét mã VietQR bên dưới để thanh toán.
            </p>
          </div>
        ) : isDeposit ? (
          <div className="p-6 md:p-8 rounded-3xl bg-linear-to-b from-blue-700 to-indigo-800 text-white text-center space-y-3 shadow-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <span>Đặt Cọc Xác Nhận Đơn Hàng</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">
              CẦN CỌC: {formatVND(depositPayable)}
            </h2>
            <p className="text-xs text-blue-100 max-w-md mx-auto">
              Vui lòng chuyển khoản tiền cọc để người bán bắt đầu giao hàng. Khoản còn lại <strong>{formatVND(remainingBalance)}</strong> sẽ thanh toán khi nhận kiện hàng.
            </p>
          </div>
        ) : isPayLater ? (
          <div className="p-6 md:p-8 rounded-3xl bg-linear-to-b from-amber-600 to-orange-700 text-white text-center space-y-3 shadow-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <span>Mua Trước Trả Sau ({order.payment_snapshot?.terms?.replace('_', ' ') || 'NET 30'})</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">ĐÃ XÁC NHẬN CÔNG NỢ</h2>
            <p className="text-xs text-amber-100 max-w-md mx-auto">
              Đơn hàng trị giá {formatVND(order.total_amount)} đã được ghi nhận. Hạn thanh toán công nợ: <strong>{order.payment_snapshot?.payment_due_date ? new Date(order.payment_snapshot.payment_due_date).toLocaleDateString("vi-VN") : "NET 30"}</strong>.
            </p>
          </div>
        ) : isPayAtStore ? (
          <div className="p-6 md:p-8 rounded-3xl bg-linear-to-b from-teal-600 to-emerald-700 text-white text-center space-y-3 shadow-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <span>Thanh Toán Tại Cửa Hàng</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">{formatVND(order.total_amount)}</h2>
            <p className="text-xs text-teal-100 max-w-md mx-auto">
              Quý khách vui lòng đến địa chỉ {order.fulfillment_snapshot?.pickup_location || targetStore.address || "Showroom"} để nhận hàng và thanh toán trực tiếp.
            </p>
          </div>
        ) : isCOD ? (
          <div className="p-6 md:p-8 rounded-3xl bg-amber-600 text-white text-center space-y-3 shadow-xl">
            <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto text-white backdrop-blur-md">
              <Clock className="w-10 h-10" />
            </div>
            <h2 className="text-2xl font-black tracking-tight">ĐẶT HÀNG THÀNH CÔNG (COD)</h2>
            <p className="text-xs text-amber-100 max-w-md mx-auto">
              Đơn hàng của bạn đã được ghi nhận. Bạn sẽ thanh toán {formatVND(order.total_amount)} khi nhận hàng.
            </p>
          </div>
        ) : (
          <div className="p-6 md:p-8 rounded-3xl bg-linear-to-b from-[#0D1B2A] to-[#007C73] text-white text-center space-y-3 shadow-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur-md">
              <Clock className="w-3.5 h-3.5 animate-pulse text-[#00D1C2]" />
              <span>Đang Chờ Chuyển Khoản / Quét QR</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight">
              {formatVND(order.total_amount)}
            </h2>
            <p className="text-xs text-neutral-200 max-w-md mx-auto">
              Vui lòng mở ứng dụng Ngân hàng (App Bank) để quét mã QR bên dưới. Hệ thống sẽ tự động xác nhận ngay khi bạn chuyển tiền!
            </p>
          </div>
        )}

        {/* Verified Review CTA (When order is PAID or COMPLETED and not CANCELLED) */}
        {(isPaid || order.order_status === "COMPLETED") && order.order_status !== "CANCELLED" && (() => {
          const currentActorId = order.buyer_guest_identity_id || `buyer:${order.id}`;
          const hasReviewed = mergedReviews.some(
            (r) =>
              (r.order_id === order.id || r.order_number === order.order_number) &&
              (r.reviewer_actor_id === currentActorId ||
                r.reviewer_role === "BUYER" ||
                Boolean(order.buyer_guest_identity_id && r.reviewer_guest_identity_id === order.buyer_guest_identity_id))
          );
          const orderInvitation = reviewInvitations.find(
            (inv) => inv.order_number === order.order_number || inv.order_id === order.id
          );
          const reviewUrl = orderInvitation ? `/review/${orderInvitation.secure_token_hash}` : undefined;

          return (
            <div className="p-5 sm:p-6 rounded-3xl bg-linear-to-r from-amber-50 to-orange-50 dark:from-amber-950/30 dark:to-orange-950/20 border border-amber-200/80 dark:border-amber-900/60 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-bold shrink-0 shadow-md">
                  <Star className="w-5 h-5 fill-white text-white" />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
                      {hasReviewed ? "Bạn đã gửi đánh giá cho đơn hàng này" : "Đánh Giá Trải Nghiệm Giao Dịch"}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                      ✓ Giao dịch đã xác minh
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {hasReviewed
                      ? "Đánh giá của bạn đang ở chế độ bảo vệ hai chiều Double-Blind và sẽ tự động công bố khi đối tác hoàn tất hoặc sau 14 ngày."
                      : "Giao dịch đã hoàn tất! Hãy đánh giá Người bán về độ chính xác mô tả, giao hàng và chất lượng để xây dựng uy tín thương mại."}
                  </p>
                  {reviewUrl && !hasReviewed && (
                    <div className="pt-1 flex items-center gap-2 text-[11px] text-amber-800 dark:text-amber-300">
                      <span>🔗 Link đánh giá riêng:</span>
                      <Link href={reviewUrl} className="underline font-bold hover:text-amber-900">
                        {reviewUrl}
                      </Link>
                    </div>
                  )}
                </div>
              </div>

              {!hasReviewed ? (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowReviewModal(true)}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-lg shadow-amber-500/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Star className="w-4 h-4 fill-white text-white" />
                    <span>Đánh Giá Ngay</span>
                  </button>
                </div>
              ) : (
                <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Đã ghi nhận</span>
                </div>
              )}
            </div>
          );
        })()}

        {/* Dynamic QR Payment Box (if not cancelled, not paid, & needs QR transfer & not quoting & not pay later & not pay at store) */}
        {order.order_status !== "CANCELLED" && !isPaid && !isCOD && !isQuoting && !isPayLater && !isPayAtStore && (() => {
          const payableQrAmount = isDeposit ? depositPayable : order.total_amount;
          const qrBank = qrBankBin || defaultServerAcc?.bank_bin || targetStore.payment_settings?.bank_bin || "970422";
          const effectiveQrUrl =
            order.payment?.qr_code_url ||
            (bankAccount && payableQrAmount > 0
              ? `https://img.vietqr.io/image/${qrBank}-${bankAccount}-compact2.png?amount=${payableQrAmount}&addInfo=${encodeURIComponent(order.order_number.replace(/[^a-zA-Z0-9]/g, ""))}&accountName=${encodeURIComponent(accountHolder)}`
              : "");
          return (
          <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row items-center justify-center gap-8">
              {/* Dynamic QR Code Image */}
              <div className="p-3 bg-white rounded-2xl shadow-md border border-neutral-200 text-center shrink-0">
                {effectiveQrUrl ? (
                  <img
                    src={effectiveQrUrl}
                    alt="VietQR Payment"
                    className="w-56 h-56 object-contain rounded-xl"
                  />
                ) : (
                  <div className="w-56 h-56 rounded-xl bg-neutral-100 flex items-center justify-center p-4 text-xs font-semibold text-neutral-500">
                    Chưa có mã QR ngân hàng
                  </div>
                )}
                <p className="text-[10px] text-neutral-400 font-mono mt-2">
                  Chuẩn VietQR NAPAS 24/7
                </p>
              </div>

              {/* Bank Details */}
              <div className="flex-1 space-y-3 w-full text-xs">
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-neutral-400">Ngân hàng thụ hưởng:</span>
                    <p className="font-bold text-neutral-900 dark:text-neutral-100">{bankName}</p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-neutral-400">Số tài khoản:</span>
                    <p className="font-mono font-bold text-neutral-900 dark:text-neutral-100 text-sm">
                      {bankAccount}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(bankAccount, setCopiedBank)}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-500 hover:text-blue-600 rounded-xl hover:bg-neutral-200 dark:hover:bg-neutral-700 active:scale-95 transition-all cursor-pointer"
                    title="Sao chép số tài khoản"
                  >
                    {copiedBank ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-neutral-400">Chủ tài khoản:</span>
                    <p className="font-mono font-bold text-neutral-900 dark:text-neutral-100 uppercase">
                      {accountHolder}
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-neutral-400">Nội dung chuyển khoản (Bắt buộc):</span>
                    <p className="font-mono font-black text-blue-600 text-sm">
                      {order.order_number.replace(/[^a-zA-Z0-9]/g, "")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(order.order_number.replace(/[^a-zA-Z0-9]/g, ""), setCopiedRef)}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-500 hover:text-blue-600 rounded-xl hover:bg-neutral-200 dark:hover:bg-neutral-700 active:scale-95 transition-all cursor-pointer"
                    title="Sao chép nội dung chuyển khoản"
                  >
                    {copiedRef ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Transfer confirmation guidance */}
            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="text-left">
                <p className="text-xs font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />
                  <span>Sau khi chuyển khoản thành công:</span>
                </p>
                <p className="text-[11px] text-blue-700 dark:text-blue-300">
                  Mở mục Đơn hàng của tôi để bấm báo đã chuyển khoản và theo dõi trạng thái đối soát từ cửa hàng.
                </p>
              </div>

              <Link
                href={`/my-orders/${encodeURIComponent(order.order_number)}`}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 whitespace-nowrap"
              >
                <span>Báo đã chuyển khoản</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
          );
        })()}

        {/* Order Items & Customer Summary */}
        <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-100 dark:border-neutral-800">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              Chi tiết đơn hàng
            </h3>
            {(() => {
              const statusLabels: Record<string, { text: string; className: string }> = {
                NEW: { text: "Chờ người bán xác nhận", className: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" },
                CONFIRMED: { text: "Người bán đã xác nhận", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
                PREPARING: { text: "Đang chuẩn bị", className: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300" },
                DELIVERING: { text: "Đang giao hàng", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
                COMPLETED: { text: "Hoàn tất", className: "bg-emerald-600 text-white" },
                CANCELLED: { text: "Đã hủy", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
              };
              const sellerDeliveredAt =
                (order.metadata as Record<string, any> | undefined)?.delivery_confirmation?.seller_delivered_at ||
                (order as unknown as { delivery_confirmation?: { seller_delivered_at?: string } }).delivery_confirmation?.seller_delivered_at;
              const isPrepaidTransfer = !isCOD && !isPayLater && !isPayAtStore;
              const isClaimedTransfer =
                !isPaid &&
                (order.payment_claim?.status === "CLAIMED" ||
                  (order.metadata as Record<string, any> | undefined)?.payment_claim?.status === "CLAIMED");
              const badge =
                order.order_status === "DELIVERING" && sellerDeliveredAt
                  ? {
                      text: "Đã giao • Chờ khách xác nhận",
                      className: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 dark:border-teal-800",
                    }
                  : order.order_status === "NEW" && isPrepaidTransfer && !isPaid
                  ? {
                      text: isClaimedTransfer ? "Chờ shop xác nhận thanh toán" : "Chờ thanh toán",
                      className: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
                    }
                  : statusLabels[order.order_status] || { text: order.order_status, className: "bg-neutral-100 text-neutral-800" };
              return (
                <span data-testid="buyer-order-status" className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${badge.className}`}>
                  {badge.text}
                </span>
              );
            })()}
          </div>

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {order.items?.map((item: OrderItem) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <p className="font-bold text-neutral-900 dark:text-neutral-100">{item.item_name}</p>
                  {item.variant_name && <p className="text-neutral-500">Phân loại: {item.variant_name}</p>}
                  <p className="text-neutral-400">{formatVND(item.unit_price)} × {item.quantity}</p>
                </div>
                <div className="font-bold text-neutral-900 dark:text-neutral-100">
                  {formatVND(item.total_price)}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-xs">
            <div className="flex justify-between text-neutral-500">
              <span>Tạm tính (Tiền hàng):</span>
              <span className="font-medium text-neutral-800 dark:text-neutral-200">{formatVND(order.subtotal)}</span>
            </div>

            {order.discount_amount > 0 && (
              <div className="flex justify-between text-emerald-600 font-medium">
                <span>Giảm giá:</span>
                <span>-{formatVND(order.discount_amount)}</span>
              </div>
            )}

            <div className="flex justify-between text-neutral-500">
              <span className="flex items-center gap-1">
                <span>Phí vận chuyển:</span>
                {order.shipping_snapshot?.method_name && (
                  <span className="text-[10px] text-neutral-400">({order.shipping_snapshot.method_name})</span>
                )}
              </span>
              <span className="font-bold">
                {isQuoting ? (
                  <span className="text-amber-600">Chờ người bán báo phí</span>
                ) : order.shipping_fee === 0 ? (
                  <span className="text-emerald-600">0đ (Miễn phí)</span>
                ) : (
                  <span className="text-neutral-800 dark:text-neutral-200">{formatVND(order.shipping_fee)}</span>
                )}
              </span>
            </div>

            {order.shipping_snapshot?.quote_notes && (
              <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 text-[11px] text-neutral-500">
                💬 Ghi chú vận chuyển: {order.shipping_snapshot.quote_notes}
              </div>
            )}

            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-700 flex justify-between font-black text-sm text-neutral-900 dark:text-neutral-100">
              <span>Tổng thanh toán:</span>
              <span className="text-[#007C73] dark:text-[#00D1C2]">
                {isQuoting ? `${formatVND(order.subtotal)} + Cước xe tải` : formatVND(order.total_amount)}
              </span>
            </div>
          </div>
        </div>

        {/* Transaction Passport Verification Card */}
        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E6F7F4] dark:bg-teal-950 text-[#007C73] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                Hộ Chiếu Giao Dịch Số (Transaction Passport)
              </p>
              <p className="text-[11px] text-neutral-500">
                Mã xác thực mã hóa ghi nhận trên mạng lưới HINEX. Tra cứu tính toàn vẹn bất cứ lúc nào.
              </p>
            </div>
          </div>
          <Link
            href={`/transaction/${order.id}/verify`}
            target="_blank"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-xs font-bold shadow-xs transition-colors shrink-0"
          >
            <span>Xem Hộ Chiếu</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Legacy GuestClaimCard disabled per DEC-MUA-04A (no auto-claim by phone) */}
      </main>

      {/* ========================================================================= */}
      {/* 2-STEP MODAL: ĐĂNG KÝ TÀI KHOẢN & XÁC THỰC OTP SỐ ĐIỆN THOẠI             */}
      {/* ========================================================================= */}
      {showSaveOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-lg bg-white dark:bg-neutral-900 rounded-3xl shadow-2xl border border-neutral-200 dark:border-neutral-800 p-6 md:p-8 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 dark:bg-blue-950 text-blue-600 flex items-center justify-center font-bold">
                  {modalStep === "OTP" ? <KeyRound className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
                    {modalStep === "OTP" ? "Xác Thực Số Điện Thoại OTP" : "Tạo Tài Khoản Lưu Đơn Hàng"}
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Mã đơn #{order.order_number}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setShowSaveOrderModal(false)}
                className="p-1.5 text-neutral-400 hover:text-neutral-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* STEP 1: FORM INPUT WITH STRICT PHONE VALIDATION */}
            {modalStep === "FORM" && (
              <form onSubmit={handleRequestOTP} className="space-y-4 text-xs">
                {/* Notice banner */}
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-xs">
                    <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Bạn cần đăng ký tài khoản để lưu thông tin đặt hàng</span>
                  </div>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 leading-relaxed">
                    Vui lòng kiểm tra lại số điện thoại chính xác để nhận mã OTP kích hoạt và bảo vệ quyền sở hữu đơn hàng.
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Họ và tên *
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                      <input
                        type="text"
                        required
                        placeholder="Họ và tên của bạn"
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 font-bold focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  {/* PHONE NUMBER FIELD WITH STRICT REALTIME VALIDATION */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-bold text-neutral-700 dark:text-neutral-300">
                        Số điện thoại đăng nhập * (Chuẩn 10 số)
                      </label>
                      {regPhone && !phoneError && (
                        <span className="text-[10px] font-bold text-emerald-600 flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          <span>Hợp lệ</span>
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <Phone
                        className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${
                          phoneError ? "text-red-500" : regPhone ? "text-emerald-500" : "text-neutral-400"
                        }`}
                      />
                      <input
                        type="tel"
                        required
                        maxLength={11}
                        value={regPhone}
                        onChange={(e) => handlePhoneChange(e.target.value)}
                        className={`w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border font-mono font-bold text-neutral-900 dark:text-neutral-100 focus:outline-hidden transition-all ${
                          phoneError
                            ? "border-red-500 ring-2 ring-red-500/20 bg-red-50/20"
                            : regPhone
                            ? "border-emerald-500 ring-2 ring-emerald-500/10"
                            : "border-neutral-200 dark:border-neutral-700 focus:ring-2 focus:ring-blue-500"
                        }`}
                      />
                    </div>

                    {phoneError && (
                      <p className="text-[11px] font-medium text-red-600 dark:text-red-400 mt-1 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{phoneError}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Email nhận thông báo
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                      <input
                        type="email"
                        placeholder="email@domain.com"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Thiết lập Mật khẩu đăng nhập * (Tối thiểu 6 ký tự)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        placeholder="Nhập mật khẩu mới..."
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={Boolean(phoneError) || !regPhone || !regPassword}
                    className="w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-black text-xs shadow-lg shadow-blue-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>⚡ Gửi Mã OTP Xác Thực Số Điện Thoại</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}

            {/* STEP 2: OTP VERIFICATION SCREEN */}
            {modalStep === "OTP" && (
              <form onSubmit={handleVerifyOTP} className="space-y-4 text-xs animate-in fade-in">
                {/* Simulated SMS banner */}
                <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-950 dark:text-emerald-200 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold flex items-center gap-1 text-[11px]">
                      <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Tin nhắn SMS đã gửi tới: <strong>{regPhone}</strong></span>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-200 dark:bg-emerald-900 text-[10px] font-black font-mono">
                      MÃ: {generatedOTP}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-emerald-200/60 dark:border-emerald-800 text-[10px]">
                    <span className="text-emerald-700 dark:text-emerald-300">
                      Mã OTP thử nghiệm: <strong>{generatedOTP}</strong> (hoặc <strong>686868</strong>)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEnteredOTP(generatedOTP);
                        setOtpError(null);
                      }}
                      className="text-emerald-700 dark:text-emerald-300 font-bold underline cursor-pointer hover:text-emerald-900"
                    >
                      Điền nhanh mã OTP
                    </button>
                  </div>
                </div>

                {/* OTP Input Field */}
                <div className="space-y-2 text-center py-2">
                  <label className="block font-bold text-neutral-800 dark:text-neutral-200 text-xs">
                    Nhập 6 chữ số mã OTP xác minh:
                  </label>

                  <div className="flex justify-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      autoFocus
                      placeholder="• • • • • •"
                      value={enteredOTP}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                        setEnteredOTP(digits);
                        setOtpError(null);
                      }}
                      className="w-56 text-center tracking-[0.6em] text-2xl font-black font-mono py-3 rounded-2xl bg-neutral-100 dark:bg-neutral-800 border-2 border-neutral-300 dark:border-neutral-700 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/20 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  {otpError && (
                    <p className="text-xs font-semibold text-red-600 dark:text-red-400 flex items-center justify-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{otpError}</span>
                    </p>
                  )}
                </div>

                {/* Countdown & Resend Option */}
                <div className="flex items-center justify-between text-xs text-neutral-500 pt-1">
                  <button
                    type="button"
                    onClick={() => setModalStep("FORM")}
                    className="text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 hover:underline cursor-pointer"
                  >
                    ← Đổi số điện thoại khác
                  </button>

                  <div>
                    {canResendOtp ? (
                      <button
                        type="button"
                        onClick={handleResendOTP}
                        className="text-blue-600 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Gửi lại mã OTP</span>
                      </button>
                    ) : (
                      <span>Gửi lại sau <strong className="font-mono text-neutral-700 dark:text-neutral-300">{otpCountdown}s</strong></span>
                    )}
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={enteredOTP.length !== 6 || isVerifyingOtp}
                    className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-black text-xs shadow-lg shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isVerifyingOtp ? "Đang xác thực..." : "✓ Xác Nhận OTP & Hoàn Tất Tạo Tài Khoản"}</span>
                  </button>
                </div>
              </form>
            )}

            {/* STEP 3: SUCCESS STATE */}
            {modalStep === "SUCCESS" && (
              <div className="text-center py-4 space-y-4 animate-in zoom-in-95">
                <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <div className="space-y-1.5">
                  <h4 className="text-lg font-black text-neutral-900 dark:text-neutral-100">
                    🎉 Đã Xác Thực & Kích Hoạt Tài Khoản Thành Công!
                  </h4>
                  <p className="text-xs text-neutral-500 max-w-sm mx-auto leading-relaxed">
                    Số điện thoại <strong>{regPhone}</strong> đã được xác minh. Đơn hàng <strong>#{order.order_number}</strong> đã được liên kết vĩnh viễn vào tài khoản của bạn.
                  </p>
                </div>

                <div className="pt-3 flex flex-col sm:flex-row items-center justify-center gap-3">
                  <button
                    onClick={() => setShowSaveOrderModal(false)}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 font-bold text-xs cursor-pointer"
                  >
                    Ở lại trang này
                  </button>

                  <Link
                    href="/sell/orders"
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md flex items-center justify-center gap-1.5"
                  >
                    <span>Vào trang Quản Lý Đơn</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Verified Review Modal */}
      {showReviewModal && (
        <ReviewModal
          isOpen={showReviewModal}
          onClose={() => setShowReviewModal(false)}
          order={order}
          forcedRole="BUYER"
        />
      )}
    </div>
  );
}
