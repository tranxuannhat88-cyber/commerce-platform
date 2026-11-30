"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CreditCard,
  Zap,
  TrendingUp,
  Database,
  ShoppingBag,
  Users,
  Store,
  Plus,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  FileText,
  Clock,
  Sparkles,
  Info,
  Calendar,
  X,
  Tag,
  ShieldCheck,
  Printer,
  Download,
} from "lucide-react";
import { formatVND, formatDate } from "@/lib/utils";
import { useCommerceStore } from "@/lib/db/store";
import { BILLING_CONFIG, BILLING_PLANS, PLANS_ARRAY } from "@/lib/billing/plans-config";
import { BILLING_ADDONS } from "@/lib/billing/addons-config";
import { BILLING_PLAN_RANK, isPlanAtLeast } from "@/lib/billing/billing-service";
import { EntitlementService } from "@/lib/billing/entitlement-service";
import { computeBillingUsageMetrics } from "@/lib/billing/usage-calculator";
import { downloadInvoicePdf } from "@/lib/billing/invoice-pdf";
import { BillingAddon, BillingInvoice, BillingOrder, BillingPeriod, BillingPlanCode } from "@/lib/billing/types";

export default function BillingDashboardPage() {
  const {
    organization,
    store,
    organizationMembers,
    subscription,
    subscriptions,
    currentContext,
    billingOrders,
    billingInvoices,
    orders,
    offers,
    products,
    cancelSubscription,
    reactivateSubscription,
    schedulePlanDowngrade,
    cancelAddonRenewal,
    createBillingOrder,
  } = useCommerceStore();

  const [selectedAddon, setSelectedAddon] = useState<BillingAddon | null>(null);
  const [addonQuantity, setAddonQuantity] = useState(1);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showSwitchPlanModal, setShowSwitchPlanModal] = useState(false);
  const [switchPeriod, setSwitchPeriod] = useState<BillingPeriod>(subscription.billing_period || "MONTHLY");
  const [showEnterpriseContact, setShowEnterpriseContact] = useState(false);
  const [isSubmittingBilling, setIsSubmittingBilling] = useState(false);
  const [selectedInvoiceView, setSelectedInvoiceView] = useState<{ order: BillingOrder; invoice?: BillingInvoice } | null>(null);
  const [billingActionError, setBillingActionError] = useState<string | null>(null);

  const isPersonal = currentContext.context_type === "PERSONAL";
  const canManageBilling = isPersonal || currentContext.role === "OWNER" || currentContext.role === "ADMIN";

  // Current Plan for active context
  const currentPlan = BILLING_PLANS[subscription.plan_code] || BILLING_PLANS.FREE;
  const isFree = subscription.plan_code === "FREE";

  // Calculate Realtime Usages (CD-07E: active_products counted from canonical products)
  const usageMetrics = computeBillingUsageMetrics({
    orders,
    offers,
    products,
    organizationMembers,
    organizationId: organization?.id,
    storeId: store?.id,
    isPersonal,
    actualStorageBytes: null,
  });
  const storesCount = 1;

  const usage = EntitlementService.getUsage(
    subscription,
    usageMetrics.transactionsUsed,
    usageMetrics.productsUsed,
    usageMetrics.storageBytesUsed ?? 0,
    usageMetrics.teamMembersCount,
    storesCount
  );

  const txStatus = EntitlementService.getUsageStatus(
    usage.transactions_used,
    usage.transactions_limit
  );
  const prodStatus = EntitlementService.getUsageStatus(
    usage.products_used,
    usage.products_limit
  );
  const storageStatus =
    usageMetrics.storageBytesUsed === null
      ? {
          percent: 0,
          badgeText: "Chưa xác định",
          bgClass: "bg-neutral-100 border-neutral-200 dark:bg-neutral-800 dark:border-neutral-700",
          textClass: "text-neutral-600 dark:text-neutral-300",
          barClass: "bg-neutral-300 dark:bg-neutral-600",
        }
      : EntitlementService.getUsageStatus(
          usageMetrics.storageBytesUsed,
          usage.storage_bytes_limit
        );
  const usersStatus = EntitlementService.getUsageStatus(
    usage.users_used,
    usage.users_limit
  );
  const storesStatus = EntitlementService.getUsageStatus(
    usage.stores_used,
    usage.stores_limit
  );

  // Context-scoped Billing History
  const contextBillingOrders = billingOrders.filter((order) => order.actor_id === currentContext.actor_id);
  const contextBillingInvoices = billingInvoices.filter((invoice) => invoice.actor_id === currentContext.actor_id);

  // Active Addon Codes in Subscription
  const activeAddonCodes = subscription.items
    .filter((i) => i.item_type === "ADDON" && i.addon_code)
    .map((i) => i.addon_code as string);

  const smartUpgrade = EntitlementService.calculateSmartUpgrade(
    subscription.plan_code,
    activeAddonCodes
  );

  const handleBuyAddon = (addon: BillingAddon) => {
    setSelectedAddon(addon);
    setAddonQuantity(1);
  };

  const handleConfirmAddonPurchase = () => {
    if (!selectedAddon) return;
    if (!isPlanAtLeast(subscription.plan_code, selectedAddon.min_plan_required)) {
      setBillingActionError(
        `Add-on ${selectedAddon.name} yêu cầu gói tối thiểu ${selectedAddon.min_plan_required}.`
      );
      return;
    }
    setBillingActionError(null);
    createBillingOrder({
      actorId: currentContext.actor_id,
      actorType: currentContext.context_type,
      actorName: currentContext.display_name,
      orderType: "ADDON_PURCHASE",
      addonSelections: [{ addonCode: selectedAddon.code, quantity: addonQuantity }],
    });
    setSelectedAddon(null);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-24 print:pb-0">
      <div className={selectedInvoiceView ? "print:hidden space-y-8" : "space-y-8"}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-900 font-medium mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Về Cài đặt chung</span>
          </Link>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-neutral-100 tracking-tight flex items-center gap-2.5">
            <CreditCard className="w-7 h-7 text-blue-600" />
            <span>
              Gói Dịch Vụ & Hạn Mức ({isPersonal ? "Cá Nhân" : `Tổ chức: ${currentContext.display_name}`})
            </span>
          </h1>
          <p className="text-xs text-neutral-500">
            {isPersonal
              ? "Quản lý gói thuê bao và định mức tài nguyên dành riêng cho tài khoản Cá nhân"
              : `Quản lý gói thuê bao chung cho toàn bộ thành viên thuộc tổ chức ${currentContext.display_name}`}
          </p>
        </div>

        {canManageBilling && (
          <Link
            href="/pricing"
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-600/20 flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Xem Bảng Giá Tất Cả Các Gói</span>
          </Link>
        )}
      </div>

      {/* Permission Warning if not Owner/Admin in Organization */}
      {!canManageBilling && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <p className="font-bold">Quyền quản trị Billing bị giới hạn</p>
            <p className="text-amber-700 dark:text-amber-300 text-[11px]">
              Bạn đang tham gia tổ chức với vai trò <strong>{currentContext.role}</strong>. Chỉ <strong>Owner</strong> hoặc <strong>Admin</strong> mới có quyền mua thêm Add-on, nâng cấp hoặc đổi gói.
            </p>
          </div>
        </div>
      )}

      {/* 1. CURRENT SUBSCRIPTION CARD */}
      <div className="p-6 rounded-3xl bg-linear-to-r from-blue-600 via-indigo-600 to-blue-700 text-white shadow-xl space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full bg-white/20 text-white text-[11px] font-black backdrop-blur-xs">
                GÓI HIỆN TẠI
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-400 text-emerald-950 text-[10px] font-black">
                {subscription.status === "ACTIVE" ? "ĐANG HOẠT ĐỘNG" : subscription.status}
              </span>
            </div>

            <div className="flex items-baseline gap-2 pt-1">
              <h2 className="text-3xl font-black tracking-tight">{currentPlan.name}</h2>
              <span className="text-blue-100 text-xs font-semibold">
                ({subscription.billing_period === "ANNUAL" ? "Hàng Năm" : "Hàng Tháng"})
              </span>
            </div>
            <p className="text-xs text-blue-100">{currentPlan.tagline}</p>
          </div>

          <div className="flex flex-col sm:items-end gap-1.5 bg-white/10 p-3.5 rounded-2xl backdrop-blur-xs">
            <div className="flex items-center gap-1.5 text-xs text-blue-100">
              <Calendar className="w-3.5 h-3.5" />
              <span>
                {subscription.cancel_at_period_end ? "Hết hạn vào ngày:" : "Tự động gia hạn vào:"}
              </span>
            </div>
            <p className="text-sm font-black font-mono">
              {formatDate(subscription.current_period_end)}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-4 border-t border-white/20 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {canManageBilling && (
              <button
                type="button"
                onClick={() => {
                  setBillingActionError(null);
                  setShowSwitchPlanModal(true);
                }}
                className="px-4 py-2 rounded-xl bg-white hover:bg-neutral-100 text-blue-700 font-bold text-xs shadow-md transition-all cursor-pointer"
              >
                Chuyển đổi gói
              </button>
            )}

            {subscription.cancel_at_period_end ? (
              <button
                type="button"
                disabled={isSubmittingBilling}
                onClick={async () => {
                  try {
                    setBillingActionError(null);
                    setIsSubmittingBilling(true);
                    await reactivateSubscription();
                  } catch (err) {
                    setBillingActionError(err instanceof Error ? err.message : "Không thể tiếp tục gia hạn gói.");
                  } finally {
                    setIsSubmittingBilling(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs shadow-md cursor-pointer disabled:opacity-50"
              >
                Tiếp Tục Gia Hạn
              </button>
            ) : !isFree ? (
              <button
                type="button"
                onClick={() => {
                  setBillingActionError(null);
                  setShowCancelModal(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-medium backdrop-blur-xs cursor-pointer"
              >
                Hủy Tự Động Gia Hạn
              </button>
            ) : null}
          </div>

          <span className="text-[11px] text-blue-100">
            Ân hạn gia hạn: {BILLING_CONFIG.GRACE_PERIOD_DAYS} ngày • Mã thuê bao: <code className="font-mono">{subscription.id}</code>
          </span>
        </div>

        {subscription.scheduled_downgrade_plan_id && (
          <div className="p-3 rounded-2xl bg-amber-400/20 border border-amber-300/40 text-xs text-white flex flex-wrap items-center justify-between gap-2">
            <span>
              Đã lên lịch chuyển sang gói <strong>{subscription.scheduled_downgrade_plan_id.replace("plan-", "").toUpperCase()}</strong> vào cuối kỳ ({formatDate(subscription.current_period_end)}).
            </span>
          </div>
        )}

        {billingActionError && !showCancelModal && (
          <div role="alert" className="mt-3 p-3 rounded-xl bg-rose-500/20 border border-rose-300/40 text-xs font-bold text-white">
            {billingActionError}
          </div>
        )}
      </div>

      {/* Smart Upgrade Recommendation Banner */}
      {smartUpgrade.should_upgrade && (
        <div className="p-5 rounded-3xl bg-linear-to-r from-amber-500 to-orange-600 text-white shadow-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in fade-in">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/20 text-[10px] font-black">
              <Sparkles className="w-3 h-3 text-amber-200" />
              <span>GỢI Ý TỐI ƯU CHI PHÍ</span>
            </div>
            <h4 className="text-base font-black">
              Nâng cấp lên gói {smartUpgrade.recommended_plan_code} để tiết kiệm {formatVND(smartUpgrade.monthly_savings)}/tháng!
            </h4>
            <p className="text-xs text-amber-100 max-w-xl">
              Tổng chi phí gói hiện tại kèm Add-ons ({formatVND(smartUpgrade.current_total_monthly)}/tháng) cao hơn gói {smartUpgrade.recommended_plan_code} ({formatVND(smartUpgrade.recommended_plan_monthly_price)}/tháng) nhưng ít quyền lợi hơn.
            </p>
          </div>

          <Link
            href={`/billing/checkout?plan=${smartUpgrade.recommended_plan_code}`}
            className="px-5 py-3 rounded-2xl bg-white text-orange-700 hover:bg-neutral-100 font-black text-xs shadow-md shrink-0 whitespace-nowrap"
          >
            NÂNG CẤP {smartUpgrade.recommended_plan_code} NGAY
          </Link>
        </div>
      )}

      {/* 2. REALTIME USAGE METERS (5 Core Metrics) */}
      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-6">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
              Định Mức Tài Nguyên Trong Chu Kỳ
            </h3>
            <p className="text-xs text-neutral-500">
              {usageMetrics.periodSummaryLabel}
            </p>
          </div>
          <span className="text-xs font-bold text-blue-600 font-mono">
            {organization.name}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Metric 1: Transactions */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-blue-600" />
                <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                  Giao dịch trong tháng
                </span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${txStatus.bgClass} ${txStatus.textClass}`}>
                {txStatus.badgeText}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>{usage.transactions_used} giao dịch</span>
                <span className="text-neutral-400">
                  Hạn mức: {usage.transactions_limit || "Không giới hạn"}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${txStatus.barClass}`}
                  style={{ width: `${txStatus.percent}%` }}
                />
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between text-[11px]">
              <span className="text-neutral-400">Không bao giờ chặn đơn khách</span>
              <button
                type="button"
                onClick={() => handleBuyAddon(BILLING_ADDONS[1])}
                className="text-[#00A88F] dark:text-[#00D1C2] font-bold hover:underline cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>500 Giao dịch (99.000đ)</span>
              </button>
            </div>
          </div>

          {/* Metric 2: Active Products */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                  Sản phẩm đang hoạt động
                </span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${prodStatus.bgClass} ${prodStatus.textClass}`}>
                {prodStatus.badgeText}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>{usage.products_used} sản phẩm</span>
                <span className="text-neutral-400">
                  Hạn mức: {usage.products_limit || "Không giới hạn"}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${prodStatus.barClass}`}
                  style={{ width: `${prodStatus.percent}%` }}
                />
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between text-[11px]">
              <span className="text-neutral-400">Lưu Draft không giới hạn</span>
              <button
                type="button"
                onClick={() => handleBuyAddon(BILLING_ADDONS[5])}
                className="text-[#00A88F] dark:text-[#00D1C2] font-bold hover:underline cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>500 Sản phẩm (49.000đ/Tháng)</span>
              </button>
            </div>
          </div>

          {/* Metric 3: Storage */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-purple-600" />
                <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                  Dung lượng lưu trữ (Storage)
                </span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${storageStatus.bgClass} ${storageStatus.textClass}`}>
                {storageStatus.badgeText}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>
                  {usageMetrics.storageBytesUsed === null
                    ? "Chưa xác định"
                    : EntitlementService.formatBytes(usageMetrics.storageBytesUsed)}
                </span>
                <span className="text-neutral-400">
                  Hạn mức: {EntitlementService.formatBytes(usage.storage_bytes_limit)}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${storageStatus.barClass}`}
                  style={{ width: `${storageStatus.percent}%` }}
                />
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between text-[11px]">
              <span className="text-neutral-400">Không xóa file khi hết hạn</span>
              <button
                type="button"
                onClick={() => handleBuyAddon(BILLING_ADDONS[9])}
                className="text-[#00A88F] dark:text-[#00D1C2] font-bold hover:underline cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>10 GB Dung lượng (29.000đ/Tháng)</span>
              </button>
            </div>
          </div>

          {/* Metric 4: Users & Stores */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-600" />
                <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                  Người dùng & Cửa hàng
                </span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${usersStatus.bgClass} ${usersStatus.textClass}`}>
                {usersStatus.badgeText}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>{usage.users_used} / {usage.users_limit || "∞"} Nhân sự</span>
                <span className="text-neutral-400">
                  {usage.stores_used} / {usage.stores_limit || "∞"} Storefront
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${usersStatus.barClass}`}
                  style={{ width: `${usersStatus.percent}%` }}
                />
              </div>
            </div>

            <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-neutral-400">Tài khoản khách mua: Miễn phí</span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleBuyAddon(BILLING_ADDONS.find((a) => a.code === "USER_1") || BILLING_ADDONS[13])}
                  className="text-[#00A88F] dark:text-[#00D1C2] font-bold hover:underline cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>1 Thành viên (39.000đ/Tháng)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleBuyAddon(BILLING_ADDONS.find((a) => a.code === "STORE_1") || BILLING_ADDONS[16])}
                  className="text-[#00A88F] dark:text-[#00D1C2] font-bold hover:underline cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>1 Cửa hàng (79.000đ/Tháng)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2B. ACTIVE ADD-ONS & RENEWAL CONTROLS (QD-06 & CD-03) */}
      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
              Add-on Mở Rộng Đang Hoạt Động
            </h3>
            <p className="text-xs text-neutral-500">
              Add-on đã mua được giữ nguyên khi đổi gói và tự giữ đến hết chu kỳ hiện tại.
            </p>
          </div>
          {canManageBilling && (
            <button
              type="button"
              onClick={() => handleBuyAddon(BILLING_ADDONS[0])}
              className="px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-bold text-xs hover:bg-blue-100 cursor-pointer"
            >
              + Mua thêm Add-on giao dịch
            </button>
          )}
        </div>

        {subscription.items.filter((i) => i.item_type === "ADDON").length === 0 ? (
          <p className="text-xs text-neutral-400">
            Chưa có Add-on mở rộng nào. Bạn có thể mua thêm dung lượng, sản phẩm, nhân sự hoặc giao dịch bất kỳ lúc nào.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {subscription.items
              .filter((i) => i.item_type === "ADDON")
              .map((item) => {
                const catalog = BILLING_ADDONS.find((a) => a.code === item.addon_code || a.id === item.addon_id);
                const isRecurring = catalog?.billing_cycle === "RECURRING_MONTHLY";
                const autoRenewStopped = item.auto_renew === false;
                return (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/40 flex flex-col justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100">
                          {item.addon_name || catalog?.name || item.addon_code} (x{item.quantity})
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold">
                          {isRecurring ? (autoRenewStopped ? "Hủy gia hạn cuối kỳ" : "Gia hạn hàng tháng") : "Gói dùng một lần"}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500">
                        Hiệu lực từ {formatDate(item.effective_from)}
                        {item.effective_to ? ` • Kết thúc ${formatDate(item.effective_to)}` : ""}
                      </p>
                    </div>
                    {canManageBilling && catalog && (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70">
                        <button
                          type="button"
                          onClick={() => handleBuyAddon(catalog)}
                          className="font-bold text-blue-600 hover:underline cursor-pointer"
                        >
                          Gia hạn / Mua thêm
                        </button>
                        {isRecurring && !autoRenewStopped && item.addon_code && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                setBillingActionError(null);
                                await cancelAddonRenewal(item.addon_code!);
                              } catch (err) {
                                setBillingActionError(err instanceof Error ? err.message : "Không thể hủy gia hạn Add-on.");
                              }
                            }}
                            className="font-bold text-rose-600 hover:underline cursor-pointer"
                          >
                            Hủy gia hạn Add-on
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* 3. BILLING HISTORY & INVOICES */}
      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Receipt className="w-5 h-5 text-blue-600" />
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
              Lịch Sử Thanh Toán & Hóa Đơn
            </h3>
          </div>
          <span className="text-xs text-neutral-400">{contextBillingOrders.length} giao dịch</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 font-bold text-[11px]">
                <th className="py-3 px-3">Mã Đơn</th>
                <th className="py-3 px-3">Ngày</th>
                <th className="py-3 px-3">Nội Dung</th>
                <th className="py-3 px-3">Số Tiền</th>
                <th className="py-3 px-3">Trạng Thái</th>
                <th className="py-3 px-3 text-right">Hóa Đơn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {contextBillingOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-neutral-400 text-xs">
                    Chưa có giao dịch thanh toán nào trong ngữ cảnh hiện tại.
                  </td>
                </tr>
              ) : (
                contextBillingOrders.map((order) => {
                  const matchedInv = contextBillingInvoices.find((inv) => inv.billing_order_id === order.id);
                  return (
                    <tr key={order.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40">
                      <td className="py-3 px-3 font-mono font-bold text-neutral-900 dark:text-neutral-100">
                        {order.order_number}
                      </td>
                      <td className="py-3 px-3 text-neutral-500">
                        {formatDate(order.created_at)}
                      </td>
                      <td className="py-3 px-3">
                        {order.items.map((i) => i.description).join(", ")}
                      </td>
                      <td className="py-3 px-3 font-black text-neutral-900 dark:text-neutral-100">
                        {formatVND(order.total_amount)}
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{order.status === "PAID" ? "Đã Thanh Toán" : order.status}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedInvoiceView({ order, invoice: matchedInv })}
                          className="px-3 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-blue-700 dark:text-blue-300 font-bold text-[10px] cursor-pointer"
                        >
                          Xem hóa đơn {matchedInv ? `(${matchedInv.invoice_number.slice(-8)})` : ""}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>

      {/* ADDON PURCHASE MODAL */}
      {selectedAddon && (() => {
        const meetsMinPlan = isPlanAtLeast(subscription.plan_code, selectedAddon.min_plan_required);
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl p-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 space-y-5 animate-in zoom-in-95">
            <button
              type="button"
              onClick={() => setSelectedAddon(null)}
              className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-700"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-1">
              <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold">
                <span>
                  {selectedAddon.min_plan_required && selectedAddon.min_plan_required !== "FREE"
                    ? `YÊU CẦU TỪ GÓI ${selectedAddon.min_plan_required}`
                    : "ÁP DỤNG CHO MỌI GÓI (KỂ CẢ FREE)"}
                </span>
              </div>
              <h3 className="text-lg font-black text-neutral-900 dark:text-neutral-100">
                {selectedAddon.name}
              </h3>
              <p className="text-xs text-neutral-500">{selectedAddon.description}</p>
            </div>

            {!meetsMinPlan && (
              <div role="alert" className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                <p className="font-bold">
                  Gói hiện tại ({subscription.plan_code}) chưa đủ điều kiện mua Add-on này (yêu cầu tối thiểu {selectedAddon.min_plan_required}).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAddon(null);
                    setShowSwitchPlanModal(true);
                  }}
                  className="text-blue-700 dark:text-blue-400 font-bold underline cursor-pointer"
                >
                  Nâng cấp lên {selectedAddon.min_plan_required} ngay
                </button>
              </div>
            )}

            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span>Đơn giá:</span>
                <span className="font-bold">{formatVND(selectedAddon.price)} / gói</span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-200 dark:border-neutral-700">
                <span>Số lượng gói:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAddonQuantity(Math.max(1, addonQuantity - 1))}
                    className="w-7 h-7 rounded-lg bg-neutral-200 dark:bg-neutral-700 font-bold"
                  >
                    -
                  </button>
                  <span className="font-bold w-6 text-center">{addonQuantity}</span>
                  <button
                    type="button"
                    onClick={() => setAddonQuantity(addonQuantity + 1)}
                    className="w-7 h-7 rounded-lg bg-neutral-200 dark:bg-neutral-700 font-bold"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-200 dark:border-neutral-700 text-sm font-black">
                <span>Tổng thanh toán:</span>
                <span className="text-blue-600">
                  {formatVND(selectedAddon.price * addonQuantity)}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={!meetsMinPlan}
              onClick={handleConfirmAddonPurchase}
              className="w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed text-white font-bold text-xs shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
            >
              {meetsMinPlan ? "TIẾN HÀNH KÍCH HOẠT ADD-ON NGAY" : `CẦN TỐI THIỂU GÓI ${selectedAddon.min_plan_required}`}
            </button>
          </div>
        </div>
        );
      })()}

      {/* CANCEL MODAL */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl p-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 space-y-4 animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
                Xác Nhận Hủy Tự Động Gia Hạn?
              </h3>
              <p className="text-xs text-neutral-500 leading-relaxed">
                Gói {subscription.plan_code} vẫn sẽ duy trì hoạt động bình thường cho đến hết ngày{" "}
                <strong>{formatDate(subscription.current_period_end)}</strong>. Dữ liệu của bạn sẽ không bị xóa.
              </p>
            </div>

            {billingActionError && (
              <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {billingActionError}
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setBillingActionError(null);
                  setShowCancelModal(false);
                }}
                className="flex-1 py-2.5 rounded-xl border border-neutral-200 text-neutral-700 text-xs font-bold"
              >
                Giữ Gói
              </button>
              <button
                type="button"
                disabled={isSubmittingBilling}
                onClick={async () => {
                  try {
                    setBillingActionError(null);
                    setIsSubmittingBilling(true);
                    await cancelSubscription();
                    setShowCancelModal(false);
                  } catch (err) {
                    setBillingActionError(err instanceof Error ? err.message : "Không thể hủy tự động gia hạn.");
                  } finally {
                    setIsSubmittingBilling(false);
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {isSubmittingBilling ? "Đang xử lý..." : "Xác Nhận Hủy"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SWITCH PLAN MODAL (QD-04 & CD-07F) */}
      {showSwitchPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-neutral-900 rounded-3xl p-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 space-y-5 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowSwitchPlanModal(false)}
              className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-700"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-1">
              <h3 className="text-lg font-black text-neutral-900 dark:text-neutral-100">
                Chuyển Đổi Gói Dịch Vụ
              </h3>
              <p className="text-xs text-neutral-500">
                Nâng cấp mở chu kỳ mới ngay sau khi thanh toán (không hoàn/trừ prorate); hạ gói có hiệu lực khi hết chu kỳ hiện tại ({formatDate(subscription.current_period_end)}) và giữ nguyên Add-on đã mua.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSwitchPeriod("MONTHLY")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${switchPeriod === "MONTHLY" ? "bg-blue-600 text-white" : "bg-neutral-100 dark:bg-neutral-800 text-neutral-600"}`}
              >
                Hàng Tháng
              </button>
              <button
                type="button"
                onClick={() => setSwitchPeriod("ANNUAL")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${switchPeriod === "ANNUAL" ? "bg-blue-600 text-white" : "bg-neutral-100 dark:bg-neutral-800 text-neutral-600"}`}
              >
                Hàng Năm (12 Tháng)
              </button>
            </div>

            {billingActionError && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {billingActionError}
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              {PLANS_ARRAY.map((plan) => {
                const isCurrent = plan.code === subscription.plan_code;
                const isEnterprise = plan.code === "ENTERPRISE";
                const rankDiff = (BILLING_PLAN_RANK[plan.code] ?? 0) - (BILLING_PLAN_RANK[subscription.plan_code] ?? 0);
                const price = plan.prices[switchPeriod].amount;
                return (
                  <div
                    key={plan.id}
                    className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                      isCurrent ? "border-blue-500 bg-blue-50/40 dark:bg-blue-950/30" : "border-neutral-200 dark:border-neutral-800"
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-neutral-900 dark:text-neutral-100">{plan.name}</span>
                        {isCurrent && <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold">Hiện tại</span>}
                      </div>
                      <p className="text-neutral-500 text-[11px]">{plan.tagline}</p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-black text-neutral-900 dark:text-neutral-100">
                        {isEnterprise ? "Theo yêu cầu" : price === 0 ? "0đ" : `${formatVND(price)}/${switchPeriod === "ANNUAL" ? "năm" : "tháng"}`}
                      </span>
                      {isEnterprise ? (
                        <button
                          type="button"
                          onClick={() => {
                            setShowSwitchPlanModal(false);
                            setShowEnterpriseContact(true);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 font-bold text-xs cursor-pointer"
                        >
                          Liên hệ tư vấn
                        </button>
                      ) : isCurrent ? null : rankDiff > 0 ? (
                        <Link
                          href={`/billing/checkout?plan=${plan.code}&period=${switchPeriod}`}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                        >
                          Nâng cấp ngay
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={isSubmittingBilling}
                          onClick={async () => {
                            try {
                              setBillingActionError(null);
                              setIsSubmittingBilling(true);
                              await schedulePlanDowngrade(plan.code, switchPeriod);
                              setShowSwitchPlanModal(false);
                            } catch (err) {
                              setBillingActionError(err instanceof Error ? err.message : "Không thể lên lịch hạ gói.");
                            } finally {
                              setIsSubmittingBilling(false);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-xs cursor-pointer"
                        >
                          Hạ gói cuối kỳ
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ENTERPRISE CONTACT MODAL (CD-07F) */}
      {showEnterpriseContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl p-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 space-y-4">
            <button
              type="button"
              onClick={() => setShowEnterpriseContact(false)}
              className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-700"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-lg font-black text-neutral-900 dark:text-neutral-100">Gói Enterprise — Liên hệ tư vấn</h3>
            <p className="text-xs text-neutral-500 leading-relaxed">
              Gói Enterprise được thiết kế riêng về hạn mức, SLA 99.99% và hạ tầng triển khai. Vui lòng liên hệ đội ngũ tư vấn HINEX hoặc gửi yêu cầu tại Bảng giá để kích hoạt hợp đồng riêng.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEnterpriseContact(false)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-bold"
              >
                Đóng
              </button>
              <Link href="/pricing" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold">
                Mở form Liên hệ tư vấn
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* INVOICE VIEW / PRINT / PDF EXPORT MODAL */}
      {selectedInvoiceView && (() => {
        const { order, invoice } = selectedInvoiceView;
        const invoiceNumber = invoice?.invoice_number || `INV-${order.order_number}`;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in print:static print:block print:bg-white print:p-0">
            <div id="hinex-invoice-printable" className="relative w-full max-w-xl bg-white dark:bg-neutral-900 rounded-3xl p-6 shadow-2xl border border-neutral-200 dark:border-neutral-800 space-y-5 text-xs print:max-w-none print:w-full print:shadow-none print:border-0 print:rounded-none">
              <button
                type="button"
                onClick={() => setSelectedInvoiceView(null)}
                className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-700 print:hidden"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="border-b border-neutral-200 dark:border-neutral-800 pb-4 space-y-1">
                <p className="text-[11px] font-bold uppercase text-blue-600">HÓA ĐƠN DỊCH VỤ HINEX</p>
                <h3 className="text-xl font-black font-mono text-neutral-900 dark:text-neutral-100">{invoiceNumber}</h3>
                <p className="text-neutral-500">
                  Khách hàng: <strong>{invoice?.actor_name || order.actor_name || organization.name}</strong> • Ngày phát hành: {formatDate(invoice?.issued_at || order.paid_at || order.created_at)}
                </p>
                <p className="text-neutral-500">Mã đơn Billing: <span className="font-mono">{order.order_number}</span> • Trạng thái: <strong>{order.status}</strong></p>
              </div>

              <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {order.items.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-neutral-900 dark:text-neutral-100">{item.description}</p>
                      <p className="text-[11px] text-neutral-400">{formatVND(item.unit_price)} × {item.quantity}</p>
                    </div>
                    <span className="font-bold">{formatVND(item.amount)}</span>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <div className="flex justify-between text-neutral-500">
                  <span>Tạm tính</span>
                  <span>{formatVND(order.subtotal)}</span>
                </div>
                {order.discount_amount > 0 && (
                  <div className="flex justify-between text-emerald-600 font-bold">
                    <span>Giảm giá</span>
                    <span>-{formatVND(order.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black text-neutral-900 dark:text-neutral-100 pt-2 border-t border-neutral-200 dark:border-neutral-700">
                  <span>Tổng thanh toán</span>
                  <span className="text-blue-600">{formatVND(order.total_amount)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-bold cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>In hóa đơn</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadInvoicePdf({
                      invoiceNumber,
                      orderNumber: order.order_number,
                      actorName: invoice?.actor_name || order.actor_name || organization.name,
                      issuedAt: formatDate(invoice?.issued_at || order.paid_at || order.created_at),
                      status: order.status,
                      description: invoice?.description || order.items.map((i) => i.description).join(", "),
                      items: order.items.map((i) => ({
                        description: i.description,
                        quantity: i.quantity,
                        unitPrice: i.unit_price,
                        amount: i.amount,
                      })),
                      subtotal: order.subtotal,
                      discountAmount: order.discount_amount,
                      taxAmount: order.tax_amount,
                      totalAmount: order.total_amount,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Xuất file PDF</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
