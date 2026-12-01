"use client";

import React from "react";
import Link from "next/link";
import { Store as StoreIcon, ArrowRight, X } from "lucide-react";
import type { Store } from "@/types";
import { ModalPortal } from "@/components/shared/modal-portal";

export function hasConfiguredStore(store?: Partial<Store> | null): boolean {
  if (!store) return false;
  if (store.id === "store_actor_empty") return false;
  const slug = String(store.slug || "").trim().toLowerCase();
  return Boolean(slug && slug !== "auto");
}

interface StoreRequiredNoticeProps {
  title?: string;
  description?: string;
  ctaLabel?: string;
  className?: string;
}

export function StoreRequiredNotice({
  title = "Bạn chưa thiết lập cửa hàng",
  description = "Hãy tạo cửa hàng trước để bắt đầu sử dụng tính năng này.",
  ctaLabel = "Tạo cửa hàng ngay",
  className = "",
}: StoreRequiredNoticeProps) {
  return (
    <div
      className={`min-h-[420px] flex flex-col items-center justify-center p-6 sm:p-10 text-center rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs ${className}`}
    >
      <div className="w-20 h-20 rounded-3xl bg-[#00A88F]/10 border border-[#00A88F]/20 flex items-center justify-center text-[#00A88F] mb-5">
        <StoreIcon className="w-10 h-10" />
      </div>
      <h2 className="text-2xl sm:text-3xl font-extrabold text-neutral-900 dark:text-neutral-100">
        {title}
      </h2>
      <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-lg mt-3 mb-7">
        {description}
      </p>
      <Link
        href="/store-settings"
        className="inline-flex items-center gap-2 px-7 py-3.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-base font-bold transition-all shadow-md"
      >
        <span>{ctaLabel}</span>
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}

interface StoreRequiredModalProps {
  isOpen: boolean;
  onClose: () => void;
  description?: string;
}

export function StoreRequiredModal({
  isOpen,
  onClose,
  description = "Bạn cần tạo cửa hàng trước khi tạo Offer hoặc lấy mã QR cửa hàng.",
}: StoreRequiredModalProps) {
  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[1000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        onClick={onClose}
      >
        <div
          className="relative w-full max-w-md rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-7 text-center shadow-2xl space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="absolute top-4 right-4 p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="w-16 h-16 rounded-2xl bg-[#00A88F]/10 border border-[#00A88F]/20 flex items-center justify-center text-[#00A88F] mx-auto">
            <StoreIcon className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <h3 className="text-xl font-extrabold text-neutral-900 dark:text-neutral-100">
              Bạn chưa thiết lập cửa hàng
            </h3>
            <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {description}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-bold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              Để sau
            </button>
            <Link
              href="/store-settings"
              onClick={onClose}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-sm font-bold shadow-md transition-all"
            >
              <span>Tạo cửa hàng ngay</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
