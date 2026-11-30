"use client";

import { getSafeCurrentPosition } from "@/lib/client/safe-geolocation";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ShieldCheck,
  CreditCard,
  Truck,
  CheckCircle2,
  Lock,
  Phone,
  User,
  MapPin,
  FileText,
  Navigation,
  Loader2,
  Check,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND } from "@/lib/utils";
import {
  CartProvider,
  checkoutSelectedStorageKey,
  isCartItemPurchasable,
  useCart,
} from "@/components/storefront/cart-drawer";
import { ShippingCalculationService } from "@/lib/shipping/engine";
import { PaymentSettingsService } from "@/lib/services/payment-settings-service";
import { ProductAvailabilityService } from "@/lib/inventory/availability";
import { ActorPaymentAccount, FulfillmentMethodType, Offer, PaymentMethodType, Store } from "@/types";
import { recoverPendingOfferOrder, submitOfferOrder } from "@/lib/client/order-api";
import {
  clearCheckoutFormDraft,
  prepareAccountSwitchTransfer,
  readCheckoutFormDraft,
  syncCartWithServerOffers,
  writeCheckoutFormDraft,
  type PriceSyncChange,
} from "@/lib/client/buyer-cart-storage";

interface CheckoutAuthUser {
  id: string;
  full_name: string;
  phone_normalized: string;
  primary_email?: string | null;
  personal_actor_id?: string;
}

function CheckoutContent({
  authUser,
  authLoaded,
}: {
  authUser: CheckoutAuthUser | null;
  authLoaded: boolean;
}) {
  const params = useParams();
  const router = useRouter();
  const storeSlug = (params?.store_slug as string) || "auto";
  const { store, acceptServerOrder, shippingMethods, shippingZones, paymentAccounts } = useCommerceStore();
  const {
    cart: rawStoreCart,
    clearCart,
    removeFromCart,
    removeOrderedItems,
    replaceCart,
    pendingSwitchConflict,
    resolveSwitchConflict,
  } = useCart();

  const [selectedLineKeys, setSelectedLineKeys] = useState<string[] | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.sessionStorage.getItem(checkoutSelectedStorageKey(storeSlug));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSelectedLineKeys(parsed.filter((k): k is string => typeof k === "string"));
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setSelectedLineKeys(null);
  }, [storeSlug]);

  const cart = useMemo(() => {
    if (!selectedLineKeys || selectedLineKeys.length === 0) return rawStoreCart;
    const keySet = new Set(selectedLineKeys);
    const matched = rawStoreCart.filter((it) =>
      keySet.has(`${it.offer.id}::${it.variant?.id || ""}`)
    );
    return matched.length > 0 ? matched : rawStoreCart;
  }, [rawStoreCart, selectedLineKeys]);

  const subtotal = useMemo(
    () =>
      cart.reduce((acc, it) => {
        const price = it.variant ? it.variant.price : it.offer.price;
        return acc + price * it.quantity;
      }, 0),
    [cart]
  );

  const finalizeOrderedCart = async () => {
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(checkoutSelectedStorageKey(storeSlug));
      } catch {
        // ignore
      }
    }
    if (cart.length < rawStoreCart.length) {
      await removeOrderedItems(cart, storeSlug);
    } else {
      await clearCart();
    }
  };

  const [serverStore, setServerStore] = useState<Store | null>(null);
  const [storefrontLoaded, setStorefrontLoaded] = useState<boolean>(() => storeSlug === "auto");
  const [storefrontError, setStorefrontError] = useState<string | null>(null);
  const [serverOffers, setServerOffers] = useState<Offer[]>([]);
  const [serverPaymentAccounts, setServerPaymentAccounts] = useState<ActorPaymentAccount[]>([]);
  const [priceChanges, setPriceChanges] = useState<PriceSyncChange[]>([]);
  const [priceChangeNotice, setPriceChangeNotice] = useState<string | null>(null);
  const [showSwitchModal, setShowSwitchModal] = useState(false);

  const refreshServerStorefront = async (): Promise<Store | null> => {
    if (!storeSlug || storeSlug === "auto") {
      setStorefrontLoaded(true);
      setStorefrontError(null);
      return store;
    }
    setStorefrontError(null);
    let lastError: string | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(`/api/storefront/store?slug=${encodeURIComponent(storeSlug)}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.store) {
          const loadedStore = data.store as Store;
          setServerStore(loadedStore);
          if (Array.isArray(data.offers)) setServerOffers(data.offers as Offer[]);
          if (Array.isArray(data.paymentAccounts)) {
            setServerPaymentAccounts(data.paymentAccounts as ActorPaymentAccount[]);
          }
          setStorefrontLoaded(true);
          return loadedStore;
        }
        lastError =
          data?.error ||
          (res.status === 404
            ? "Không tìm thấy cửa hàng."
            : "Không tải được thông tin cửa hàng.");
        if (res.status === 404) break;
      } catch {
        lastError = "Lỗi kết nối khi tải thông tin cửa hàng.";
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    setStorefrontError(lastError || "Không tải được thông tin cửa hàng.");
    setStorefrontLoaded(true);
    return null;
  };

  useEffect(() => {
    setStorefrontLoaded(storeSlug === "auto");
    void refreshServerStorefront();
  }, [storeSlug]);

  // Sync cart prices & stock with fresh server offers (DEC-MUA-02C)
  useEffect(() => {
    if (serverOffers.length === 0 || cart.length === 0) return;
    const { updatedItems, priceChanges: changes } = syncCartWithServerOffers(cart, serverOffers);
    if (changes.length > 0) {
      replaceCart(updatedItems);
      setPriceChanges(changes);
      setPriceChangeNotice(
        "Giá một số sản phẩm đã thay đổi theo giá hiện tại của cửa hàng. Vui lòng kiểm tra lại tổng tiền trước khi đặt hàng."
      );
    }
  }, [serverOffers]);

  const matchedClientStore =
    store && (storeSlug === "auto" || store.slug === storeSlug || store.id === storeSlug)
      ? store
      : null;
  const resolvedStore = serverStore || matchedClientStore;
  const effectiveStore = resolvedStore || store;
  const effectivePaymentAccounts =
    serverPaymentAccounts.length > 0 ? serverPaymentAccounts : paymentAccounts;

  // Availability Revalidation
  const unpurchasableItems = cart.filter(
    (it) => !isCartItemPurchasable(it).purchasable
  );
  const hasInvalidStock = unpurchasableItems.length > 0;

  // Form states
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [shippingAddress, setShippingAddress] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [selectedShippingMethodId, setSelectedShippingMethodId] = useState<string | undefined>(undefined);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLocatingGPS, setIsLocatingGPS] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; map_url: string } | null>(null);

  // Auto-fill logged-in user's name, phone, email, and saved delivery address
  useEffect(() => {
    let active = true;
    const formatVnPhone = (raw?: string | null) => {
      const cleaned = String(raw || "").trim();
      if (cleaned.startsWith("+84")) return `0${cleaned.slice(3)}`;
      return cleaned;
    };
    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success || !data?.user) return;
        const u = data.user as { id?: string; full_name?: string; phone_normalized?: string; primary_email?: string | null };
        if (u.full_name) setCustomerName((prev) => (prev.trim() ? prev : u.full_name || ""));
        const phone = formatVnPhone(u.phone_normalized);
        if (phone) setCustomerPhone((prev) => (prev.trim() ? prev : phone));
        if (u.primary_email) setCustomerEmail((prev) => (prev.trim() ? prev : u.primary_email || ""));
        if (u.id && typeof window !== "undefined") {
          try {
            const savedAddr = window.localStorage.getItem(`hinex_buyer_saved_address_v1_${u.id}`);
            if (savedAddr) setShippingAddress((prev) => (prev.trim() ? prev : savedAddr));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Dynamic Shipping Calculation via Engine
  const shippingCalculation = ShippingCalculationService.calculate({
    store: effectiveStore,
    items: cart.map((it) => ({
      id: it.offer.id,
      name: it.offer.name,
      price: it.variant ? it.variant.price : it.offer.price,
      quantity: it.quantity,
      offer_type: it.offer.offer_type,
    })),
    subtotal,
    delivery_address: { address_line: shippingAddress },
    selected_method_id: selectedShippingMethodId,
    shipping_methods: shippingMethods,
    shipping_zones: shippingZones,
  });

  const selectedShippingOption = shippingCalculation.selected_option;
  const isQuoteLater = selectedShippingOption?.is_quote_later === true;
  const shippingFee = isQuoteLater ? 0 : shippingCalculation.final_shipping_fee;
  const grandTotal = subtotal + shippingFee;
  const hasPhysical = cart.some((i) => i.offer.offer_type === "PRODUCT");
  const hasService = cart.some((i) => i.offer.offer_type === "SERVICE");
  const hasDigital = cart.some((i) => i.offer.offer_type === "DIGITAL_PRODUCT");

  const effectiveFulfillment: FulfillmentMethodType = useMemo(() => {
    if (!hasPhysical) {
      if (hasService && !hasDigital) return "ON_SITE_SERVICE";
      if (hasDigital && !hasService) return "DIGITAL";
      return "NO_DELIVERY";
    }
    if (selectedShippingOption?.method_type === "PICKUP") return "STORE_PICKUP";
    if (isQuoteLater) return "SHIPPING_QUOTE_LATER";
    return "DELIVERY";
  }, [hasPhysical, hasService, hasDigital, selectedShippingOption, isQuoteLater]);

  const effectivePayment = useMemo(() => {
    return PaymentSettingsService.getEffectivePaymentMethods(
      effectiveStore,
      cart[0]?.offer,
      effectivePaymentAccounts
    );
  }, [effectiveStore, cart, effectivePaymentAccounts]);

  const compatiblePaymentMethods = useMemo(() => {
    return effectivePayment.methods.filter(
      (m) => PaymentSettingsService.validatePaymentFulfillmentCompatibility(m.type, effectiveFulfillment).isValid
    );
  }, [effectivePayment, effectiveFulfillment]);

  const compatiblePaymentTypes = useMemo(() => {
    return compatiblePaymentMethods.map((m) => m.type);
  }, [compatiblePaymentMethods]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>(
    compatiblePaymentTypes[0] || "VIETQR"
  );

  useEffect(() => {
    if (compatiblePaymentTypes.length > 0 && !compatiblePaymentTypes.includes(paymentMethod)) {
      setPaymentMethod(compatiblePaymentTypes[0]);
    }
  }, [compatiblePaymentTypes, paymentMethod]);

  const handleGetGPSLocation = async () => {
    setIsLocatingGPS(true);
    try {
      const { lat, lng } = await getSafeCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
      const mapUrl = `https://maps.google.com/?q=${lat},${lng}`;
      setGpsCoords({ lat, lng, map_url: mapUrl });
      try {
        const res = await fetch(`/api/location/reverse?lat=${lat}&lng=${lng}`, { cache: "no-store" });
        const data = res.ok ? await res.json() : null;
        if (data?.success && data.address) {
          setShippingAddress(String(data.address));
        }
      } catch {
        // Keep coordinates silently for system verification
      }
    } catch {
      setCheckoutError("Không thể lấy vị trí tự động. Vui lòng cấp quyền vị trí hoặc nhập địa chỉ trực tiếp.");
    } finally {
      setIsLocatingGPS(false);
    }
  };

  // Prefill from saved draft or authenticated user profile (DEC-MUA-03A)
  useEffect(() => {
    if (typeof window === "undefined" || !authLoaded) return;
    const draft =
      readCheckoutFormDraft(window.localStorage, authUser?.id || null, storeSlug) ||
      (authUser ? readCheckoutFormDraft(window.localStorage, null, storeSlug) : null);
    if (draft) {
      if (draft.customerName) setCustomerName(draft.customerName);
      if (draft.customerPhone) setCustomerPhone(draft.customerPhone);
      if (draft.customerEmail) setCustomerEmail(draft.customerEmail);
      if (draft.shippingAddress) setShippingAddress(draft.shippingAddress);
      if (draft.customerNotes) setCustomerNotes(draft.customerNotes);
      if (draft.selectedShippingMethodId) setSelectedShippingMethodId(draft.selectedShippingMethodId);
      if (authUser) {
        clearCheckoutFormDraft(window.localStorage, null, storeSlug);
      }
      return;
    }
    if (authUser) {
      setCustomerName((prev) => prev || authUser.full_name || "");
      setCustomerPhone((prev) => prev || authUser.phone_normalized || "");
      setCustomerEmail((prev) => prev || authUser.primary_email || "");
    }
  }, [authUser, authLoaded, storeSlug]);

  const isOwnStore = Boolean(
    authUser &&
      resolvedStore?.slug === storeSlug &&
      resolvedStore?.owner_actor_id &&
      authUser.personal_actor_id === resolvedStore.owner_actor_id
  );

  const handleConfirmAccountSwitch = async () => {
    if (typeof window !== "undefined") {
      clearCheckoutFormDraft(window.localStorage, authUser?.id || null, storeSlug);
      clearCheckoutFormDraft(window.localStorage, null, storeSlug);
    }
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore network error
    }
    setShowSwitchModal(false);
    window.location.href = `/login?next=${encodeURIComponent(`/${storeSlug}/checkout`)}`;
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !customerPhone.trim()) return;
    if (cart.length === 0) return;

    // DEC-MUA-01A: Allow viewing checkout/total first; require login/register when placing order
    if (!authUser) {
      if (typeof window !== "undefined") {
        writeCheckoutFormDraft(window.localStorage, null, storeSlug, {
          customerName,
          customerPhone,
          customerEmail,
          shippingAddress,
          customerNotes,
          selectedShippingMethodId,
          paymentMethod,
        });
      }
      window.location.href = `/login?next=${encodeURIComponent(`/${storeSlug}/checkout`)}`;
      return;
    }

    setCheckoutError(null);
    setPriceChangeNotice(null);
    setIsSubmitting(true);
    const activeStore = resolvedStore || (await refreshServerStorefront());
    if (
      !activeStore?.id ||
      (storeSlug !== "auto" && activeStore.slug !== storeSlug && activeStore.id !== storeSlug)
    ) {
      setCheckoutError("Chưa tải xong thông tin cửa hàng hợp lệ. Vui lòng thử lại.");
      setIsSubmitting(false);
      return;
    }
    const fulfillmentMethodType: FulfillmentMethodType = effectiveFulfillment;
    const orderInput = {
      store_id: activeStore.id,
      items: cart.map((item) => ({
        offer_id: item.offer.id,
        offer_item_id: item.offer.items?.length === 1 ? item.offer.items[0].id : undefined,
        variant_id: item.variant?.id,
        quantity: item.quantity,
      })),
      expected_pricing: {
        subtotal,
        shipping_fee: shippingFee,
        total_amount: grandTotal,
        items: cart.map((item) => ({
          offer_id: item.offer.id,
          offer_item_id: item.offer.items?.length === 1 ? item.offer.items[0].id : undefined,
          variant_id: item.variant?.id,
          unit_price: item.variant ? item.variant.price : item.offer.price,
          quantity: item.quantity,
        })),
      },
      customer_name: customerName.trim(), customer_phone: customerPhone.trim(), customer_email: customerEmail.trim() || undefined,
      shipping_address: (effectiveFulfillment === "DELIVERY" || effectiveFulfillment === "SHIPPING_QUOTE_LATER") && shippingAddress.trim() ? { full_address: shippingAddress.trim(), latitude: gpsCoords?.lat, longitude: gpsCoords?.lng, map_url: gpsCoords?.map_url } : undefined,
      fulfillment_method_type: fulfillmentMethodType,
      shipping_method_id: hasPhysical ? (selectedShippingOption?.method_id || selectedShippingMethodId) : undefined,
      payment_method: paymentMethod,
      customer_notes: customerNotes.trim() || "",
    };
    try {
      const order = await submitOfferOrder(orderInput, authUser.id);
      acceptServerOrder(order);
      await finalizeOrderedCart();
      if (typeof window !== "undefined") {
        if (shippingAddress.trim()) {
          try {
            window.localStorage.setItem(`hinex_buyer_saved_address_v1_${authUser.id}`, shippingAddress.trim());
          } catch {
            // ignore
          }
        }
        clearCheckoutFormDraft(window.localStorage, authUser.id, storeSlug);
      }
      router.push(`/my-orders/${order.order_number}`);
    } catch (error) {
      console.error("Order submission failed", error);
      const errCode =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code || "")
          : error instanceof Error
          ? error.message
          : "";

      if (errCode === "AUTH_SESSION_REQUIRED" || errCode === "UNAUTHORIZED" || errCode === "SESSION_EXPIRED") {
        if (typeof window !== "undefined") {
          writeCheckoutFormDraft(window.localStorage, authUser.id, storeSlug, {
            customerName,
            customerPhone,
            customerEmail,
            shippingAddress,
            customerNotes,
            selectedShippingMethodId,
            paymentMethod,
          });
        }
        window.location.href = `/login?next=${encodeURIComponent(`/${storeSlug}/checkout`)}`;
        return;
      }

      if (errCode === "PRICE_CHANGED") {
        await refreshServerStorefront();
        const pMsg =
          "Giá sản phẩm hoặc phí vận chuyển vừa thay đổi trước khi tạo đơn. Giỏ hàng đã được giữ nguyên — vui lòng kiểm tra lại giá/tổng tiền mới và bấm xác nhận lại.";
        setPriceChangeNotice(pMsg);
        setCheckoutError(pMsg);
        setIsSubmitting(false);
        return;
      }

      if (error instanceof Error && (error as any).code === "PENDING_OPERATION_UNRESOLVED" && window.confirm("Đã có một lần gửi trước với thông tin khác. Thử lại đúng yêu cầu cũ để xác định đơn đó trước khi tạo yêu cầu mới?")) {
        try {
          const recovered = await recoverPendingOfferOrder(activeStore.id, orderInput, authUser.id);
          if (recovered) {
            acceptServerOrder(recovered.order);
            if (recovered.matchesCurrent) await finalizeOrderedCart();
            else alert("Đơn gửi trước đã được khôi phục; giỏ hàng đã chỉnh sửa vẫn được giữ lại.");
            router.push(`/my-orders/${recovered.order.order_number}`);
            return;
          }
        } catch (recoveryError) {
          const rMsg = `Chưa xác định được kết quả yêu cầu cũ: ${recoveryError instanceof Error ? recoveryError.message : "lỗi máy chủ"}. Giữ nguyên thao tác và thử khôi phục lại.`;
          setCheckoutError(rMsg);
          alert(rMsg);
        }
      } else {
        const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code || "") : "";
        const errMsg = error instanceof Error && error.message
          ? `Đặt hàng chưa được xác nhận: ${code ? `${code} — ` : ""}${error.message}`
          : "Đặt hàng chưa được xác nhận. Giữ nguyên giỏ hàng và thử lại bằng cùng thông tin.";
        setCheckoutError(errMsg);
        alert(errMsg);
      }
      setIsSubmitting(false);
    }
  };

  if (!resolvedStore && !storefrontLoaded) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-6 text-center">
        <div className="space-y-3 text-xs text-neutral-500 flex flex-col items-center">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <p className="font-semibold">Đang tải thông tin cửa hàng...</p>
        </div>
      </div>
    );
  }

  if (!resolvedStore && storefrontError) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-6 text-center">
        <div className="space-y-4 max-w-sm">
          <p className="text-sm font-bold text-red-600">{storefrontError}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setStorefrontLoaded(false);
                void refreshServerStorefront();
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold text-xs cursor-pointer"
            >
              Thử tải lại
            </button>
            <Link
              href={`/${storeSlug}`}
              className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-bold text-xs"
            >
              Quay lại Cửa Hàng
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (cart.length === 0) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center p-6 text-center">
        <div className="space-y-4 max-w-sm">
          <p className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
            Giỏ hàng của bạn đang trống
          </p>
          <Link
            href={`/${storeSlug}`}
            className="inline-block px-5 py-2.5 rounded-xl bg-blue-600 text-white font-bold text-xs"
          >
            Quay lại Cửa Hàng
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans pb-24 text-neutral-900 dark:text-neutral-100">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md border-b border-neutral-200/80 dark:border-neutral-800 px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <Link
            href={`/${storeSlug}`}
            className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{effectiveStore.store_name}</span>
          </Link>
          <div className="flex items-center gap-2 text-xs text-neutral-500 font-medium">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            {authUser ? (
              <div className="flex items-center gap-2">
                <span className="truncate max-w-[180px] sm:max-w-none">
                  Tài khoản: <strong className="text-neutral-900 dark:text-neutral-100">{authUser.full_name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setShowSwitchModal(true)}
                  className="text-blue-600 hover:underline font-bold cursor-pointer"
                >
                  Đổi tài khoản
                </button>
              </div>
            ) : (
              <span>Xem tổng tiền trước — đăng nhập khi đặt hàng</span>
            )}
          </div>
        </div>
      </header>

      {/* Main Checkout Form */}
      <main className="max-w-4xl mx-auto px-4 pt-6 space-y-4">
        {isOwnStore && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200">
            Lưu ý: Bạn đang đặt hàng trên chính cửa hàng của mình. Đơn mua và đơn bán sẽ được tách riêng (không được tự đánh giá cửa hàng của mình).
          </div>
        )}

        {priceChangeNotice && (
          <div role="status" className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-900 dark:text-amber-200 space-y-1">
            <p>{priceChangeNotice}</p>
            {priceChanges.length > 0 && (
              <ul className="list-disc pl-4 font-normal">
                {priceChanges.map((c) => (
                  <li key={`${c.offer_id}-${c.variant_id || "base"}`}>
                    {c.name}: {formatVND(c.old_price)} → <strong>{formatVND(c.new_price)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <form onSubmit={handleSubmitOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: Customer Information Form */}
          <div className="lg:col-span-7 space-y-6">
            {/* Customer Info Card */}
            <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <User className="w-4 h-4 text-blue-600" />
                <span>1. Thông tin người nhận</span>
              </h3>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                    Họ và tên *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Nguyễn Văn A"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-base sm:text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Số điện thoại *
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="0988 123 456"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base sm:text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Email (nhận hóa đơn)
                    </label>
                    <input
                      type="email"
                      placeholder="email@domain.com"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base sm:text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                </div>

                {hasPhysical && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-neutral-700 dark:text-neutral-300">
                        Địa chỉ nhận hàng *
                      </label>

                      <div className="flex items-center gap-2">
                        {shippingAddress.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              setShippingAddress("");
                              setGpsCoords(null);
                            }}
                            className="text-[11px] font-bold text-neutral-500 hover:text-red-500 px-2 py-1 rounded-lg cursor-pointer"
                          >
                            Xóa
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleGetGPSLocation}
                          disabled={isLocatingGPS}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer min-h-[36px]"
                        >
                          {isLocatingGPS ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>Đang lấy vị trí...</span>
                            </>
                          ) : (
                            <>
                              <Navigation className="w-3 h-3 text-emerald-600" />
                              <span>Lấy vị trí</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      required={effectiveFulfillment === "DELIVERY" || effectiveFulfillment === "SHIPPING_QUOTE_LATER"}
                      value={shippingAddress}
                      onChange={(e) => setShippingAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base sm:text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 resize-none"
                    />

                    {gpsCoords && (
                      <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                        <span className="flex items-center gap-1">
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Đã xác nhận vị trí giao hàng</span>
                        </span>
                        <a
                          href={gpsCoords.map_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold underline text-emerald-700 hover:text-emerald-900"
                        >
                          Xem Maps ↗
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    Ghi chú đơn hàng (nếu có)
                  </label>
                  <input
                    type="text"
                    value={customerNotes}
                    onChange={(e) => setCustomerNotes(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-base sm:text-xs rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>
            </div>

            {/* Shipping Method Card (Step 2) */}
            {shippingCalculation.requires_shipping && (
              <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                    <Truck className="w-4 h-4 text-blue-600" />
                    <span>2. Phương thức giao hàng & Vận chuyển</span>
                  </h3>
                  <span className="text-[11px] text-neutral-500 font-medium">
                    {shippingCalculation.available_options.length} lựa chọn
                  </span>
                </div>

                <div className="space-y-3">
                  {shippingCalculation.available_options.map((option) => {
                    const isSelected = (selectedShippingOption?.method_id === option.method_id) || (!selectedShippingMethodId && option === shippingCalculation.selected_option);
                    return (
                      <label
                        key={option.method_id}
                        onClick={() => setSelectedShippingMethodId(option.method_id)}
                        className={`p-4 rounded-2xl border flex items-start justify-between gap-3 cursor-pointer transition-all ${
                          isSelected
                            ? "border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 ring-2 ring-blue-500/20"
                            : "border-neutral-200 dark:border-neutral-700 hover:border-neutral-300"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="w-5 h-5 rounded-full border-2 border-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                            {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />}
                          </div>
                          <div className="space-y-0.5">
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                              <span>{option.name}</span>
                              {option.estimated_delivery && (
                                <span className="text-[10px] font-normal text-neutral-500">
                                  ({option.estimated_delivery})
                                </span>
                              )}
                            </p>
                            {option.description && (
                              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                {option.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          {option.is_quote_later ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              Báo phí sau
                            </span>
                          ) : option.fee === 0 ? (
                            <div className="flex flex-col items-end">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                MIỄN PHÍ
                              </span>
                              {option.original_fee > 0 && (
                                <span className="text-[10px] text-neutral-400 line-through">
                                  {formatVND(option.original_fee)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs font-black text-neutral-900 dark:text-neutral-100">
                              {formatVND(option.fee)}
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Payment Method Card (Step 3) */}
            <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-600" />
                <span>{shippingCalculation.requires_shipping ? "3" : "2"}. Phương thức thanh toán</span>
              </h3>

              {(() => {
                const activeMethods = compatiblePaymentMethods;
                const depositMethod = activeMethods.find((m) => m.type === "DEPOSIT");
                const payLaterMethod = activeMethods.find((m) => m.type === "PAY_LATER");

                const depositCalc = paymentMethod === "DEPOSIT" && depositMethod?.deposit
                  ? PaymentSettingsService.calculateDepositAmount(
                      grandTotal,
                      depositMethod.deposit.type,
                      depositMethod.deposit.percentage,
                      depositMethod.deposit.fixed_amount
                    )
                  : null;

                const dueDate = paymentMethod === "PAY_LATER" && payLaterMethod?.pay_later
                  ? PaymentSettingsService.calculatePaymentDueDate(
                      new Date().toISOString(),
                      (payLaterMethod.pay_later.terms as any) || "NET_30",
                      payLaterMethod.pay_later.days || 30
                    )
                  : null;

                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activeMethods.map((m) => {
                        const isSelected = paymentMethod === m.type;
                        return (
                          <label
                            key={m.type}
                            onClick={() => setPaymentMethod(m.type)}
                            className={`p-4 rounded-2xl border flex items-start gap-3 cursor-pointer transition-all ${
                              isSelected
                                ? "border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 ring-2 ring-blue-500/20 font-bold"
                                : "border-neutral-200 dark:border-neutral-700 hover:border-neutral-300"
                            }`}
                          >
                            <div className="w-5 h-5 rounded-full border-2 border-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                              {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />}
                            </div>
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                                {m.name}
                              </p>
                              <p className="text-[11px] text-neutral-500">
                                {m.description || "Thanh toán cho đơn hàng"}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    {/* Deposit info banner */}
                    {depositCalc && (
                      <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs space-y-1">
                        <div className="flex justify-between font-bold text-blue-900 dark:text-blue-200">
                          <span>Số tiền đặt cọc cần thanh toán ngay:</span>
                          <span className="text-blue-600 dark:text-blue-400">{formatVND(depositCalc.depositPayable)}</span>
                        </div>
                        <div className="flex justify-between text-[11px] text-neutral-500">
                          <span>Số tiền còn lại thanh toán khi nhận hàng:</span>
                          <span>{formatVND(depositCalc.remainingBalance)}</span>
                        </div>
                      </div>
                    )}

                    {/* Pay later info banner */}
                    {dueDate && (
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between">
                        <span>Hạn thanh toán công nợ:</span>
                        <span className="font-bold">{new Date(dueDate).toLocaleDateString("vi-VN")}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Right: Order Summary */}
          <div className="lg:col-span-5 space-y-4">
            <div className="p-6 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4 sticky top-20">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 pb-2 border-b border-neutral-100 dark:border-neutral-800">
                Đơn hàng của bạn ({cart.length} mục)
              </h3>

              {hasInvalidStock && (
                <div className="p-3 rounded-2xl bg-red-100 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
                  <p className="font-bold">⚠️ Có sản phẩm không khả dụng trong giỏ hàng:</p>
                  <p className="text-[11px]">Vui lòng xóa các sản phẩm hết hàng để tiếp tục đặt hàng.</p>
                </div>
              )}

              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-60 overflow-y-auto">
                {cart.map((item, idx) => {
                  const price = item.variant ? item.variant.price : item.offer.price;
                  const check = isCartItemPurchasable(item);
                  const isItemOutOfStock = !check.purchasable;

                  return (
                    <div key={idx} className={`py-2.5 flex items-center justify-between text-xs ${isItemOutOfStock ? "text-red-600 dark:text-red-400" : ""}`}>
                      <div className="flex-1 min-w-0 pr-2">
                        <p className="font-bold text-neutral-900 dark:text-neutral-100 truncate">{item.offer.name}</p>
                        {isItemOutOfStock && (
                          <span className="inline-block px-1.5 py-0.2 rounded text-[10px] font-bold bg-red-600 text-white my-0.5">
                            {check.reason || "Tạm hết hàng"}
                          </span>
                        )}
                        {item.variant && (
                          <p className="text-[11px] text-neutral-500">Phân loại: {item.variant.name}</p>
                        )}
                        <p className="text-[11px] text-neutral-400">
                          {formatVND(price)} × {item.quantity}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100">
                          {formatVND(price * item.quantity)}
                        </span>
                        {isItemOutOfStock && (
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.offer.id, item.variant?.id)}
                            className="px-2 py-0.5 rounded-lg bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 text-[10px] font-bold hover:bg-red-200"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs">
                <div className="flex justify-between text-neutral-500">
                  <span>Tạm tính (Tiền hàng):</span>
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">{formatVND(subtotal)}</span>
                </div>

                {shippingCalculation.requires_shipping && (
                  <div className="flex justify-between text-neutral-500">
                    <span className="flex items-center gap-1">
                      <span>Phí vận chuyển:</span>
                      {selectedShippingOption && (
                        <span className="text-[10px] text-neutral-400">({selectedShippingOption.name})</span>
                      )}
                    </span>
                    <span className="font-bold">
                      {isQuoteLater ? (
                        <span className="text-amber-600 dark:text-amber-400">Báo phí sau</span>
                      ) : shippingFee === 0 ? (
                        <span className="text-emerald-600 dark:text-emerald-400">Miễn phí (0đ)</span>
                      ) : (
                        <span className="text-neutral-800 dark:text-neutral-200">{formatVND(shippingFee)}</span>
                      )}
                    </span>
                  </div>
                )}

                {isQuoteLater && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-300">
                    ℹ️ Bạn chưa cần thanh toán ngay. Cửa hàng sẽ liên hệ xác nhận phí vận chuyển chính xác trước khi gửi mã thanh toán.
                  </div>
                )}

                <div className="flex justify-between text-base font-black text-neutral-900 dark:text-neutral-100 pt-2 border-t border-neutral-200 dark:border-neutral-700">
                  <span>Tổng thanh toán:</span>
                  <span className="text-blue-600 dark:text-blue-400">
                    {isQuoteLater ? `${formatVND(subtotal)} + Phí ship` : formatVND(grandTotal)}
                  </span>
                </div>
              </div>

              {checkoutError && (
                <div role="alert" className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300">
                  {checkoutError}
                </div>
              )}

              <button
                type="submit"
                disabled={!resolvedStore || isSubmitting || hasInvalidStock || compatiblePaymentMethods.length === 0}
                className="w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs md:text-sm shadow-lg shadow-blue-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>
                  {isSubmitting
                    ? "Đang xử lý đơn..."
                    : hasInvalidStock
                    ? "Vui Lòng Xóa Mục Hết Hàng Trước Khi Đặt"
                    : isQuoteLater
                    ? "GỬI YÊU CẦU ĐẶT HÀNG (BÁO PHÍ SAU)"
                    : `ĐẶT HÀNG – ${formatVND(grandTotal)}`}
                </span>
              </button>

              <p className="text-[11px] text-neutral-400 text-center">
                Bằng việc nhấn đặt hàng, bạn đồng ý với điều khoản giao dịch của {effectiveStore.store_name}
              </p>
            </div>
          </div>
        </form>
      </main>
      {/* Account Switch Confirmation Modal (DEC-MUA-02A) */}
      {showSwitchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
              Đổi tài khoản đặt hàng
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              Bạn muốn đăng xuất tài khoản hiện tại để chuyển sang tài khoản khác đặt đơn tại <strong>{effectiveStore.store_name}</strong>? Giỏ hàng hiện tại vẫn được lưu an toàn trong tài khoản này trên server.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleConfirmAccountSwitch()}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer"
              >
                Đăng xuất & Đổi tài khoản
              </button>
              <button
                type="button"
                onClick={() => setShowSwitchModal(false)}
                className="w-full py-2 rounded-xl text-neutral-500 hover:text-neutral-700 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Switch Cart Conflict Modal (DEC-MUA-02B-C) */}
      {pendingSwitchConflict && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">
              Tài khoản này đã có giỏ hàng tại cửa hàng
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              Tài khoản hiện tại đã có <strong>{pendingSwitchConflict.existingItems.length}</strong> mục trong giỏ tại cửa hàng này. Bạn muốn gộp với <strong>{pendingSwitchConflict.incomingItems.length}</strong> mục vừa chọn hay chỉ dùng các món vừa chọn?
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => resolveSwitchConflict("MERGE")}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer"
              >
                Gộp giỏ
              </button>
              <button
                type="button"
                onClick={() => resolveSwitchConflict("REPLACE")}
                className="w-full py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-bold text-xs cursor-pointer"
              >
                Chỉ dùng các món vừa chọn
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CheckoutPage() {
  const params = useParams();
  const storeSlug = (params?.store_slug as string) || "auto";
  const [authUser, setAuthUser] = useState<CheckoutAuthUser | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.success && data?.user) {
          setAuthUser(data.user as CheckoutAuthUser);
        } else {
          setAuthUser(null);
        }
      })
      .catch(() => {
        if (active) setAuthUser(null);
      })
      .finally(() => {
        if (active) setAuthLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <CartProvider storeSlug={storeSlug} userId={authUser?.id || null} scopeToStoreOnly>
      <CheckoutContent authUser={authUser} authLoaded={authLoaded} />
    </CartProvider>
  );
}
