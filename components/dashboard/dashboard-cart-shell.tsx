"use client";

import React from "react";
import { useCommerceStore } from "@/lib/db/store";
import { CartProvider, CartDrawer } from "@/components/storefront/cart-drawer";

export function DashboardCartShell({ children }: { children: React.ReactNode }) {
  const { currentUser, store } = useCommerceStore();

  return (
    <CartProvider
      storeSlug={store.slug || ""}
      storeName={store.store_name || ""}
      userId={currentUser?.id || null}
    >
      {children}
      <CartDrawer storeSlug={store.slug || ""} />
    </CartProvider>
  );
}
