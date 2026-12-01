"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  Plus,
  QrCode,
  Tag,
  FileQuestion,
  ExternalLink,
  CheckCircle2,
  Menu,
  LogOut,
  ShoppingCart,
  Volume2,
  VolumeX,
  ChevronDown,
  Settings,
  CreditCard,
} from "lucide-react";
import { clearSharedAuthState, useCommerceStore } from "@/lib/db/store";
import { useCart } from "@/components/storefront/cart-drawer";
import { QRModal } from "@/components/shared/qr-modal";
import { hasConfiguredStore, StoreRequiredModal } from "@/components/shared/store-required-notice";
import { AppUrlService } from "@/lib/services/url";
import {
  isNotificationSoundEnabled,
  playNotificationChime,
  setNotificationSoundEnabled,
  unlockNotificationAudio,
} from "@/lib/client/notification-sound";
import { MobileDashboardDrawer } from "./sidebar";
import { ContextSwitcher } from "./context-switcher";

export function DashboardHeader() {
  const router = useRouter();
  const { notifications, markNotificationRead, store, currentUser, passkeys, subscription, currentContext } = useCommerceStore();
  const { setIsCartOpen, totalItems } = useCart();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showStoreQR, setShowStoreQR] = useState(false);
  const [storeRequiredPrompt, setStoreRequiredPrompt] = useState<string | null>(null);
  const storeReady = hasConfiguredStore(store);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSoundEnabled(isNotificationSoundEnabled());
    const onFirstInteraction = () => {
      unlockNotificationAudio();
    };
    window.addEventListener("pointerdown", onFirstInteraction, { once: true });
    window.addEventListener("keydown", onFirstInteraction, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onFirstInteraction);
      window.removeEventListener("keydown", onFirstInteraction);
    };
  }, []);

  useEffect(() => {
    if (!showAccountMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setShowAccountMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAccountMenu(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showAccountMenu]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const storeUrl = AppUrlService.getStoreUrl(store.slug);

  const headerDisplayName =
    currentContext.context_type === "PERSONAL"
      ? (currentUser?.full_name || currentContext.display_name || "Cá nhân")
      : currentContext.display_name;

  return (
    <>
      <header className="h-16 border-b border-neutral-200 dark:border-neutral-800 bg-white/80 dark:bg-neutral-900/80 backdrop-blur-md px-2.5 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-3 sticky top-0 z-30">
        {/* Left: Mobile Menu Trigger & Context Indicator */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          <button
            onClick={() => setShowMobileDrawer(true)}
            className="lg:hidden p-1.5 sm:p-2 rounded-xl text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0"
            title="Menu điều hướng"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 min-w-0">
            <span className="font-bold text-neutral-900 dark:text-neutral-100 truncate max-w-[92px] sm:max-w-[260px]">
              {headerDisplayName}
            </span>
            <span className="hidden sm:inline text-neutral-300 dark:text-neutral-700 shrink-0">•</span>
            <span className="text-[11px] font-semibold text-[#007C73] dark:text-[#00D1C2] hidden sm:inline whitespace-nowrap">
              {currentContext.context_type === "PERSONAL" ? "👤 Cá nhân" : `🏢 Tổ chức (${currentContext.role || "Owner"})`}
            </span>
          </div>
        </div>

        {/* Action Buttons & Notifications */}
        <div className="flex items-center gap-1 sm:gap-3 shrink-0">
          {/* Quick QR button */}
          <button
            onClick={() => {
              if (!storeReady) {
                setStoreRequiredPrompt("Bạn cần tạo cửa hàng trước để lấy mã QR và đường dẫn cửa hàng.");
                return;
              }
              setShowStoreQR(true);
            }}
            className="p-1.5 sm:px-3 sm:py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-[#E6F7F4] hover:text-[#007C73] dark:hover:bg-teal-950/40 rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            title="Mã QR Cửa Hàng"
          >
            <QrCode className="w-4 h-4 text-[#00A88F]" />
            <span className="hidden sm:inline">QR Cửa Hàng</span>
          </button>

          {/* Quick Actions */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {storeReady ? (
              <Link
                href="/sell/offers?create=true"
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-white bg-[#00A88F] hover:bg-[#007C73] rounded-xl shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Tag className="w-3.5 h-3.5 shrink-0" />
                <span>+ Offer</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setStoreRequiredPrompt("Hãy tạo cửa hàng trước khi thêm sản phẩm hoặc tạo Offer bán hàng.")
                }
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-white bg-[#00A88F] hover:bg-[#007C73] rounded-xl shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Tag className="w-3.5 h-3.5 shrink-0" />
                <span>+ Offer</span>
              </button>
            )}

            <Link
              href="/buy/requests?create=true"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-100 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-xl transition-colors border border-neutral-200 dark:border-neutral-700 whitespace-nowrap shrink-0"
            >
              <FileQuestion className="w-3.5 h-3.5 text-[#00A88F]" />
              <span>+ RFQ</span>
            </Link>
          </div>

        {/* Buyer Cart Button */}
        <button
          type="button"
          onClick={() => setIsCartOpen(true)}
          className="relative p-1.5 sm:p-2 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
          title="Giỏ hàng của tôi"
        >
          <ShoppingCart className="w-4 h-4" />
          {totalItems > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00A88F] text-white text-[10px] font-black flex items-center justify-center">
              {totalItems > 99 ? "99+" : totalItems}
            </span>
          )}
        </button>

        {/* Notification Bell */}
        <div className="relative shrink-0">
          <button
            onClick={() => {
              unlockNotificationAudio();
              setShowNotifications(!showNotifications);
            }}
            className="relative p-1.5 sm:p-2 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center ring-2 ring-white dark:ring-neutral-900">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-neutral-900 rounded-2xl shadow-xl border border-neutral-200 dark:border-neutral-800 p-3 z-50 animate-in fade-in">
              <div className="flex items-center justify-between pb-2 border-b border-neutral-100 dark:border-neutral-800 gap-2">
                <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                  Thông báo ({unreadCount} mới)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    setNotificationSoundEnabled(next);
                    if (next) {
                      unlockNotificationAudio();
                      playNotificationChime();
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                    soundEnabled
                      ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                      : "bg-neutral-100 dark:bg-neutral-800 text-neutral-500"
                  }`}
                  title={soundEnabled ? "Đang bật âm thanh thông báo" : "Đang tắt âm thanh thông báo"}
                >
                  {soundEnabled ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                  <span>{soundEnabled ? "Âm thanh: Bật" : "Âm thanh: Tắt"}</span>
                </button>
              </div>

              <div className="mt-2 max-h-72 overflow-y-auto space-y-2">
                {notifications.length === 0 ? (
                  <p className="text-xs text-neutral-400 text-center py-4">Chưa có thông báo nào</p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        markNotificationRead(n.id);
                        setShowNotifications(false);
                        if (n.link) {
                          router.push(n.link);
                        }
                      }}
                      className={`p-2.5 rounded-xl text-xs transition-colors cursor-pointer ${
                        n.is_read
                          ? "bg-transparent text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                          : "bg-blue-50/80 dark:bg-blue-950/40 text-neutral-900 dark:text-neutral-100 font-medium border border-blue-100 dark:border-blue-900/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs">{n.title}</span>
                        {!n.is_read && <span className="w-1.5 h-1.5 bg-blue-600 rounded-full shrink-0" />}
                      </div>
                      <p className="mt-1 text-[11px] text-neutral-600 dark:text-neutral-400">{n.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Account Dropdown Menu (Profile, Plan & Logout) */}
        <div ref={accountMenuRef} className="relative pl-1.5 sm:pl-2 border-l border-neutral-200 dark:border-neutral-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowNotifications(false);
              setShowAccountMenu((prev) => !prev);
            }}
            aria-expanded={showAccountMenu}
            aria-haspopup="menu"
            className="flex items-center gap-1 sm:gap-2 p-0.5 sm:p-1 sm:pr-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer"
            title="Tài khoản, Gói dịch vụ & Đăng xuất"
          >
            <div className="w-8 h-8 rounded-xl bg-linear-to-tr from-[#00A88F] to-[#007C73] text-white flex items-center justify-center font-bold text-xs shadow-xs overflow-hidden shrink-0 border border-[#00A88F]/30">
              {currentUser?.avatar_url ? (
                <img
                  src={currentUser.avatar_url}
                  alt={currentUser.full_name || "Avatar"}
                  className="w-full h-full object-cover"
                />
              ) : (
                (currentUser?.full_name?.trim() ? currentUser.full_name.trim().charAt(0).toUpperCase() : "U")
              )}
            </div>
            <div className="hidden xl:block text-left">
              <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200 truncate max-w-[130px]">
                {currentUser?.full_name || "Thành viên"}
              </p>
              <p className="text-[10px] text-neutral-500 dark:text-neutral-400 font-mono">
                {subscription.plan_code} • {passkeys.length > 0 ? "Passkey" : "OTP"}
              </p>
            </div>
            <ChevronDown
              className={`hidden sm:block w-3.5 h-3.5 text-neutral-400 transition-transform duration-150 ${
                showAccountMenu ? "rotate-180" : ""
              }`}
            />
          </button>

          {showAccountMenu && (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-60 bg-white dark:bg-neutral-900 rounded-2xl shadow-xl border border-neutral-200 dark:border-neutral-800 p-2 z-50 animate-in fade-in space-y-1"
            >
              {/* User Summary */}
              <div className="px-2.5 py-2 border-b border-neutral-100 dark:border-neutral-800">
                <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                  {currentUser?.full_name || "Thành viên"}
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                  {passkeys.length > 0 ? "🔑 Passkey đang bật" : "📱 Xác thực SĐT / OTP"}
                </p>
              </div>

              {/* Subscription & Billing */}
              <Link
                href="/settings/billing"
                role="menuitem"
                onClick={() => setShowAccountMenu(false)}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <CreditCard className="w-3.5 h-3.5 text-[#00A88F]" />
                  <span>Gói dịch vụ & Hạn mức</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#007C73] dark:text-[#00D1C2] text-[10px] font-black">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {subscription.plan_code}
                </span>
              </Link>

              {/* Account & Settings */}
              <Link
                href="/settings"
                role="menuitem"
                onClick={() => setShowAccountMenu(false)}
                className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              >
                <Settings className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400" />
                <span>Tài khoản & Cài đặt</span>
              </Link>

              <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

              {/* Logout */}
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  setShowAccountMenu(false);
                  try {
                    await fetch("/api/auth/logout", { method: "POST" });
                  } catch {
                    // ignore network errors on logout
                  }
                  clearSharedAuthState();
                  window.location.href = "/login";
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Đăng xuất</span>
              </button>
            </div>
          )}
        </div>
      </div>
      </header>

      {/* Mobile Drawer */}
      <MobileDashboardDrawer
        isOpen={showMobileDrawer}
        onClose={() => setShowMobileDrawer(false)}
      />

      {/* Store QR Modal */}
      <QRModal
        isOpen={showStoreQR}
        onClose={() => setShowStoreQR(false)}
        url={storeUrl}
        title="Mã QR Cửa Hàng"
        subtitle={`Quét để mở trực tiếp ${store.store_name}`}
      />

      {/* Store Required Modal */}
      <StoreRequiredModal
        isOpen={Boolean(storeRequiredPrompt)}
        onClose={() => setStoreRequiredPrompt(null)}
        description={storeRequiredPrompt || undefined}
      />
    </>
  );
}
