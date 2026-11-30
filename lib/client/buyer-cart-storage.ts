import type { Offer, OfferVariant } from "@/types";

export interface StoredCartItem {
  offer: Offer;
  variant?: OfferVariant;
  quantity: number;
}

export interface SwitchTransferPayload {
  store_slug: string;
  items: StoredCartItem[];
  created_at: string;
}

export interface CheckoutFormDraft {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  shippingAddress: string;
  customerNotes: string;
  selectedShippingMethodId?: string;
  paymentMethod?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key?(index: number): string | null;
  length?: number;
}

export const LEGACY_GUEST_CART_KEY = "commerce_guest_cart";

function safeSlug(storeSlug: string): string {
  return (storeSlug || "default").trim().toLowerCase() || "default";
}

export function guestCartKey(storeSlug: string): string {
  return `hinex_cart:guest:${safeSlug(storeSlug)}`;
}

export function userCartKey(userId: string, storeSlug: string): string {
  return `hinex_cart:user:${userId.trim()}:${safeSlug(storeSlug)}`;
}

export function switchTransferKey(storeSlug: string): string {
  return `hinex_cart:switch_transfer:${safeSlug(storeSlug)}`;
}

export function checkoutFormDraftKey(userIdOrGuest: string | null | undefined, storeSlug: string): string {
  const scope = userIdOrGuest && userIdOrGuest.trim() ? `user:${userIdOrGuest.trim()}` : "guest";
  return `hinex_checkout_draft:${scope}:${safeSlug(storeSlug)}`;
}

export function offerModalDraftKey(storeSlug: string, offerSlug: string): string {
  return `hinex_offer_draft:${safeSlug(storeSlug)}:${(offerSlug || "").trim().toLowerCase()}`;
}

function readJson<T>(storage: StorageLike | null | undefined, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(storage: StorageLike | null | undefined, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function readStoreCart(
  storage: StorageLike | null | undefined,
  storeSlug: string,
  userId?: string | null
): StoredCartItem[] {
  if (!storage) return [];
  const key = userId ? userCartKey(userId, storeSlug) : guestCartKey(storeSlug);
  const parsed = readJson<StoredCartItem[]>(storage, key);
  return Array.isArray(parsed) ? parsed : [];
}

export function writeStoreCart(
  storage: StorageLike | null | undefined,
  storeSlug: string,
  userId: string | null | undefined,
  items: StoredCartItem[]
): void {
  if (!storage) return;
  const key = userId ? userCartKey(userId, storeSlug) : guestCartKey(storeSlug);
  writeJson(storage, key, items);
}

/**
 * Merges incoming items into existing items by (offer.id, variant?.id),
 * summing quantities for matching items (DEC-MUA-02C).
 */
export function mergeCartItems(
  existingItems: StoredCartItem[],
  incomingItems: StoredCartItem[]
): StoredCartItem[] {
  const next = existingItems.map((it) => ({ ...it }));
  for (const incoming of incomingItems) {
    const idx = next.findIndex(
      (it) =>
        it.offer.id === incoming.offer.id &&
        (incoming.variant ? it.variant?.id === incoming.variant.id : !it.variant)
    );
    if (idx >= 0) {
      next[idx] = {
        ...next[idx],
        offer: incoming.offer || next[idx].offer,
        variant: incoming.variant || next[idx].variant,
        quantity: next[idx].quantity + incoming.quantity,
      };
    } else {
      next.push({ ...incoming });
    }
  }
  return next;
}

/**
 * Strips any PII and prepares a 1-time transfer of ONLY product/variant/quantity items
 * when the buyer explicitly chooses "Giữ danh sách món & Đổi tài khoản" in Checkout.
 */
export function prepareAccountSwitchTransfer(
  storage: StorageLike | null | undefined,
  storeSlug: string,
  fromUserId: string | null | undefined,
  keepItems: boolean,
  items: StoredCartItem[]
): void {
  if (!storage) return;
  // Always clear form drafts (PII: name, phone, email, address, notes)
  storage.removeItem(checkoutFormDraftKey(fromUserId, storeSlug));
  storage.removeItem(checkoutFormDraftKey(null, storeSlug));
  if (fromUserId) {
    storage.removeItem(userCartKey(fromUserId, storeSlug));
  }
  storage.removeItem(guestCartKey(storeSlug));
  storage.removeItem(LEGACY_GUEST_CART_KEY);

  if (keepItems && items.length > 0) {
    const payload: SwitchTransferPayload = {
      store_slug: safeSlug(storeSlug),
      items: items.map((it) => ({
        offer: it.offer,
        variant: it.variant,
        quantity: it.quantity,
      })),
      created_at: new Date().toISOString(),
    };
    writeJson(storage, switchTransferKey(storeSlug), payload);
  } else {
    storage.removeItem(switchTransferKey(storeSlug));
  }
}

export function readSwitchTransfer(
  storage: StorageLike | null | undefined,
  storeSlug: string
): SwitchTransferPayload | null {
  const payload = readJson<SwitchTransferPayload>(storage, switchTransferKey(storeSlug));
  if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) return null;
  return payload;
}

export function clearSwitchTransfer(
  storage: StorageLike | null | undefined,
  storeSlug: string
): void {
  if (!storage) return;
  try {
    storage.removeItem(switchTransferKey(storeSlug));
  } catch {
    // ignore
  }
}

/**
 * Clears session-scoped carts & checkout drafts on normal logout so the next
 * user on a shared browser cannot see the previous user's items or PII.
 */
export function clearCartsOnNormalLogout(
  storage: StorageLike | null | undefined,
  userId?: string | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(LEGACY_GUEST_CART_KEY);
    if (typeof storage.length === "number" && typeof storage.key === "function") {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k) continue;
        if (
          k.startsWith("hinex_checkout_draft:") ||
          k.startsWith("hinex_offer_draft:") ||
          k.startsWith("hinex_cart:switch_transfer:") ||
          (userId && k.startsWith(`hinex_cart:user:${userId}:`))
        ) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) storage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

export function readCheckoutFormDraft(
  storage: StorageLike | null | undefined,
  userIdOrGuest: string | null | undefined,
  storeSlug: string
): CheckoutFormDraft | null {
  return readJson<CheckoutFormDraft>(storage, checkoutFormDraftKey(userIdOrGuest, storeSlug));
}

export function writeCheckoutFormDraft(
  storage: StorageLike | null | undefined,
  userIdOrGuest: string | null | undefined,
  storeSlug: string,
  draft: CheckoutFormDraft
): void {
  writeJson(storage, checkoutFormDraftKey(userIdOrGuest, storeSlug), draft);
}

export function clearCheckoutFormDraft(
  storage: StorageLike | null | undefined,
  userIdOrGuest: string | null | undefined,
  storeSlug: string
): void {
  if (!storage) return;
  try {
    storage.removeItem(checkoutFormDraftKey(userIdOrGuest, storeSlug));
  } catch {
    // ignore
  }
}

export interface PriceSyncChange {
  offer_id: string;
  variant_id?: string;
  name: string;
  old_price: number;
  new_price: number;
}

/**
 * Synchronizes cart items against fresh server offers from `/api/storefront/store`
 * so price changes and out-of-stock/unavailable statuses are always shown clearly
 * without silently removing items (DEC-MUA-02C).
 */
export function syncCartWithServerOffers(
  items: StoredCartItem[],
  serverOffers: Offer[]
): {
  updatedItems: StoredCartItem[];
  priceChanges: PriceSyncChange[];
} {
  if (!serverOffers.length || !items.length) {
    return { updatedItems: items, priceChanges: [] };
  }
  const priceChanges: PriceSyncChange[] = [];
  const updatedItems = items.map((item) => {
    const freshOffer = serverOffers.find((o) => o.id === item.offer.id);
    if (!freshOffer) {
      return {
        ...item,
        offer: {
          ...item.offer,
          status: "INACTIVE" as Offer["status"],
          is_available: false,
          availability_status: "UNAVAILABLE" as Offer["availability_status"],
          available_quantity: 0,
        },
      };
    }
    const freshVariant = item.variant
      ? (freshOffer.variants || []).find((v) => v.id === item.variant?.id)
      : undefined;
    const oldPrice = item.variant ? item.variant.price : item.offer.price;
    const newPrice = freshVariant ? freshVariant.price : freshOffer.price;
    if (Number.isFinite(oldPrice) && Number.isFinite(newPrice) && oldPrice !== newPrice) {
      priceChanges.push({
        offer_id: freshOffer.id,
        variant_id: freshVariant?.id,
        name: freshVariant ? `${freshOffer.name} (${freshVariant.name})` : freshOffer.name,
        old_price: oldPrice,
        new_price: newPrice,
      });
    }
    return {
      ...item,
      offer: freshOffer,
      variant: freshVariant || item.variant,
    };
  });
  return { updatedItems, priceChanges };
}
