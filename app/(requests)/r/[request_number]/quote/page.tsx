"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Send,
  Building,
  Phone,
  Mail,
  Clock,
  ShieldCheck,
  Truck,
  CheckCircle2,
  DollarSign,
  Lock,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND } from "@/lib/utils";
import { DarkSelect } from "@/components/shared/dark-select";

export default function QuickQuotationPage() {
  const params = useParams();
  const router = useRouter();
  const requestNumber = params?.request_number as string;

  const { requests, submitQuotation, products, store, currentUser } = useCommerceStore();
  const [serverRequest, setServerRequest] = useState<(typeof requests)[number] | null>(null);
  useEffect(() => {
    if (!requestNumber) return;
    fetch(`/api/rfq/requests?request_number=${encodeURIComponent(requestNumber)}`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (data?.request) setServerRequest(data.request); })
      .catch(() => {});
  }, [requestNumber]);
  const request = serverRequest || requests.find((r) => r.request_number === requestNumber);

  // Seller Form state (auto-filled when logged in)
  const [sellerName, setSellerName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [sellerPhone, setSellerPhone] = useState("");
  const [sellerEmail, setSellerEmail] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const formatVnPhone = (raw?: string | null) => {
      const cleaned = String(raw || "").trim();
      if (cleaned.startsWith("+84")) return `0${cleaned.slice(3)}`;
      return cleaned;
    };
    if (currentUser?.full_name) setSellerName((prev) => (prev.trim() ? prev : currentUser.full_name || ""));
    if (currentUser?.primary_phone) {
      const p = formatVnPhone(currentUser.primary_phone);
      if (p) setSellerPhone((prev) => (prev.trim() ? prev : p));
    }
    if (currentUser?.primary_email) setSellerEmail((prev) => (prev.trim() ? prev : currentUser.primary_email || ""));
    if (store?.store_name) setCompanyName((prev) => (prev.trim() ? prev : store.store_name || ""));

    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success || !data?.user) return;
        const u = data.user as { full_name?: string; phone_normalized?: string; primary_email?: string | null };
        if (u.full_name) setSellerName((prev) => (prev.trim() ? prev : u.full_name || ""));
        const phone = formatVnPhone(u.phone_normalized);
        if (phone) setSellerPhone((prev) => (prev.trim() ? prev : phone));
        if (u.primary_email) setSellerEmail((prev) => (prev.trim() ? prev : u.primary_email || ""));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser?.full_name, currentUser?.primary_phone, currentUser?.primary_email, store?.store_name]);

  // Commercial Terms
  const [linePrices, setLinePrices] = useState<Record<string, string>>({});
  const [lineMappings, setLineMappings] = useState<Record<string, { offer_type: "PRODUCT" | "SERVICE" | "DIGITAL_PRODUCT" | ""; product_id?: string; product_variant_id?: string }>>({});
  const [leadTime, setLeadTime] = useState("5-7 ngày làm việc");
  const [paymentTerms, setPaymentTerms] = useState("Tạm ứng 30% khi ký HĐ, 70% sau khi nghiệm thu");
  const [warranty, setWarranty] = useState("Bảo hành 12 tháng theo tiêu chuẩn");
  const [deliveryTerms, setDeliveryTerms] = useState("Giao hàng tận xưởng bên mua");
  const [sellerNote, setSellerNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!request) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-base font-bold">Không tìm thấy yêu cầu này</p>
        </div>
      </div>
    );
  }

  const requestItems = request.items?.length ? request.items : [{ id: "item-default", name: request.title, quantity: 1, unit: "gói", specification: "" }];
  const primaryItem = requestItems[0];
  const calculatedTotal = requestItems.reduce((sum, item) => sum + (Number(linePrices[item.id]) || 0) * item.quantity, 0);

  const handleSubmitQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!sellerName.trim() || !sellerPhone.trim() || requestItems.some((item) => !Number.isSafeInteger(Number(linePrices[item.id])) || Number(linePrices[item.id]) < 0)) return;
    if (requestItems.some((item) => {
      const mapping = lineMappings[item.id];
      const product = products.find((candidate) => candidate.id === mapping?.product_id && candidate.store_id === store.id);
      return !mapping?.offer_type || (mapping.offer_type === "PRODUCT" && (!product || (product.variants?.length && !mapping.product_variant_id)));
    })) {
      setSubmitError("Mỗi dòng phải được phân loại rõ; dòng vật lý cần liên kết sản phẩm và, nếu có, biến thể chuẩn của cửa hàng.");
      return;
    }

    setIsSubmitting(true);

    const claimToken = `claim-token-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    try {
    const newQuote = await submitQuotation({
      request_id: request.id,
      store_id: store.id,
      request_title: request.title,
      guest_seller_name: sellerName.trim(),
      guest_company_name: companyName.trim() || undefined,
      guest_phone: sellerPhone.trim(),
      guest_email: sellerEmail.trim() || undefined,
      guest_claim_token: claimToken,
      currency: "VND",
      subtotal: calculatedTotal,
      discount: 0,
      tax: 0,
      shipping_fee: 0,
      total: calculatedTotal,
      lead_time: leadTime,
      payment_terms: paymentTerms,
      delivery_terms: deliveryTerms,
      warranty: warranty,
      note: sellerNote.trim() || undefined,
      status: "SUBMITTED",
      items: requestItems.map((item) => ({
        id: `qi-${Date.now()}-${item.id}`, quotation_id: "", request_item_id: item.id, item_name: item.name,
        specification: item.specification, quantity: item.quantity, unit: item.unit,
        unit_price: Number(linePrices[item.id]), total_price: Number(linePrices[item.id]) * item.quantity,
        ...lineMappings[item.id], offer_type: lineMappings[item.id].offer_type as "PRODUCT" | "SERVICE" | "DIGITAL_PRODUCT",
      })),
    });

    router.push(`/r/${request.request_number}/quote-success?token=${claimToken}&quoteNum=${newQuote.quotation_number}`);
    } catch (error) {
      setSubmitError(`Không thể lưu báo giá trên máy chủ: ${error instanceof Error ? error.message : "lỗi chưa xác định"}`);
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans pb-24 text-neutral-900 dark:text-neutral-100">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link
            href={`/r/${request.request_number}`}
            className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Xem yêu cầu {request.request_number}</span>
          </Link>
          <div className="flex items-center gap-1 text-xs text-neutral-500 font-medium">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            <span>Báo giá bảo mật trực tiếp tới bên mua</span>
          </div>
        </div>
      </header>

      {/* Main Form */}
      <main className="max-w-3xl mx-auto px-4 pt-6">
        <form onSubmit={handleSubmitQuote} className="space-y-6">
          {/* Header Banner */}
          <div className="p-6 bg-linear-to-r from-neutral-900 to-neutral-800 text-white rounded-3xl space-y-1 shadow-md">
            <span className="text-[10px] uppercase font-bold text-emerald-400">
              Gửi báo giá cạnh tranh
            </span>
            <h1 className="text-lg font-bold">Báo Giá Cho: {request.title}</h1>
            <p className="text-xs text-neutral-300">
              {requestItems.length} dòng yêu cầu
            </p>
          </div>

          {/* 1. Seller Information */}
          <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Building className="w-4 h-4 text-blue-600" />
              <span>1. Thông tin Đơn vị Báo giá / Xưởng</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Họ và tên người đại diện *
                </label>
                <input
                  type="text"
                  required
                  value={sellerName}
                  onChange={(e) => setSellerName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Tên Công ty / Xưởng sản xuất (tùy chọn)
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Số điện thoại liên hệ *
                </label>
                <input
                  type="tel"
                  required
                  placeholder="0933 555 777"
                  value={sellerPhone}
                  onChange={(e) => setSellerPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  placeholder="tuan.cokhi@gmail.com"
                  value={sellerEmail}
                  onChange={(e) => setSellerEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                />
              </div>
            </div>
          </div>

          {/* 2. Quotation Pricing */}
          <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-emerald-600" />
              <span>2. Bảng giá chào thầu</span>
            </h3>

            {requestItems.map((item) => {
              const mapping = lineMappings[item.id] || { offer_type: "" as const };
              const selectedProduct = products.find((product) => product.id === mapping.product_id && product.store_id === store.id);
              return <div key={item.id} className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/60 dark:border-neutral-700 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1 min-w-48">
                    <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">{item.name}</p>
                    <p className="text-[11px] text-neutral-500">Yêu cầu: {item.quantity} {item.unit}{item.specification ? ` · ${item.specification}` : ""}</p>
                  </div>
                  <div className="w-44">
                    <label className="block text-[10px] text-neutral-400 font-bold mb-0.5">Đơn giá chào (VNĐ / {item.unit}) *</label>
                    <input type="number" min="0" step="1" required placeholder="165000" value={linePrices[item.id] || ""} onKeyDown={(e) => { if (["-", "+", "e", "E"].includes(e.key)) e.preventDefault(); }} onChange={(e) => setLinePrices((previous) => ({ ...previous, [item.id]: e.target.value.replace(/[^0-9]/g, "") }))} className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 font-bold focus:ring-2 focus:ring-emerald-500" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <DarkSelect
                    value={mapping.offer_type}
                    onChange={(val) =>
                      setLineMappings((previous) => ({
                        ...previous,
                        [item.id]: {
                          offer_type: val as typeof mapping.offer_type,
                          product_id: undefined,
                          product_variant_id: undefined,
                        },
                      }))
                    }
                    placeholder="Phân loại dòng báo giá…"
                    options={[
                      { value: "", label: "Phân loại dòng báo giá…" },
                      { value: "PRODUCT", label: "Sản phẩm vật lý" },
                      { value: "SERVICE", label: "Dịch vụ" },
                      { value: "DIGITAL_PRODUCT", label: "Sản phẩm số" },
                    ]}
                  />
                  {mapping.offer_type === "PRODUCT" && (
                    <DarkSelect
                      value={mapping.product_id || ""}
                      onChange={(val) => {
                        const product = products.find((candidate) => candidate.id === val);
                        setLineMappings((previous) => ({
                          ...previous,
                          [item.id]: {
                            offer_type: "PRODUCT",
                            product_id: product?.id,
                            product_variant_id: undefined,
                          },
                        }));
                      }}
                      placeholder="Chọn sản phẩm chuẩn của cửa hàng…"
                      options={[
                        { value: "", label: "Chọn sản phẩm chuẩn của cửa hàng…" },
                        ...products
                          .filter((product) => product.store_id === store.id)
                          .map((product) => ({ value: product.id, label: product.name })),
                      ]}
                    />
                  )}
                  {selectedProduct?.variants?.length ? (
                    <DarkSelect
                      value={mapping.product_variant_id || ""}
                      onChange={(val) =>
                        setLineMappings((previous) => ({
                          ...previous,
                          [item.id]: {
                            ...previous[item.id],
                            offer_type: "PRODUCT",
                            product_variant_id: val || undefined,
                          },
                        }))
                      }
                      placeholder="Chọn biến thể chuẩn…"
                      options={[
                        { value: "", label: "Chọn biến thể chuẩn…" },
                        ...selectedProduct.variants.map((variant) => ({
                          value: variant.id,
                          label: variant.name,
                        })),
                      ]}
                    />
                  ) : null}
                </div>
              </div>;
            })}

            <div className="flex justify-between items-baseline pt-2 text-sm font-black text-neutral-900 dark:text-neutral-100">
              <span>Tổng giá trị báo giá:</span>
              <span className="text-xl text-emerald-600 dark:text-emerald-400">
                {formatVND(calculatedTotal)}
              </span>
            </div>
          </div>

          {/* 3. Commercial Terms */}
          <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-purple-600" />
              <span>3. Tiến độ & Điều khoản thương mại</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Thời gian hoàn thành (Lead time)
                </label>
                <input
                  type="text"
                  value={leadTime}
                  onChange={(e) => setLeadTime(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Bảo hành & Cam kết chất lượng
                </label>
                <input
                  type="text"
                  value={warranty}
                  onChange={(e) => setWarranty(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Điều khoản thanh toán
                </label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Ghi chú năng lực sản xuất / Lưu ý thêm
                </label>
                <textarea
                  rows={2}
                  value={sellerNote}
                  onChange={(e) => setSellerNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 resize-none"
                />
              </div>
            </div>
          </div>

          {submitError && (
            <div role="alert" className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">
              {submitError}
            </div>
          )}

          {/* Submit CTA */}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-lg shadow-emerald-600/30 transition-all cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{isSubmitting ? "Đang gửi báo giá..." : "GỬI BÁO GIÁ CHO BÊN MUA"}</span>
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
