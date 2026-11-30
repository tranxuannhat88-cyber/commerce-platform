"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Phone,
  ShieldCheck,
  Store,
  UserPlus,
} from "lucide-react";
import { PhoneNormalizationService } from "@/lib/auth/phone";
import { clearSharedAuthState } from "@/lib/db/store";

type AuthTab = "LOGIN" | "REGISTER" | "RESET";

function LoginFormContent() {
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next");
  const hasExplicitNext = Boolean(rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//"));
  const safeNext = hasExplicitNext ? (rawNext as string) : "/";
  const initialMode = searchParams.get("mode")?.toLowerCase();

  const [tab, setTab] = useState<AuthTab>(
    initialMode === "register" ? "REGISTER" : initialMode === "reset" ? "RESET" : "LOGIN"
  );
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const switchTab = (nextTab: AuthTab) => {
    setTab(nextTab);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!PhoneNormalizationService.isValidPhone(phone)) {
      setErrorMessage("Số điện thoại không hợp lệ. Vui lòng nhập số điện thoại Việt Nam hoặc E.164 hợp lệ.");
      return;
    }

    setIsLoading(true);
    try {
      if (tab === "LOGIN") {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, password }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          setErrorMessage(data?.error || "Đăng nhập thất bại.");
          return;
        }
        window.location.href = safeNext;
        return;
      }

      if (tab === "REGISTER") {
        if (password.length < 6) {
          setErrorMessage("Mật khẩu phải có ít nhất 6 ký tự.");
          return;
        }
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone,
            password,
            full_name: fullName.trim() || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          setErrorMessage(data?.error || "Đăng ký thất bại.");
          return;
        }
        clearSharedAuthState();
        window.location.href = safeNext;
        return;
      }

      if (tab === "RESET") {
        if (!resetCode.trim()) {
          setErrorMessage("Vui lòng nhập mã đặt lại mật khẩu do Admin cung cấp.");
          return;
        }
        if (newPassword.length < 6) {
          setErrorMessage("Mật khẩu mới phải có ít nhất 6 ký tự.");
          return;
        }
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone,
            reset_code: resetCode.trim(),
            new_password: newPassword,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          setErrorMessage(data?.error || "Không thể đặt lại mật khẩu.");
          return;
        }
        clearSharedAuthState();
        setTab("LOGIN");
        setPassword("");
        setResetCode("");
        setNewPassword("");
        setSuccessMessage(data?.message || "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.");
      }
    } catch {
      setErrorMessage("Không thể kết nối máy chủ xác thực. Vui lòng thử lại.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-4">
      <div className="w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xl p-6 sm:p-8 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#00A88F] text-white shadow-lg shadow-[#00A88F]/20">
            <Store className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-black text-neutral-900 dark:text-neutral-100">
            HINEX Commerce Platform
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Đăng nhập hoặc tạo tài khoản bằng Số điện thoại & Mật khẩu để mua hàng hoặc quản lý cửa hàng
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-neutral-100 dark:bg-neutral-800 text-xs font-bold">
          <button
            type="button"
            onClick={() => switchTab("LOGIN")}
            className={`py-2 px-2 rounded-xl transition-all cursor-pointer ${
              tab === "LOGIN"
                ? "bg-white dark:bg-neutral-900 text-[#00A88F] dark:text-[#00D1C2] shadow-xs"
                : "text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchTab("REGISTER")}
            className={`py-2 px-2 rounded-xl transition-all cursor-pointer ${
              tab === "REGISTER"
                ? "bg-white dark:bg-neutral-900 text-[#00A88F] dark:text-[#00D1C2] shadow-xs"
                : "text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
            }`}
          >
            Đăng ký
          </button>
          <button
            type="button"
            onClick={() => switchTab("RESET")}
            className={`py-2 px-2 rounded-xl transition-all cursor-pointer ${
              tab === "RESET"
                ? "bg-white dark:bg-neutral-900 text-[#00A88F] dark:text-[#00D1C2] shadow-xs"
                : "text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
            }`}
          >
            Đặt lại MK
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === "REGISTER" && (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                Họ và tên / Tên hiển thị
              </label>
              <input
                type="text"
                placeholder="Nhập họ và tên của bạn"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-[#00A88F] dark:focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/30 outline-none transition-colors"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-[#00A88F]" />
              <span>Số điện thoại *</span>
            </label>
            <input
              type="tel"
              required
              placeholder="Nhập số điện thoại"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-sm font-mono text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-[#00A88F] dark:focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/30 outline-none transition-colors"
            />
          </div>

          {tab !== "RESET" ? (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#00A88F]" />
                <span>Mật khẩu *</span>
              </label>
              <input
                type="password"
                required
                minLength={6}
                placeholder={tab === "LOGIN" ? "Nhập mật khẩu" : "Nhập mật khẩu (tối thiểu 6 ký tự)"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-[#00A88F] dark:focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/30 outline-none transition-colors"
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                  <span>Mã đặt lại mật khẩu (do Admin cấp) *</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nhập mã đặt lại mật khẩu"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-sm font-mono uppercase text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-[#00A88F] dark:focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/30 outline-none transition-colors"
                />
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Mã dùng 1 lần, có hiệu lực 15 phút sau khi Admin xác minh trực tiếp.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#00A88F]" />
                  <span>Mật khẩu mới *</span>
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Nhập mật khẩu mới (tối thiểu 6 ký tự)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-950/70 border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-[#00A88F] dark:focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/30 outline-none transition-colors"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 rounded-2xl bg-[#00A88F] hover:bg-[#007C73] text-white font-bold text-sm shadow-lg shadow-[#00A88F]/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : tab === "REGISTER" ? (
              <UserPlus className="w-4 h-4" />
            ) : tab === "RESET" ? (
              <KeyRound className="w-4 h-4" />
            ) : (
              <ArrowRight className="w-4 h-4" />
            )}
            <span>
              {tab === "LOGIN"
                ? "Đăng nhập"
                : tab === "REGISTER"
                ? "Đăng ký tài khoản"
                : "Xác nhận đặt lại mật khẩu"}
            </span>
          </button>
        </form>

        <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Phiên cookie HttpOnly bảo mật</span>
          </span>
          <Link href="/lookup" className="text-[#00A88F] dark:text-[#00D1C2] hover:underline font-semibold">
            Tra cứu đơn công khai ↗
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-neutral-950 text-xs text-neutral-500">
          Đang tải trang đăng nhập...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
