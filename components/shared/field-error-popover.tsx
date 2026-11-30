"use client";

import { AlertCircle, X } from "lucide-react";

interface FieldErrorPopoverProps {
  message?: string | null;
  onDismiss?: () => void;
}

/**
 * Floating inline validation popover anchored above an errored form field.
 * Pair with `scrollAndFocusField(el)` and `.animate-field-shake` for crisp focus feedback.
 */
export function FieldErrorPopover({ message, onDismiss }: FieldErrorPopoverProps) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="absolute left-0 bottom-full mb-2 z-40 max-w-sm animate-in fade-in"
    >
      <div className="relative flex items-start gap-2 px-3 py-2 rounded-xl bg-red-600 dark:bg-red-700 text-white text-[11px] font-semibold leading-snug shadow-lg shadow-red-950/30 border border-red-500/80">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-100" />
        <span className="flex-1">{message}</span>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Đóng thông báo lỗi"
            className="text-red-100 hover:text-white p-0.5 -mr-1 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
        {/* Downward pointer arrow */}
        <span
          aria-hidden="true"
          className="absolute left-5 -bottom-1.5 w-3 h-3 rotate-45 bg-red-600 dark:bg-red-700 border-r border-b border-red-500/80"
        />
      </div>
    </div>
  );
}

/**
 * Smoothly scrolls an errored input into the center of the viewport and focuses it.
 */
export function scrollAndFocusField(el: HTMLElement | null) {
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => {
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }, 180);
}
