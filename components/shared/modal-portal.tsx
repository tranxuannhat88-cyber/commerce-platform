"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders modal overlays directly under `document.body` so they are never
 * clipped or overlapped by parent stacking contexts (sidebar, sticky header,
 * overflow-hidden banners, or transform/animate-in wrappers).
 */
export function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
