"use client";

import { useState, createContext, useContext, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ShoppingCart,
  X,
  Plus,
  Minus,
  Trash2,
  ArrowRight,
  Store as StoreIcon,
  UserPlus,
  LogIn,
  AlertCircle,
} from "lucide-react";
import { Offer, OfferVariant } from "@/types";
import { formatVND } from "@/lib/utils";
import { ProductAvailabilityService } from "@/lib/inventory/availability";
import { mergeCartItems } from "@/lib/client/buyer-cart-storage";

export interface CartItem {
  offer: Offer;
  variant?: OfferVariant;
  quantity: number;
  store_id?: string;
  store_slug?: string;
  store_name?: string;
}

export interface CartStoreGroup {
  store_id: string;
  store_slug: string;
  store_name: string;
  items: CartItem[];
}

export interface SwitchCartConflict {
  existingItems: CartItem[];
  incomingItems: CartItem[];
}

export interface CartAuthPrompt {
  mode: "BUY_NOW" | "ADD_TO_CART";
  title: string;
  message: string;
  loginHref: string;
  registerHref: string;
}

export function cartLineKey(storeSlug: string, offerId: string, variantId?: string): string {
  return `${storeSlug}::${offerId}::${variantId || ""}`;
}

export function checkoutSelectedStorageKey(storeSlug: string): string {
  return `hinex_checkout_selected:${storeSlug}`;
}

export function isCartItemPurchasable(item: CartItem) {
  if (item.variant) {
    return ProductAvailabilityService.isPurchasable(
      {
        ...item.offer,
        inventory_tracking: item.variant.inventory_tracking ?? item.offer.inventory_tracking,
        availability_status: item.variant.availability_status ?? item.offer.availability_status,
        available_quantity: item.variant.available_quantity ?? item.offer.available_quantity,
      },
      item.quantity
    );
  }
  return ProductAvailabilityService.isPurchasable(item.offer, item.quantity);
}

function CartItemQuantityInput({
  quantity,
  itemName,
  onCommit,
}: {
  quantity: number;
  itemName: string;
  onCommit: (nextQty: number) => void;
}) {
  const [draft, setDraft] = useState<string>(String(quantity));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(quantity));
    }
  }, [quantity, focused]);

  return (
    <input
      type="number"
      min={1}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const val = e.target.value;
        setDraft(val);
        const parsed = parseInt(val, 10);
        if (Number.isSafeInteger(parsed) && parsed >= 1 && String(parsed) === val.trim()) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = parseInt(draft, 10);
        if (Number.isSafeInteger(parsed) && parsed >= 1) {
          onCommit(parsed);
          setDraft(String(parsed));
        } else {
          setDraft(String(quantity));
        }
      }}
      aria-label={`Số lượng ${itemName}`}
      className="w-9 text-center text-xs font-bold bg-transparent border-0 focus:ring-0 p-0 text-neutral-900 dark:text-neutral-100"
    />
  );
}

interface CartContextType {
  cart: CartItem[];
  cartGroups: CartStoreGroup[];
  selectedKeys: string[];
  addToCart: (offer: Offer, variant?: OfferVariant, quantity?: number, explicitStoreName?: string) => void;
  removeFromCart: (offerId: string, variantId?: string, targetStoreSlug?: string) => void;
  updateQuantity: (offerId: string, variantId: string | undefined, qty: number, targetStoreSlug?: string) => void;
  replaceCart: (items: CartItem[], targetStoreSlug?: string) => void;
  removeOrderedItems: (orderedItems: CartItem[], targetStoreSlug?: string) => Promise<void>;
  clearCart: (targetStoreSlug?: string) => Promise<void>;
  toggleItemSelection: (key: string) => void;
  toggleStoreSelection: (storeSlug: string) => void;
  requireAuthForAction: (
    mode: "BUY_NOW" | "ADD_TO_CART",
    targetUrl: string,
    onAuthed?: () => void
  ) => Promise<boolean>;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  totalItems: number;
  subtotal: number;
  hasOutOfStockItems: boolean;
  pendingSwitchConflict: SwitchCartConflict | null;
  resolveSwitchConflict: (mode: "MERGE" | "REPLACE") => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

function buildCartGroupsFromApi(
  rawGroups: Array<{ store_id?: string; store_slug?: string; store_name?: string; items?: CartItem[] }>
): CartStoreGroup[] {
  const out: CartStoreGroup[] = [];
  for (const g of rawGroups) {
    const slug = (g.store_slug || "").trim();
    const sid = (g.store_id || slug).trim();
    const sname = (g.store_name || slug || "Cửa hàng").trim();
    const items = Array.isArray(g.items)
      ? g.items.map((it) => ({
          ...it,
          store_id: sid,
          store_slug: slug,
          store_name: sname,
        }))
      : [];
    if (items.length > 0 && slug) {
      out.push({ store_id: sid, store_slug: slug, store_name: sname, items });
    }
  }
  return out;
}

export function CartProvider({
  children,
  storeSlug: propStoreSlug,
  storeName: propStoreName,
  userId,
  scopeToStoreOnly = false,
}: {
  children: React.ReactNode;
  storeSlug?: string;
  storeName?: string;
  userId?: string | null;
  scopeToStoreOnly?: boolean;
}) {
  const params = useParams();
  const effectiveSlug = (propStoreSlug || (params?.store_slug as string) || "default").trim() || "default";
  const [cartGroups, setCartGroups] = useState<CartStoreGroup[]>([]);
  const cartGroupsRef = useRef<CartStoreGroup[]>([]);
  const persistSeqRef = useRef<Record<string, number>>({});
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(userId ?? null);
  const [authReady, setAuthReady] = useState<boolean>(userId !== undefined);
  const [pendingSwitchConflict, setPendingSwitchConflict] = useState<SwitchCartConflict | null>(null);
  const [authPrompt, setAuthPrompt] = useState<CartAuthPrompt | null>(null);
  const authCheckPromiseRef = useRef<Promise<string | null> | null>(null);

  const commitCartGroups = (
    nextOrUpdater: CartStoreGroup[] | ((prev: CartStoreGroup[]) => CartStoreGroup[])
  ): CartStoreGroup[] => {
    const next =
      typeof nextOrUpdater === "function"
        ? nextOrUpdater(cartGroupsRef.current)
        : nextOrUpdater;
    cartGroupsRef.current = next;
    setCartGroups(next);
    return next;
  };

  useEffect(() => {
    if (userId !== undefined) {
      const nextUid = userId ?? null;
      setResolvedUserId(nextUid);
      setAuthReady(true);
      authCheckPromiseRef.current = Promise.resolve(nextUid);
      return;
    }
    let active = true;
    const checkPromise = fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const uid = data?.success && data?.user?.id ? String(data.user.id) : null;
        if (active) setResolvedUserId(uid);
        return uid;
      })
      .catch(() => {
        if (active) setResolvedUserId(null);
        return null;
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    authCheckPromiseRef.current = checkPromise;
    return () => {
      active = false;
    };
  }, [userId]);

  const applyInitialSelection = (groups: CartStoreGroup[]) => {
    setSelectedKeys((prev) => {
      const allKeys = groups.flatMap((g) =>
        g.items.map((it) => cartLineKey(g.store_slug, it.offer.id, it.variant?.id))
      );
      if (prev.length > 0) {
        const validSet = new Set(allKeys);
        const kept = prev.filter((k) => validSet.has(k));
        if (kept.length > 0) return kept;
      }
      const currentGroup = groups.find(
        (g) => g.store_slug === effectiveSlug || g.store_id === effectiveSlug
      );
      if (currentGroup && currentGroup.items.length > 0) {
        return currentGroup.items.map((it) =>
          cartLineKey(currentGroup.store_slug, it.offer.id, it.variant?.id)
        );
      }
      return allKeys;
    });
  };

  useEffect(() => {
    if (!authReady || typeof window === "undefined") return;
    if (!effectiveSlug || effectiveSlug === "auto" || effectiveSlug === "default") return;

    if (!resolvedUserId) {
      commitCartGroups([]);
      setSelectedKeys([]);
      setPendingSwitchConflict(null);
      return;
    }

    let active = true;
    const syncFromServer = async () => {
      try {
        const url = new URL(window.location.href);
        const pendingOffer = url.searchParams.get("pending_add_offer");
        const pendingVariant = url.searchParams.get("pending_add_variant") || undefined;
        const pendingQtyRaw = Number(url.searchParams.get("pending_add_qty") || "1");
        const pendingQty = Number.isSafeInteger(pendingQtyRaw) && pendingQtyRaw > 0 ? pendingQtyRaw : 1;

        if (pendingOffer) {
          url.searchParams.delete("pending_add_offer");
          url.searchParams.delete("pending_add_variant");
          url.searchParams.delete("pending_add_qty");
          window.history.replaceState({}, "", url.pathname + url.search);

          await fetch("/api/buyer/cart", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({
              store_slug: effectiveSlug,
              mode: "ADD",
              item: { offer_id: pendingOffer, variant_id: pendingVariant, quantity: pendingQty },
            }),
          }).catch(() => null);
        }

        if (!scopeToStoreOnly) {
          const res = await fetch(`/api/buyer/cart?all=true`, {
            cache: "no-store",
            credentials: "same-origin",
          });
          const data = await res.json().catch(() => null);
          if (active && res.ok && data?.success && Array.isArray(data.groups)) {
            const groups = buildCartGroupsFromApi(data.groups);
            commitCartGroups(groups);
            if (pendingOffer) {
              setSelectedKeys((prev) => {
                const addedKey = cartLineKey(effectiveSlug, pendingOffer, pendingVariant);
                return prev.includes(addedKey) ? prev : [...prev, addedKey];
              });
              setIsCartOpen(true);
            } else {
              applyInitialSelection(groups);
            }
            return;
          }
        }

        const res = await fetch(`/api/buyer/cart?store_slug=${encodeURIComponent(effectiveSlug)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = await res.json().catch(() => null);
        if (active && res.ok && data?.success && Array.isArray(data.items)) {
          const groups = buildCartGroupsFromApi([
            {
              store_id: data.store_id,
              store_slug: data.store_slug || effectiveSlug,
              store_name: data.store_name || propStoreName || effectiveSlug,
              items: data.items,
            },
          ]);
          commitCartGroups(groups);
          if (pendingOffer) {
            setSelectedKeys((prev) => {
              const addedKey = cartLineKey(effectiveSlug, pendingOffer, pendingVariant);
              return prev.includes(addedKey) ? prev : [...prev, addedKey];
            });
            setIsCartOpen(true);
          } else {
            applyInitialSelection(groups);
          }
        }
      } catch {
        // ignore transient fetch errors
      }
    };
    void syncFromServer();
    return () => {
      active = false;
    };
  }, [authReady, resolvedUserId, effectiveSlug, scopeToStoreOnly]);

  const persistStoreGroup = async (
    targetStoreSlug: string,
    nextItems: CartItem[],
    explicitUserId?: string | null
  ) => {
    const uid = explicitUserId ?? resolvedUserId;
    if (!uid || !targetStoreSlug || targetStoreSlug === "auto" || targetStoreSlug === "default") {
      return;
    }
    const seq = (persistSeqRef.current[targetStoreSlug] || 0) + 1;
    persistSeqRef.current[targetStoreSlug] = seq;
    try {
      if (nextItems.length === 0) {
        await fetch(`/api/buyer/cart?store_slug=${encodeURIComponent(targetStoreSlug)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        return;
      }
      const res = await fetch("/api/buyer/cart", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          store_slug: targetStoreSlug,
          items: nextItems.map((it) => ({
            offer_id: it.offer.id,
            variant_id: it.variant?.id,
            quantity: it.quantity,
          })),
        }),
      });
      if (persistSeqRef.current[targetStoreSlug] !== seq) {
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.items)) {
        const hydrated = buildCartGroupsFromApi([
          {
            store_id: data.store_id,
            store_slug: data.store_slug || targetStoreSlug,
            store_name: data.store_name || propStoreName || targetStoreSlug,
            items: data.items,
          },
        ])[0];
        commitCartGroups((prev) => {
          if (!hydrated) {
            return prev.filter((g) => g.store_slug !== targetStoreSlug);
          }
          const exists = prev.some((g) => g.store_slug === hydrated.store_slug || g.store_id === hydrated.store_id);
          return exists
            ? prev.map((g) =>
                g.store_slug === hydrated.store_slug || g.store_id === hydrated.store_id ? hydrated : g
              )
            : [hydrated, ...prev];
        });
      }
    } catch {
      // ignore
    }
  };

  const openAuthPrompt = (mode: "BUY_NOW" | "ADD_TO_CART", nextUrl: string) => {
    const safeNext = nextUrl && nextUrl.startsWith("/") ? nextUrl : "/";
    setAuthPrompt({
      mode,
      title: mode === "BUY_NOW" ? "Bạn cần tài khoản để mua hàng" : "Bạn cần tài khoản để thêm vào giỏ hàng",
      message:
        mode === "BUY_NOW"
          ? "Vui lòng tạo tài khoản mới hoặc đăng nhập để tiếp tục mua hàng và theo dõi đơn hàng."
          : "Vui lòng tạo tài khoản mới hoặc đăng nhập để lưu sản phẩm vào giỏ hàng của bạn.",
      loginHref: `/login?next=${encodeURIComponent(safeNext)}`,
      registerHref: `/register?next=${encodeURIComponent(safeNext)}`,
    });
  };

  const ensureAuthenticated = async (): Promise<string | null> => {
    let uid = resolvedUserId;
    if (!authReady && !uid && authCheckPromiseRef.current) {
      uid = await authCheckPromiseRef.current;
    }
    return uid;
  };

  const requireAuthForAction = async (
    mode: "BUY_NOW" | "ADD_TO_CART",
    targetUrl: string,
    onAuthed?: () => void
  ): Promise<boolean> => {
    const uid = await ensureAuthenticated();
    if (!uid) {
      openAuthPrompt(mode, targetUrl);
      return false;
    }
    onAuthed?.();
    return true;
  };

  const resolveSwitchConflict = (mode: "MERGE" | "REPLACE") => {
    if (!pendingSwitchConflict) return;
    const next =
      mode === "MERGE"
        ? mergeCartItems(pendingSwitchConflict.existingItems, pendingSwitchConflict.incomingItems)
        : pendingSwitchConflict.incomingItems;
    replaceCart(next, effectiveSlug);
    setPendingSwitchConflict(null);
    void persistStoreGroup(effectiveSlug, next);
  };

  const replaceCart = (items: CartItem[], targetStoreSlug?: string) => {
    const targetSlug = (targetStoreSlug || effectiveSlug).trim();
    commitCartGroups((prev) => {
      if (items.length === 0) {
        return prev.filter((g) => g.store_slug !== targetSlug && g.store_id !== targetSlug);
      }
      const existing = prev.find((g) => g.store_slug === targetSlug || g.store_id === targetSlug);
      const nextGroup: CartStoreGroup = {
        store_id: existing?.store_id || items[0]?.offer?.store_id || targetSlug,
        store_slug: existing?.store_slug || targetSlug,
        store_name: existing?.store_name || propStoreName || targetSlug,
        items: items.map((it) => ({
          ...it,
          store_slug: existing?.store_slug || targetSlug,
          store_name: existing?.store_name || propStoreName || targetSlug,
        })),
      };
      return existing
        ? prev.map((g) => (g.store_slug === nextGroup.store_slug ? nextGroup : g))
        : [nextGroup, ...prev];
    });
  };

  const addToCart = async (
    offer: Offer,
    variant?: OfferVariant,
    quantity: number = 1,
    explicitStoreName?: string
  ) => {
    const uid = await ensureAuthenticated();
    const targetSlug = (offer.store_slug || effectiveSlug).trim();
    if (!uid) {
      if (typeof window !== "undefined") {
        const basePath =
          window.location.pathname && window.location.pathname !== "/"
            ? window.location.pathname.startsWith("/s/")
              ? window.location.pathname
              : targetSlug && targetSlug !== "auto" && targetSlug !== "default"
              ? `/s/${targetSlug}`
              : window.location.pathname
            : `/s/${targetSlug}`;
        const nextUrl = `${basePath}?pending_add_offer=${encodeURIComponent(offer.id)}&pending_add_qty=${quantity}${
          variant?.id ? `&pending_add_variant=${encodeURIComponent(variant.id)}` : ""
        }`;
        openAuthPrompt("ADD_TO_CART", nextUrl);
      }
      return;
    }

    const storeLabel = explicitStoreName || propStoreName || targetSlug;
    const itemKey = cartLineKey(targetSlug, offer.id, variant?.id);

    const prev = cartGroupsRef.current;
    const existingGroupIdx = prev.findIndex(
      (g) => g.store_slug === targetSlug || (offer.store_id && g.store_id === offer.store_id)
    );
    let nextStoreItems: CartItem[] = [];
    let updatedGroups: CartStoreGroup[];
    if (existingGroupIdx >= 0) {
      const group = prev[existingGroupIdx];
      const prevItems = group.items;
      const existingIdx = prevItems.findIndex(
        (it) => it.offer.id === offer.id && (variant ? it.variant?.id === variant.id : !it.variant)
      );
      nextStoreItems =
        existingIdx >= 0
          ? prevItems.map((it, idx) =>
              idx === existingIdx ? { ...it, quantity: it.quantity + quantity } : it
            )
          : [
              ...prevItems,
              {
                offer,
                variant,
                quantity,
                store_id: group.store_id,
                store_slug: group.store_slug,
                store_name: group.store_name || storeLabel,
              },
            ];
      updatedGroups = prev.map((g, idx) =>
        idx === existingGroupIdx ? { ...g, store_name: storeLabel || g.store_name, items: nextStoreItems } : g
      );
    } else {
      nextStoreItems = [
        {
          offer,
          variant,
          quantity,
          store_id: offer.store_id || targetSlug,
          store_slug: targetSlug,
          store_name: storeLabel,
        },
      ];
      updatedGroups = [
        {
          store_id: offer.store_id || targetSlug,
          store_slug: targetSlug,
          store_name: storeLabel,
          items: nextStoreItems,
        },
        ...prev,
      ];
    }
    commitCartGroups(updatedGroups);
    setSelectedKeys((prevKeys) => (prevKeys.includes(itemKey) ? prevKeys : [...prevKeys, itemKey]));
    setIsCartOpen(true);
    void persistStoreGroup(targetSlug, nextStoreItems, uid);
  };

  const findTargetGroupSlug = (offerId: string, variantId?: string, explicitSlug?: string) => {
    if (explicitSlug) return explicitSlug;
    const found = cartGroupsRef.current.find((g) =>
      g.items.some((it) => it.offer.id === offerId && (variantId ? it.variant?.id === variantId : !it.variant))
    );
    return found?.store_slug || effectiveSlug;
  };

  const removeFromCart = (offerId: string, variantId?: string, explicitStoreSlug?: string) => {
    const targetSlug = findTargetGroupSlug(offerId, variantId, explicitStoreSlug);
    const keyToRemove = cartLineKey(targetSlug, offerId, variantId);
    setSelectedKeys((prev) => prev.filter((k) => k !== keyToRemove));
    let nextStoreItems: CartItem[] = [];
    const nextGroups = cartGroupsRef.current
      .map((g) => {
        if (g.store_slug !== targetSlug) return g;
        nextStoreItems = g.items.filter(
          (it) => !(it.offer.id === offerId && (variantId ? it.variant?.id === variantId : !it.variant))
        );
        return { ...g, items: nextStoreItems };
      })
      .filter((g) => g.items.length > 0);
    commitCartGroups(nextGroups);
    void persistStoreGroup(targetSlug, nextStoreItems);
  };

  const updateQuantity = (
    offerId: string,
    variantId: string | undefined,
    qty: number,
    explicitStoreSlug?: string
  ) => {
    if (qty <= 0) {
      removeFromCart(offerId, variantId, explicitStoreSlug);
      return;
    }
    const targetSlug = findTargetGroupSlug(offerId, variantId, explicitStoreSlug);
    let nextStoreItems: CartItem[] = [];
    const nextGroups = cartGroupsRef.current.map((g) => {
      if (g.store_slug !== targetSlug) return g;
      nextStoreItems = g.items.map((it) => {
        if (it.offer.id === offerId && (variantId ? it.variant?.id === variantId : !it.variant)) {
          return { ...it, quantity: qty };
        }
        return it;
      });
      return { ...g, items: nextStoreItems };
    });
    commitCartGroups(nextGroups);
    void persistStoreGroup(targetSlug, nextStoreItems);
  };

  const removeOrderedItems = async (orderedItems: CartItem[], explicitStoreSlug?: string): Promise<void> => {
    const targetSlug = (explicitStoreSlug || effectiveSlug).trim();
    const orderedSet = new Set(
      orderedItems.map((it) => `${it.offer.id}::${it.variant?.id || ""}`)
    );
    setSelectedKeys((prev) =>
      prev.filter((k) => {
        const prefix = `${targetSlug}::`;
        if (!k.startsWith(prefix)) return true;
        return !orderedSet.has(k.slice(prefix.length));
      })
    );
    let nextStoreItems: CartItem[] = [];
    const nextGroups = cartGroupsRef.current
      .map((g) => {
        if (g.store_slug !== targetSlug && g.store_id !== targetSlug) return g;
        nextStoreItems = g.items.filter(
          (it) => !orderedSet.has(`${it.offer.id}::${it.variant?.id || ""}`)
        );
        return { ...g, items: nextStoreItems };
      })
      .filter((g) => g.items.length > 0);
    commitCartGroups(nextGroups);
    await persistStoreGroup(targetSlug, nextStoreItems);
  };

  const clearCart = async (explicitStoreSlug?: string): Promise<void> => {
    const targetSlug = (explicitStoreSlug || effectiveSlug).trim();
    commitCartGroups((prev) => prev.filter((g) => g.store_slug !== targetSlug && g.store_id !== targetSlug));
    setSelectedKeys((prev) => prev.filter((k) => !k.startsWith(`${targetSlug}::`)));
    if (resolvedUserId && targetSlug && targetSlug !== "auto" && targetSlug !== "default") {
      await fetch(`/api/buyer/cart?store_slug=${encodeURIComponent(targetSlug)}`, {
        method: "DELETE",
        credentials: "same-origin",
      }).catch(() => {});
    }
  };

  const toggleItemSelection = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleStoreSelection = (storeSlug: string) => {
    const group = cartGroups.find((g) => g.store_slug === storeSlug);
    if (!group) return;
    const storeKeys = group.items.map((it) => cartLineKey(group.store_slug, it.offer.id, it.variant?.id));
    setSelectedKeys((prev) => {
      const prevSet = new Set(prev);
      const allSelected = storeKeys.length > 0 && storeKeys.every((k) => prevSet.has(k));
      if (allSelected) {
        return prev.filter((k) => !storeKeys.includes(k));
      }
      const next = new Set(prev);
      for (const k of storeKeys) next.add(k);
      return Array.from(next);
    });
  };

  // Current store's cart (used by Store Checkout & single-store contexts)
  const cart = useMemo(() => {
    const matched = cartGroups.find(
      (g) => g.store_slug === effectiveSlug || g.store_id === effectiveSlug
    );
    return matched ? matched.items : [];
  }, [cartGroups, effectiveSlug]);

  const allItems = useMemo(() => cartGroups.flatMap((g) => g.items), [cartGroups]);
  const totalItems = allItems.reduce((acc, i) => acc + i.quantity, 0);
  const subtotal = cart.reduce((acc, i) => {
    const price = i.variant ? i.variant.price : i.offer.price;
    return acc + price * i.quantity;
  }, 0);

  const hasOutOfStockItems = cart.some((it) => !isCartItemPurchasable(it).purchasable);

  return (
    <CartContext.Provider
      value={{
        cart,
        cartGroups,
        selectedKeys,
        addToCart,
        removeFromCart,
        updateQuantity,
        replaceCart,
        removeOrderedItems,
        clearCart,
        toggleItemSelection,
        toggleStoreSelection,
        requireAuthForAction,
        isCartOpen,
        setIsCartOpen,
        totalItems,
        subtotal,
        hasOutOfStockItems,
        pendingSwitchConflict,
        resolveSwitchConflict,
      }}
    >
      {children}

      {/* Auth Required Prompt Modal */}
      {authPrompt && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
                    {authPrompt.title}
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Đăng ký nhanh bằng số điện thoại chỉ mất vài giây
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuthPrompt(null)}
                className="p-1.5 rounded-full text-neutral-400 hover:text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed bg-neutral-50 dark:bg-neutral-800/60 p-3.5 rounded-2xl border border-neutral-200/70 dark:border-neutral-700/70">
              {authPrompt.message}
            </p>

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <Link
                href={authPrompt.registerHref}
                onClick={() => setAuthPrompt(null)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all"
              >
                <UserPlus className="w-4 h-4" />
                <span>Tạo tài khoản</span>
              </Link>
              <Link
                href={authPrompt.loginHref}
                onClick={() => setAuthPrompt(null)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 hover:opacity-90 font-bold text-xs flex items-center justify-center gap-1.5 transition-all"
              >
                <LogIn className="w-4 h-4" />
                <span>Đăng nhập</span>
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setAuthPrompt(null)}
              className="w-full py-2 text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              Để sau
            </button>
          </div>
        </div>
      )}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    return {
      cart: [],
      cartGroups: [],
      selectedKeys: [],
      addToCart: () => {},
      removeFromCart: () => {},
      updateQuantity: () => {},
      replaceCart: () => {},
      removeOrderedItems: async () => {},
      clearCart: async () => {},
      toggleItemSelection: () => {},
      toggleStoreSelection: () => {},
      requireAuthForAction: async () => false,
      isCartOpen: false,
      setIsCartOpen: () => {},
      totalItems: 0,
      subtotal: 0,
      hasOutOfStockItems: false,
      pendingSwitchConflict: null,
      resolveSwitchConflict: () => {},
    };
  }
  return context;
}

export function CartDrawer({ storeSlug }: { storeSlug: string }) {
  const router = useRouter();
  const {
    cartGroups,
    selectedKeys,
    isCartOpen,
    setIsCartOpen,
    removeFromCart,
    updateQuantity,
    toggleItemSelection,
    toggleStoreSelection,
    totalItems,
  } = useCart();

  if (!isCartOpen) return null;

  const selectedSet = new Set(selectedKeys);
  const selectedEntries: Array<{ storeSlug: string; storeName: string; item: CartItem }> = [];
  for (const g of cartGroups) {
    for (const item of g.items) {
      const key = cartLineKey(g.store_slug, item.offer.id, item.variant?.id);
      if (selectedSet.has(key)) {
        selectedEntries.push({ storeSlug: g.store_slug, storeName: g.store_name, item });
      }
    }
  }

  const selectedCount = selectedEntries.reduce((acc, e) => acc + e.item.quantity, 0);
  const selectedSubtotal = selectedEntries.reduce((acc, e) => {
    const price = e.item.variant ? e.item.variant.price : e.item.offer.price;
    return acc + price * e.item.quantity;
  }, 0);
  const selectedStoreSlugs = Array.from(new Set(selectedEntries.map((e) => e.storeSlug)));
  const hasMultipleSelectedStores = selectedStoreSlugs.length > 1;
  const targetCheckoutStoreSlug = selectedStoreSlugs.length === 1 ? selectedStoreSlugs[0] : storeSlug;
  const selectedHasOutOfStock = selectedEntries.some(
    (e) => !isCartItemPurchasable(e.item).purchasable
  );

  const handleProceedCheckout = () => {
    if (selectedEntries.length === 0 || hasMultipleSelectedStores || selectedHasOutOfStock) return;
    if (typeof window !== "undefined") {
      const lineKeys = selectedEntries.map(
        (e) => `${e.item.offer.id}::${e.item.variant?.id || ""}`
      );
      window.sessionStorage.setItem(
        checkoutSelectedStorageKey(targetCheckoutStoreSlug),
        JSON.stringify(lineKeys)
      );
    }
    setIsCartOpen(false);
    router.push(`/${targetCheckoutStoreSlug}/checkout`);
  };

  return (
    <div className="fixed inset-0 z-[9000] overflow-hidden animate-in fade-in">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
        onClick={() => setIsCartOpen(false)}
      />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
        <div className="w-screen max-w-md bg-white dark:bg-neutral-900 shadow-2xl flex flex-col">
          {/* Header */}
          <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-5 h-5 text-blue-600" />
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Giỏ Hàng ({totalItems})
              </h3>
            </div>
            <button
              onClick={() => setIsCartOpen(false)}
              className="p-1.5 text-neutral-400 hover:text-neutral-600 rounded-full cursor-pointer"
              aria-label="Đóng giỏ hàng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Cart Grouped by Store */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {cartGroups.length === 0 ? (
              <div className="text-center py-16 space-y-3">
                <div className="w-12 h-12 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
                  <ShoppingCart className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-neutral-600 dark:text-neutral-400">
                  Giỏ hàng của bạn đang trống
                </p>
              </div>
            ) : (
              cartGroups.map((group) => {
                const groupKeys = group.items.map((it) =>
                  cartLineKey(group.store_slug, it.offer.id, it.variant?.id)
                );
                const allGroupChecked =
                  groupKeys.length > 0 && groupKeys.every((k) => selectedSet.has(k));

                return (
                  <div key={group.store_slug} className="space-y-2.5">
                    {/* Store Group Header */}
                    <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-neutral-100/90 dark:bg-neutral-800/80 border border-neutral-200/80 dark:border-neutral-700/80 cursor-pointer select-none">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={allGroupChecked}
                          onChange={() => toggleStoreSelection(group.store_slug)}
                          className="w-4 h-4 rounded border-neutral-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                        />
                        <StoreIcon className="w-4 h-4 text-[#00A88F] shrink-0" />
                        <span className="text-xs font-black text-neutral-900 dark:text-neutral-100 truncate">
                          {group.store_name || group.store_slug}
                        </span>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700 shrink-0">
                        {group.items.length} sản phẩm
                      </span>
                    </label>

                    {/* Indented Products Under Store Name */}
                    <div className="ml-3 pl-3 border-l-2 border-[#00A88F]/35 space-y-2.5">
                      {group.items.map((item, idx) => {
                        const lineKey = cartLineKey(group.store_slug, item.offer.id, item.variant?.id);
                        const isChecked = selectedSet.has(lineKey);
                        const price = item.variant ? item.variant.price : item.offer.price;
                        const check = isCartItemPurchasable(item);
                        const isOutOfStock = !check.purchasable;

                        return (
                          <div
                            key={`${lineKey}-${idx}`}
                            className={`p-3 rounded-2xl border flex items-start gap-2.5 transition-all ${
                              isOutOfStock
                                ? "bg-red-50/40 dark:bg-red-950/20 border-red-200 dark:border-red-900/50"
                                : isChecked
                                ? "bg-blue-50/30 dark:bg-blue-950/15 border-blue-200 dark:border-blue-800/70"
                                : "bg-neutral-50 dark:bg-neutral-800/50 border-neutral-200/70 dark:border-neutral-700/80"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleItemSelection(lineKey)}
                              aria-label={`Chọn ${item.offer.name}`}
                              className="mt-1 w-4 h-4 rounded border-neutral-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                            />

                            {item.offer.image_url ? (
                              <img
                                src={item.offer.image_url}
                                alt={item.offer.name}
                                className={`w-12 h-12 rounded-xl object-cover border shrink-0 ${isOutOfStock ? "grayscale" : ""}`}
                              />
                            ) : (
                              <div className={`w-12 h-12 rounded-xl shrink-0 border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center ${isOutOfStock ? "grayscale" : ""}`}>
                                <ShoppingCart className="w-4 h-4 text-neutral-400" />
                              </div>
                            )}

                            <div className="flex-1 min-w-0">
                              <h4 className="text-xs font-bold text-neutral-900 dark:text-neutral-100 line-clamp-2 leading-snug">
                                {item.offer.name}
                              </h4>
                              {item.offer.is_combo && (
                                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-[9px] font-bold">
                                  Combo trọn gói
                                </span>
                              )}
                              {isOutOfStock && (
                                <p className="text-[10px] font-bold text-red-600 dark:text-red-400 mt-0.5">
                                  ⚠️ {check.reason || "Tạm hết hàng"}
                                </p>
                              )}
                              {item.variant && (
                                <p className="text-[11px] text-neutral-500">Phân loại: {item.variant.name}</p>
                              )}
                              <p className="text-xs font-black text-blue-600 mt-0.5">{formatVND(price)}</p>

                              <div className="flex items-center gap-2 mt-2">
                                <div className="flex items-center border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateQuantity(
                                        item.offer.id,
                                        item.variant?.id,
                                        item.quantity - 1,
                                        group.store_slug
                                      )
                                    }
                                    className="p-1 text-neutral-500 hover:text-neutral-900 cursor-pointer"
                                    aria-label="Giảm số lượng"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <CartItemQuantityInput
                                    quantity={item.quantity}
                                    itemName={item.offer.name}
                                    onCommit={(nextQty) =>
                                      updateQuantity(
                                        item.offer.id,
                                        item.variant?.id,
                                        nextQty,
                                        group.store_slug
                                      )
                                    }
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateQuantity(
                                        item.offer.id,
                                        item.variant?.id,
                                        item.quantity + 1,
                                        group.store_slug
                                      )
                                    }
                                    className="p-1 text-neutral-500 hover:text-neutral-900 cursor-pointer"
                                    aria-label="Tăng số lượng"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    removeFromCart(item.offer.id, item.variant?.id, group.store_slug)
                                  }
                                  className="p-1 text-neutral-400 hover:text-red-500 transition-colors cursor-pointer"
                                  title="Xóa khỏi giỏ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Checkout Footer */}
          {cartGroups.length > 0 && (
            <div className="p-5 border-t border-neutral-100 dark:border-neutral-800 space-y-3 bg-neutral-50 dark:bg-neutral-800/40">
              {selectedHasOutOfStock && (
                <div className="p-2.5 rounded-xl bg-red-100 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-[11px] text-red-700 dark:text-red-300 font-medium">
                  ⚠️ Có sản phẩm đã chọn tạm hết hàng. Vui lòng bỏ chọn hoặc xóa mục hết hàng để tiếp tục thanh toán.
                </div>
              )}

              {hasMultipleSelectedStores && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300 font-medium flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Bạn đang chọn sản phẩm từ nhiều cửa hàng khác nhau. Vui lòng chỉ tích chọn sản phẩm thuộc cùng 1 cửa hàng cho mỗi lần đặt hàng.
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between text-sm">
                <span className="text-neutral-500 font-medium">
                  Tạm tính ({selectedCount} sản phẩm đã chọn):
                </span>
                <span className="font-black text-lg text-neutral-900 dark:text-neutral-100">
                  {formatVND(selectedSubtotal)}
                </span>
              </div>

              <button
                type="button"
                disabled={
                  selectedEntries.length === 0 || hasMultipleSelectedStores || selectedHasOutOfStock
                }
                onClick={handleProceedCheckout}
                className="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:bg-neutral-300 dark:disabled:bg-neutral-800 text-white disabled:text-neutral-400 font-bold text-sm shadow-md shadow-blue-600/30 disabled:shadow-none flex items-center justify-center gap-2 transition-all cursor-pointer disabled:cursor-not-allowed"
              >
                <span>
                  {selectedEntries.length === 0
                    ? "Chọn Sản Phẩm Để Đặt Hàng"
                    : hasMultipleSelectedStores
                    ? "Chỉ Chọn Sản Phẩm Trong 1 Cửa Hàng"
                    : selectedHasOutOfStock
                    ? "Không Thể Đặt Hàng"
                    : `Tiến Hành Đặt Hàng (${selectedCount})`}
                </span>
                {!hasMultipleSelectedStores && !selectedHasOutOfStock && selectedEntries.length > 0 && (
                  <ArrowRight className="w-4 h-4" />
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
