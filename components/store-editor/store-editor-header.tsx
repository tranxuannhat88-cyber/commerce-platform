"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Monitor, Tablet, Smartphone, Share2, ExternalLink, Copy, Check } from "lucide-react";
import { PreviewDevice } from "./types";

interface StoreEditorHeaderProps {
  previewDevice: PreviewDevice;
  onDeviceChange: (device: PreviewDevice) => void;
  onShare: () => void;
  publicStoreUrl: string;
  hasStore?: boolean;
  onRequireStore?: (message: string) => void;
}

export function StoreEditorHeader({
  previewDevice,
  onDeviceChange,
  onShare,
  publicStoreUrl,
  hasStore = true,
  onRequireStore,
}: StoreEditorHeaderProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyLink = () => {
    if (!hasStore) {
      onRequireStore?.("Bạn cần tạo cửa hàng trước để sao chép đường dẫn cửa hàng.");
      return;
    }
    if (publicStoreUrl) {
      navigator.clipboard.writeText(publicStoreUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-2">
      {/* Left Title & Subtitle */}
      <div className="min-w-0 shrink-0">
        <h1 className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-neutral-100 tracking-tight whitespace-nowrap">
          Cửa hàng của tôi
        </h1>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 whitespace-nowrap">
          Xem trước giao diện cửa hàng công khai.
        </p>
      </div>

      {/* Center Device Switcher */}
      <div className="flex items-center gap-1 p-1 rounded-2xl bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200/80 dark:border-neutral-700/60 self-start xl:self-center shadow-2xs shrink-0">
        <button
          type="button"
          onClick={() => onDeviceChange("DESKTOP")}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
            previewDevice === "DESKTOP"
              ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-xs border border-neutral-200/60 dark:border-neutral-700"
              : "text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
          }`}
        >
          <Monitor className="w-3.5 h-3.5 text-[#00B894] shrink-0" />
          <span>Máy tính</span>
        </button>

        <button
          type="button"
          onClick={() => onDeviceChange("TABLET")}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
            previewDevice === "TABLET"
              ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-xs border border-neutral-200/60 dark:border-neutral-700"
              : "text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
          }`}
        >
          <Tablet className="w-3.5 h-3.5 text-[#00B894] shrink-0" />
          <span>Máy tính bảng</span>
        </button>

        <button
          type="button"
          onClick={() => onDeviceChange("MOBILE")}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
            previewDevice === "MOBILE"
              ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-xs border border-neutral-200/60 dark:border-neutral-700"
              : "text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
          }`}
        >
          <Smartphone className="w-3.5 h-3.5 text-[#00B894] shrink-0" />
          <span>Di động</span>
        </button>
      </div>

      {/* Right Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors shadow-2xs cursor-pointer whitespace-nowrap shrink-0"
          title="Sao chép liên kết cửa hàng"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="text-emerald-600">Đã sao chép</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
              <span>Sao chép link</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            if (!hasStore) {
              onRequireStore?.("Bạn cần tạo cửa hàng trước để chia sẻ mã QR và liên kết cửa hàng.");
              return;
            }
            onShare();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors shadow-2xs cursor-pointer whitespace-nowrap shrink-0"
        >
          <Share2 className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          <span>Chia sẻ</span>
        </button>

        {hasStore ? (
          <Link
            href={publicStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#00B894] hover:bg-[#00a884] text-white transition-all shadow-xs whitespace-nowrap shrink-0"
          >
            <span>Mở trang công khai</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() =>
              onRequireStore?.("Bạn cần tạo cửa hàng trước để mở trang cửa hàng công khai.")
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#00B894] hover:bg-[#00a884] text-white transition-all shadow-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Mở trang công khai</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
}