"use client";

import { getSafeCurrentPosition } from "@/lib/client/safe-geolocation";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ShoppingCart,
  ArrowLeft,
  Share2,
  QrCode,
  Check,
  ShieldCheck,
  Truck,
  Plus,
  Minus,
  Wrench,
  Package,
  Sparkles,
  CheckCircle2,
  Send,
  X,
  CreditCard,
  Building2,
  ListOrdered,
  MapPin,
  Navigation,
  Loader2,
  Paperclip,
  FileDown,
  Globe,
  Phone,
  Store as StoreIcon,
  RotateCcw,
  Star,
  ArrowRight,
  User,
  Clock,
  ExternalLink,
  ChevronRight,
  AlertCircle,
  Tag,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { formatVND, getPhoneValidationError } from "@/lib/utils";
import { CartProvider, CartDrawer, useCart } from "@/components/storefront/cart-drawer";
import { QRModal } from "@/components/shared/qr-modal";
import { CopyButton } from "@/components/shared/copy-button";
import {
  Offer,
  OfferType,
  OfferVariant,
  OfferItem,
  PaymentMethodType,
  FulfillmentMethodType,
  Store,
  ActorPaymentAccount,
  Product,
  Organization,
  PersonalActor,
} from "@/types";
import { UserIdentity } from "@/lib/auth/types";
import { ShippingCalculationService } from "@/lib/shipping/engine";
import { PaymentSettingsService } from "@/lib/services/payment-settings-service";
import { FulfillmentService } from "@/lib/services/fulfillment-service";
import { ProductAvailabilityService } from "@/lib/inventory/availability";
import { OfferHeader } from "@/components/storefront/offer-header";
import { OfferPolicySummary } from "@/components/storefront/offer-policy-summary";
import { SellerTrustSummary } from "@/components/storefront/seller-trust-summary";
import { StorePoliciesModal } from "@/components/storefront/store-policies-modal";
import { OtherActiveOffers } from "@/components/storefront/other-active-offers";
import { OfferPublicService } from "@/lib/storefront/offer-public-service";
import confetti from "canvas-confetti";
import { recoverPendingOfferOrder, submitOfferOrder } from "@/lib/client/order-api";
import { offerModalDraftKey } from "@/lib/client/buyer-cart-storage";
import type { ResolvedPublicOfferData } from "@/lib/server/storefront-data-resolver";

interface ResolvedItem {
  id: string;
  offer_type: OfferType;
  name: string;
  price: number;
  compare_at_price?: number;
  unit?: string;
  description?: string;
  image_url?: string;
  category?: string;
  availability_status?: string;
  available_quantity?: number;
  is_available?: boolean;
  inventory_tracking?: boolean;
  bundle_quantity?: number;
  variants?: OfferVariant[];
  attachments?: import("@/types").OfferAttachment[];
}

function formatOrderErrorMessage(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code || "") : "";
  const rawMessage = error instanceof Error ? error.message : String(error || "");
  switch (code) {
    case "FULFILLMENT_NOT_APPLICABLE":
      return "Hình thức giao nhận không phù hợp với loại sản phẩm/dịch vụ đã chọn (FULFILLMENT_NOT_APPLICABLE).";
    case "PAYMENT_DISABLED":
      return "Phương thức thanh toán đang chọn hiện không được cửa hàng bật (PAYMENT_DISABLED).";
    case "PAYMENT_FULFILLMENT_CONFLICT":
      return "Phương thức thanh toán không tương thích với hình thức nhận hàng đang chọn (PAYMENT_FULFILLMENT_CONFLICT).";
    case "INSUFFICIENT_STOCK":
      return "Số lượng đặt vượt quá tồn kho khả dụng hiện tại (INSUFFICIENT_STOCK).";
    case "PRODUCT_UNAVAILABLE":
      return "Sản phẩm hiện tạm ngừng kinh doanh hoặc hết hàng (PRODUCT_UNAVAILABLE).";
    case "SHIPPING_ADDRESS_REQUIRED":
      return "Vui lòng nhập đầy đủ địa chỉ nhận hàng (SHIPPING_ADDRESS_REQUIRED).";
    default:
      return rawMessage
        ? `Đặt hàng chưa được xác nhận: ${code ? `${code} — ` : ""}${rawMessage}`
        : "Đặt hàng chưa được xác nhận. Vui lòng thử lại bằng cùng thông tin.";
  }
}

interface OfferPageClientProps {
  storeSlug: string;
  offerSlug: string;
  initialData?: ResolvedPublicOfferData | null;
}

function DirectOfferContent({ storeSlug: propStoreSlug, offerSlug: propOfferSlug, initialData }: OfferPageClientProps) {
  const params = useParams();
  const router = useRouter();
  const storeSlug = propStoreSlug || (params?.store_slug as string) || "auto";
  const offerSlug = propOfferSlug || (params?.offer_slug as string) || "";

  const {
    offers,
    store,
    products,
    organization,
    personalActor,
    currentUser,
    paymentAccounts,
    acceptServerOrder,
    reviews,
    actorReviewStats,
    transactions,
    orders,
  } = useCommerceStore();

  const matchedInitialData =
    initialData?.offer && (initialData.offer.slug === offerSlug || initialData.offer.id === offerSlug)
      ? initialData
      : null;

  const [serverOffer, setServerOffer] = useState<Offer | null>(matchedInitialData?.offer ?? null);
  const [serverStore, setServerStore] = useState<Store | null>(matchedInitialData?.store ?? null);
  const [serverPaymentAccounts, setServerPaymentAccounts] = useState<ActorPaymentAccount[]>(
    matchedInitialData?.paymentAccounts ?? []
  );
  const [isLoadingServer, setIsLoadingServer] = useState(!matchedInitialData);
  const [serverFetchFailed, setServerFetchFailed] = useState(false);

  // Local client offer lookup
  const localOffer = offers.find(
    (o) => o.slug === offerSlug || o.id === offerSlug
  );

  useEffect(() => {
    let isMounted = true;
    if (
      initialData?.offer &&
      (initialData.offer.slug === offerSlug || initialData.offer.id === offerSlug)
    ) {
      setServerOffer(initialData.offer);
      if (initialData.store) setServerStore(initialData.store);
      setServerPaymentAccounts(initialData.paymentAccounts || []);
      setServerFetchFailed(false);
      setIsLoadingServer(false);
      return;
    }

    if (offerSlug) {
      setServerOffer(null);
      setServerFetchFailed(false);
      setIsLoadingServer(true);
      fetch(
        `/api/storefront/offer?store_slug=${encodeURIComponent(
          storeSlug
        )}&offer_slug=${encodeURIComponent(offerSlug)}`
      )
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!isMounted) return;
          if (data && data.success && data.offer) {
            setServerOffer(data.offer);
            if (data.store) setServerStore(data.store);
            if (data.paymentAccounts) setServerPaymentAccounts(data.paymentAccounts);
            else if (data.payment_accounts) setServerPaymentAccounts(data.payment_accounts);
          } else {
            setServerFetchFailed(true);
          }
        })
        .catch((err) => {
          console.error("Error fetching offer from server:", err);
          if (isMounted) setServerFetchFailed(true);
        })
        .finally(() => {
          if (isMounted) setIsLoadingServer(false);
        });
    } else {
      setIsLoadingServer(false);
    }

    return () => {
      isMounted = false;
    };
  }, [offerSlug, storeSlug, initialData]);

  const offer = serverOffer || (offerSlug && serverFetchFailed ? null : localOffer);
  const currentStore = serverStore || store;
  const effectivePaymentAccounts =
    serverPaymentAccounts.length > 0 ? serverPaymentAccounts : paymentAccounts;

  // 1. Resolve Public Offer Structure & Mini Seller Profile
  const publicOffer = useMemo(() => {
    if (!offer) return null;
    const candidateOffers =
      offers.length > 0
        ? offers
        : [offer, ...(initialData?.otherOffers || [])];
    return OfferPublicService.getPublicOffer({
      offerSlug: offer.slug || offerSlug,
      offers: candidateOffers,
      store: currentStore,
      organization,
      personalActor,
      user: currentUser,
      products,
    });
  }, [offer, offerSlug, currentStore, organization, personalActor, currentUser, products, offers, initialData]);

  // 2. Resolve Items in this Offer (Single Product vs Menu Catalog)
  const resolvedItems: ResolvedItem[] = useMemo(() => {
    if (!offer) return [];

    const readProjectedAvailability = (source: {
      availability_status?: ResolvedItem["availability_status"];
      available_quantity?: number;
      is_available?: boolean;
      inventory_tracking?: boolean;
    }) => {
      if (source.availability_status === "UNLIMITED" || (source.inventory_tracking === false && source.is_available === true)) {
        return {
          availability_status: "UNLIMITED" as const,
          available_quantity: undefined,
          is_available: true,
          inventory_tracking: false,
        };
      }
      if (typeof source.available_quantity === "number") {
        const qty = Math.max(0, source.available_quantity);
        const status = source.availability_status || (qty > 0 ? "IN_STOCK" : "OUT_OF_STOCK");
        return {
          availability_status: status,
          available_quantity: qty,
          is_available: source.is_available ?? qty > 0,
          inventory_tracking: source.inventory_tracking ?? true,
        };
      }
      return {
        availability_status: "OUT_OF_STOCK" as const,
        available_quantity: 0,
        is_available: false,
        inventory_tracking: source.inventory_tracking ?? true,
      };
    };

    // CASE A: Menu / Catalog with embedded items
    if (offer.items && offer.items.length > 0) {
      return offer.items.map((it, idx) => {
        const avail = readProjectedAvailability(it);
        return {
          id: it.id || `item-${idx}`,
          offer_type: it.offer_type || offer.offer_type || "PRODUCT",
          name: it.name,
          price: it.price,
          compare_at_price: it.compare_at_price,
          unit: it.unit || "cái",
          description: it.description,
          image_url: it.image_url || offer.image_url || "",
          category: it.category || "Chung",
          availability_status: avail.availability_status,
          available_quantity: avail.available_quantity,
          is_available: avail.is_available,
          inventory_tracking: avail.inventory_tracking,
          bundle_quantity: it.bundle_quantity ?? 1,
          variants: it.variants,
          attachments: it.attachments,
        };
      });
    }

    // CASE B: Single Product / Single Service Offer
    const avail = readProjectedAvailability(offer);
    return [
      {
        id: offer.id,
        offer_type: offer.offer_type || "PRODUCT",
        name: offer.name,
        price: offer.price,
        compare_at_price: offer.compare_at_price,
        unit: offer.service_unit || "cái",
        description: offer.short_description || offer.description,
        image_url: offer.image_url || (offer.items && offer.items[0]?.image_url) || "",
        category: offer.category_id || "Sản phẩm chính",
        availability_status: avail.availability_status,
        available_quantity: avail.available_quantity,
        is_available: avail.is_available,
        inventory_tracking: avail.inventory_tracking,
        variants: offer.variants,
        attachments: offer.attachments,
      },
    ];
  }, [offer]);

  // Category Filtering
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const itemCategories = useMemo(() => {
    const cats = new Set<string>();
    resolvedItems.forEach((it) => {
      if (it.category) cats.add(it.category);
    });
    return ["ALL", ...Array.from(cats)];
  }, [resolvedItems]);

  const filteredItems = useMemo(() => {
    if (activeCategory === "ALL") return resolvedItems;
    return resolvedItems.filter((it) => it.category === activeCategory);
  }, [resolvedItems, activeCategory]);

  const isComboOffer = Boolean(offer?.is_combo && offer?.items && offer.items.length > 0);
  const comboOutOfStock = Boolean(
    isComboOffer &&
      (offer?.is_available === false ||
        offer?.availability_status === "OUT_OF_STOCK" ||
        (offer?.inventory_tracking === true && (offer?.available_quantity ?? 0) <= 0))
  );
  const maxComboQuantity = useMemo(() => {
    if (!isComboOffer || comboOutOfStock) return 0;
    if (offer?.inventory_tracking === true && typeof offer.available_quantity === "number") {
      return Math.max(0, offer.available_quantity);
    }
    return Infinity;
  }, [isComboOffer, comboOutOfStock, offer]);

  const [comboQuantity, setComboQuantity] = useState<number>(1);
  useEffect(() => {
    if (!isComboOffer) return;
    if (maxComboQuantity === 0) {
      setComboQuantity(0);
    } else {
      setComboQuantity((prev) => Math.min(maxComboQuantity, Math.max(1, prev || 1)));
    }
  }, [isComboOffer, maxComboQuantity, offer?.id]);

  // Selected Quantities State: Record<itemKey, quantity> (Starts empty with 0 items selected)
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});
  const { addToCart, requireAuthForAction, totalItems: cartTotalItems, setIsCartOpen } = useCart();

  const maxQtyForKey = (key: string): number => {
    if (key.includes("__")) {
      const [itemId, variantId] = key.split("__");
      const item = resolvedItems.find((i) => i.id === itemId);
      const variant = item?.variants?.find((v) => v.id === variantId);
      if (!item || !variant || !item.is_available || variant.is_available === false || variant.availability_status === "OUT_OF_STOCK") return 0;
      if (variant.inventory_tracking === true && typeof variant.available_quantity === "number") return Math.max(0, variant.available_quantity);
      if (item.inventory_tracking === true && typeof item.available_quantity === "number") return Math.max(0, item.available_quantity);
      return Infinity;
    }
    const item = resolvedItems.find((i) => i.id === key);
    if (!item || !item.is_available) return 0;
    if (item.inventory_tracking === true && typeof item.available_quantity === "number") return Math.max(0, item.available_quantity);
    return Infinity;
  };

  const handleUpdateQty = (key: string, delta: number) => {
    const maxQty = maxQtyForKey(key);
    setSelectedQuantities((prev) => {
      const current = prev[key] || 0;
      const next = Math.min(maxQty, Math.max(0, current + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: next };
    });
  };

  const handleSetQtyDirect = (key: string, qty: number) => {
    const maxQty = maxQtyForKey(key);
    const safeQty = Math.min(maxQty, Math.max(0, isNaN(qty) ? 0 : qty));
    setSelectedQuantities((prev) => {
      if (safeQty === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: safeQty };
    });
  };

  // Selected Items List Calculation
  const selectedItemsList = useMemo(() => {
    if (isComboOffer && offer) {
      if (comboQuantity <= 0 || comboOutOfStock) return [];
      return [
        {
          id: offer.id,
          item_id: offer.id,
          offer_type: offer.offer_type,
          name: `${offer.name} (Combo ${resolvedItems.length} SP)`,
          price: offer.price,
          quantity: comboQuantity,
          line_total: offer.price * comboQuantity,
          unit: "combo",
          image_url: offer.image_url || resolvedItems[0]?.image_url,
        },
      ];
    }
    const list: Array<{
      id: string;
      item_id: string;
      variant_id?: string;
      offer_type: OfferType;
      name: string;
      variant_name?: string;
      price: number;
      quantity: number;
      line_total: number;
      unit?: string;
      image_url?: string;
    }> = [];

    Object.entries(selectedQuantities).forEach(([key, qty]) => {
      if (qty <= 0) return;

      if (key.includes("__")) {
        // Variant
        const [itemId, variantId] = key.split("__");
        const item = resolvedItems.find((i) => i.id === itemId);
        const variant = item?.variants?.find((v) => v.id === variantId);
        if (item && variant) {
          list.push({
            id: key,
            item_id: itemId,
            variant_id: variantId,
            offer_type: item.offer_type,
            name: `${item.name} (${variant.name})`,
            variant_name: variant.name,
            price: variant.price,
            quantity: qty,
            line_total: variant.price * qty,
            unit: item.unit,
            image_url: item.image_url,
          });
        }
      } else {
        // Standard item
        const item = resolvedItems.find((i) => i.id === key);
        if (item) {
          list.push({
            id: key,
            item_id: item.id,
            offer_type: item.offer_type,
            name: item.name,
            price: item.price,
            quantity: qty,
            line_total: item.price * qty,
            unit: item.unit,
            image_url: item.image_url,
          });
        }
      }
    });

    return list;
  }, [isComboOffer, offer, comboQuantity, comboOutOfStock, resolvedItems, selectedQuantities]);

  const subtotalAmount = useMemo(() => {
    return selectedItemsList.reduce((acc, it) => acc + it.line_total, 0);
  }, [selectedItemsList]);

  const totalItemsQuantity = useMemo(() => {
    return selectedItemsList.reduce((acc, it) => acc + it.quantity, 0);
  }, [selectedItemsList]);

  const selectedProductTypesCount = selectedItemsList.length;

  // Modals & Popups
  const [showQR, setShowQR] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showPoliciesModal, setShowPoliciesModal] = useState(false);
  const [policyInitialTab, setPolicyInitialTab] = useState<"shipping" | "returns" | "warranty" | "payment">("shipping");

  // Checkout Form States
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // GPS Geolocation
  const [isLocatingGPS, setIsLocatingGPS] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; map_url: string } | null>(null);

  // Auto-fill logged-in user's name, phone, and saved delivery address
  useEffect(() => {
    let active = true;
    const formatVnPhone = (raw?: string | null) => {
      const cleaned = String(raw || "").trim();
      if (cleaned.startsWith("+84")) return `0${cleaned.slice(3)}`;
      return cleaned;
    };
    const applyUser = (u?: { id?: string; full_name?: string; phone_normalized?: string; primary_phone?: string } | null) => {
      if (!active || !u) return;
      if (u.full_name) {
        setCustomerName((prev) => (prev.trim() ? prev : u.full_name || ""));
      }
      const phone = formatVnPhone(u.phone_normalized || u.primary_phone);
      if (phone) {
        setCustomerPhone((prev) => (prev.trim() ? prev : phone));
      }
      if (u.id && typeof window !== "undefined") {
        try {
          const savedAddr = window.localStorage.getItem(`hinex_buyer_saved_address_v1_${u.id}`);
          if (savedAddr) {
            setDeliveryLocation((prev) => (prev.trim() ? prev : savedAddr));
          }
        } catch {
          // ignore
        }
      }
    };

    if (currentUser?.id) {
      applyUser(currentUser);
    }

    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data?.user) {
          applyUser(data.user);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [currentUser, showCheckoutModal]);

  // Fulfillment & Payment Resolution
  const activeLines = useMemo(() => {
    return selectedItemsList.length > 0 ? selectedItemsList : resolvedItems;
  }, [selectedItemsList, resolvedItems]);

  const hasPhysicalSelected = useMemo(() => {
    if (isComboOffer) {
      return resolvedItems.some((it) => it.offer_type === "PRODUCT");
    }
    return activeLines.some((it) => it.offer_type === "PRODUCT");
  }, [isComboOffer, resolvedItems, activeLines]);

  const hasServiceSelected = useMemo(() => {
    if (isComboOffer) {
      return resolvedItems.some((it) => it.offer_type === "SERVICE");
    }
    return activeLines.some((it) => it.offer_type === "SERVICE");
  }, [isComboOffer, resolvedItems, activeLines]);

  const hasDigitalSelected = useMemo(() => {
    if (isComboOffer) {
      return resolvedItems.some((it) => it.offer_type === "DIGITAL_PRODUCT");
    }
    return activeLines.some((it) => it.offer_type === "DIGITAL_PRODUCT");
  }, [isComboOffer, resolvedItems, activeLines]);

  const nonPhysicalFulfillment: FulfillmentMethodType = useMemo(() => {
    if (hasServiceSelected && !hasDigitalSelected) return "ON_SITE_SERVICE";
    if (hasDigitalSelected && !hasServiceSelected) return "DIGITAL";
    return "NO_DELIVERY";
  }, [hasServiceSelected, hasDigitalSelected]);

  const fulfillmentResult = useMemo(() => {
    return FulfillmentService.getEffectiveFulfillmentMethods(
      currentStore,
      offer || undefined,
      subtotalAmount
    );
  }, [currentStore, offer, subtotalAmount]);

  const enabledFulfillmentMethods = useMemo(() => {
    return fulfillmentResult.methods.map((m) => m.type);
  }, [fulfillmentResult]);

  const [selectedFulfillment, setSelectedFulfillment] = useState<FulfillmentMethodType>(
    enabledFulfillmentMethods[0] || "DELIVERY"
  );

  useEffect(() => {
    if (
      hasPhysicalSelected &&
      enabledFulfillmentMethods.length > 0 &&
      !enabledFulfillmentMethods.includes(selectedFulfillment)
    ) {
      setSelectedFulfillment(enabledFulfillmentMethods[0]);
    }
  }, [hasPhysicalSelected, enabledFulfillmentMethods, selectedFulfillment]);

  const effectiveFulfillment: FulfillmentMethodType = hasPhysicalSelected
    ? selectedFulfillment
    : nonPhysicalFulfillment;

  const paymentResult = useMemo(() => {
    return PaymentSettingsService.getEffectivePaymentMethods(
      currentStore,
      offer || undefined,
      effectivePaymentAccounts
    );
  }, [currentStore, offer, effectivePaymentAccounts]);

  const compatiblePaymentMethods = useMemo(() => {
    return paymentResult.methods.filter(
      (m) => PaymentSettingsService.validatePaymentFulfillmentCompatibility(m.type, effectiveFulfillment).isValid
    );
  }, [paymentResult, effectiveFulfillment]);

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

  // Shipping Fee Calculation Engine
  const shippingCalculation = useMemo(() => {
    if (!hasPhysicalSelected) {
      const methodName =
        effectiveFulfillment === "ON_SITE_SERVICE"
          ? "Thực hiện dịch vụ"
          : effectiveFulfillment === "DIGITAL"
            ? "Giao hàng số"
            : "Không cần giao hàng";
      return { fee: 0, isQuoteLater: false, method_name: methodName, selected_shipping_method_id: undefined };
    }

    if (selectedFulfillment === "STORE_PICKUP") {
      return { fee: 0, isQuoteLater: false, method_name: "Nhận tại cửa hàng", selected_shipping_method_id: "sm-pickup" };
    }

    const res = ShippingCalculationService.calculate({
      store: currentStore,
      items: selectedItemsList.map((it) => ({
        id: it.id,
        name: it.name,
        price: it.price,
        quantity: it.quantity,
        offer_type: it.offer_type,
      })),
      subtotal: subtotalAmount,
      selected_method_id: selectedFulfillment === "SHIPPING_QUOTE_LATER" ? "sm-quote-later" : undefined,
      offer_fulfillment_override: offer?.fulfillment_override,
    });

    const chosen =
      selectedFulfillment === "SHIPPING_QUOTE_LATER"
        ? res.available_options.find((o) => o.is_quote_later) || res.selected_option
        : res.selected_option;
    const isQuoteLaterChoice = selectedFulfillment === "SHIPPING_QUOTE_LATER" || Boolean(chosen?.is_quote_later);
    return {
      fee: isQuoteLaterChoice ? 0 : res.final_shipping_fee,
      isQuoteLater: isQuoteLaterChoice,
      method_name: chosen?.name || (isQuoteLaterChoice ? "Báo phí giao hàng sau" : "Giao hàng tiêu chuẩn"),
      selected_shipping_method_id: chosen?.method_id,
    };
  }, [hasPhysicalSelected, effectiveFulfillment, subtotalAmount, selectedFulfillment, currentStore, offer, selectedItemsList]);

  const shippingFee = shippingCalculation.fee;
  const isQuoteLater = shippingCalculation.isQuoteLater;
  const selectedShippingMethodId = shippingCalculation.selected_shipping_method_id;
  const grandTotal = isQuoteLater ? subtotalAmount : subtotalAmount + shippingFee;

  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [orderSubmitError, setOrderSubmitError] = useState<string | null>(null);

  // Geolocation Handler
  const handleGetGPSLocation = async () => {
    setIsLocatingGPS(true);
    try {
      const { lat, lng } = await getSafeCurrentPosition({ timeout: 10000, enableHighAccuracy: true });
      const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
      setGpsCoords({ lat, lng, map_url: mapUrl });
      try {
        const res = await fetch(`/api/location/reverse?lat=${lat}&lng=${lng}`, { cache: "no-store" });
        const data = res.ok ? await res.json() : null;
        if (data?.success && data.address) {
          setDeliveryLocation(String(data.address));
        }
      } catch {
        // Keep coordinates silently for system verification
      }
    } catch (err) {
      console.warn("Location failed:", err);
      setOrderSubmitError("Không thể lấy vị trí tự động. Vui lòng cấp quyền vị trí hoặc nhập địa chỉ trực tiếp.");
    } finally {
      setIsLocatingGPS(false);
    }
  };

  // Place Order Handler
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totalItemsQuantity === 0) {
      alert("Vui lòng chọn ít nhất 1 sản phẩm.");
      return;
    }

    const err = getPhoneValidationError(customerPhone);
    if (err) {
      setPhoneError(err);
      return;
    }

    // Verify authenticated buyer session before submitting order (DEC-MUA-01A / DEC-MUA-08A)
    let authenticatedUserId: string | null = null;
    try {
      const meRes = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      if (meRes.ok) {
        const meData = await meRes.json();
        if (meData?.success && meData?.user?.id) {
          authenticatedUserId = String(meData.user.id);
        }
      }
    } catch {
      authenticatedUserId = null;
    }

    if (!authenticatedUserId) {
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            offerModalDraftKey(storeSlug, offerSlug),
            JSON.stringify({
              selectedItems: selectedItemsList,
              customerName,
              customerPhone,
              deliveryLocation,
              orderNotes,
              savedAt: new Date().toISOString(),
            })
          );
        } catch {
          // ignore storage quota errors
        }
        window.location.href = `/login?next=${encodeURIComponent(`/${storeSlug}/o/${offerSlug}?resumeCheckout=1`)}`;
      }
      return;
    }

    setOrderSubmitError(null);
    setIsSubmittingOrder(true);
    if (deliveryLocation.trim() && authenticatedUserId && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(`hinex_buyer_saved_address_v1_${authenticatedUserId}`, deliveryLocation.trim());
      } catch {
        // ignore
      }
    }
    const orderInput = {
        store_id: currentStore.id,
        customer_name: customerName.trim() || "Khách Hàng",
        customer_phone: customerPhone.trim(),
        shipping_address:
          effectiveFulfillment === "DELIVERY" || effectiveFulfillment === "SHIPPING_QUOTE_LATER"
            ? { full_address: deliveryLocation.trim() || "", latitude: gpsCoords?.lat, longitude: gpsCoords?.lng, map_url: gpsCoords?.map_url }
            : undefined,
        shipping_method_id: hasPhysicalSelected ? selectedShippingMethodId : undefined,
        fulfillment_method_type: effectiveFulfillment,
        payment_method: paymentMethod,
        customer_notes: orderNotes.trim() || undefined,
        items: isComboOffer
          ? [{ offer_id: offer!.id, quantity: comboQuantity }]
          : selectedItemsList.map((item) => ({ offer_id: offer!.id, offer_item_id: offer!.items?.length ? item.item_id : undefined, variant_id: item.variant_id, quantity: item.quantity })),
        expected_pricing: {
          subtotal: subtotalAmount,
          shipping_fee: shippingFee,
          total_amount: grandTotal,
          items: isComboOffer
            ? [
                {
                  offer_id: offer!.id,
                  unit_price: offer!.price,
                  quantity: comboQuantity,
                },
              ]
            : selectedItemsList.map((item) => ({
                offer_id: offer!.id,
                offer_item_id: offer!.items?.length ? item.item_id : undefined,
                variant_id: item.variant_id,
                unit_price: item.price,
                quantity: item.quantity,
              })),
        },
      };

    try {
      const createdOrder = await submitOfferOrder(orderInput, authenticatedUserId);
      acceptServerOrder(createdOrder);

      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });

      setShowCheckoutModal(false);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(offerModalDraftKey(storeSlug, offerSlug));
      }

      if (createdOrder && createdOrder.order_number) {
        router.push(`/my-orders/${createdOrder.order_number}`);
      } else {
        router.push(`/${storeSlug}`);
      }
    } catch (err) {
      console.error("Order submission failed:", err);
      const errCode =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code || "")
          : err instanceof Error
          ? err.message
          : "";
      if (errCode === "AUTH_SESSION_REQUIRED" || errCode === "UNAUTHORIZED" || errCode === "SESSION_EXPIRED") {
        if (typeof window !== "undefined") {
          window.location.href = `/login?next=${encodeURIComponent(`/${storeSlug}/o/${offerSlug}?resumeCheckout=1`)}`;
        }
        return;
      }
      if (errCode === "PRICE_CHANGED") {
        const msg = "Giá sản phẩm hoặc phí vận chuyển vừa thay đổi. Vui lòng tải lại trang để kiểm tra giá mới trước khi đặt hàng.";
        setOrderSubmitError(msg);
        alert(msg);
        return;
      }
      if (err instanceof Error && (err as any).code === "PENDING_OPERATION_UNRESOLVED" && window.confirm("Đã có một lần gửi trước với thông tin khác. Thử lại đúng yêu cầu cũ để xác định đơn đó trước khi tạo yêu cầu mới?")) {
        try {
          const recovered = await recoverPendingOfferOrder(currentStore.id, orderInput, authenticatedUserId);
          if (recovered) {
            acceptServerOrder(recovered.order);
            if (!recovered.matchesCurrent) alert("Đơn gửi trước đã được khôi phục; lựa chọn hiện tại vẫn được giữ lại.");
            router.push(`/my-orders/${recovered.order.order_number}`);
            return;
          }
        } catch (recoveryError) {
          const recoveryMsg = `Chưa xác định được kết quả yêu cầu cũ: ${recoveryError instanceof Error ? recoveryError.message : "lỗi máy chủ"}. Thử khôi phục lại sau.`;
          setOrderSubmitError(recoveryMsg);
          alert(recoveryMsg);
        }
      } else {
        const msg = formatOrderErrorMessage(err);
        setOrderSubmitError(msg);
        alert(msg);
      }
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const offerUrl = typeof window !== "undefined" ? window.location.href : `/${storeSlug}/o/${offerSlug}`;
  const brandColor = currentStore.customization?.brand_color || "#00A88F";

  // 1. Loading State
  if (isLoadingServer && !offer) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-6 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-[#E6F7F4] dark:bg-teal-950/60 border border-teal-200 dark:border-teal-900/60 flex items-center justify-center text-[#00A88F] animate-pulse">
          <Loader2 className="w-7 h-7 animate-spin text-[#00A88F]" />
        </div>
        <div className="space-y-1">
          <p className="font-bold text-sm text-neutral-800 dark:text-neutral-200">Đang tải thông tin ưu đãi...</p>
          <p className="text-xs text-neutral-400">Kết nối máy chủ và nạp danh mục sản phẩm</p>
        </div>
      </div>
    );
  }

  // 2. Not Found State
  if (!offer || !currentStore) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-6 text-center">
        <div className="space-y-4 max-w-md">
          <div className="w-16 h-16 rounded-3xl bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Package className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-neutral-900 dark:text-neutral-100">
            Không tìm thấy sản phẩm/dịch vụ này
          </h2>
          <p className="text-xs text-neutral-500">
            Đường link có thể đã hết hạn hoặc người bán đã ngừng phát hành ưu đãi.
          </p>
          <Link
            href={`/${storeSlug}`}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white font-bold text-xs shadow-xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Về trang cửa hàng</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans pb-32 text-neutral-900 dark:text-neutral-100">
      {/* Top Breadcrumb Navigation */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <Link
            href={`/${storeSlug}`}
            className="flex items-center gap-2 text-xs font-bold text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{currentStore.store_name || "Trang chủ cửa hàng"}</span>
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              className="relative p-2 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-xl cursor-pointer"
              title="Giỏ hàng"
            >
              <ShoppingCart className="w-4 h-4" />
              {cartTotalItems > 0 && (
                <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center">
                  {cartTotalItems}
                </span>
              )}
            </button>
            <button
              onClick={() => setShowQR(true)}
              className="p-2 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-xl cursor-pointer"
              title="QR Offer"
            >
              <QrCode className="w-4 h-4" />
            </button>
            <CopyButton text={offerUrl} label="Chia sẻ" className="text-xs" />
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-6xl mx-auto px-4 pt-4 sm:pt-6 space-y-6">
        {/* 1. COMPACT OFFER HEADER (Themed background & Permanent CTA) */}
        <OfferHeader
          offer={offer}
          store={currentStore}
          organization={organization}
          personalActor={personalActor}
          user={currentUser}
          sellerType={publicOffer?.seller_mini_card.actor_type}
          sellerDisplayName={publicOffer?.seller_mini_card.seller_display_name}
          sellerAvatarUrl={currentStore.logo_url || publicOffer?.seller_mini_card.logo_url}
          isVerified={publicOffer?.seller_mini_card.is_verified ?? true}
          publicLocation={publicOffer?.seller_mini_card.location_summary || currentStore.address}
          itemCount={resolvedItems.length}
          ratingScore={actorReviewStats[currentStore.owner_actor_id || currentStore.id || personalActor.id]?.overall_rating_avg || 5.0}
          reviewCount={actorReviewStats[currentStore.owner_actor_id || currentStore.id || personalActor.id]?.published_reviews_count || reviews.length}
          transactionCount={transactions.length || orders.length || 1}
          customization={currentStore.customization}
        />

        {/* 2. CORE TRANSACTION SECTION: OFFER ITEMS (LEFT) + STICKY ORDER PANEL (RIGHT) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: PRODUCTS / SERVICES IN OFFER */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <Package className="w-5 h-5" style={{ color: brandColor }} />
                <span>{isComboOffer ? "Thành Phần Bộ Combo (Bắt Buộc Mua Cả Bộ)" : "Sản Phẩm & Dịch Vụ Trong Offer"}</span>
                <span className="text-xs font-semibold text-neutral-400">({resolvedItems.length})</span>
              </h2>

              {/* Category Filter Pills (if multiple) */}
              {itemCategories.length > 2 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {itemCategories.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setActiveCategory(cat)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                        activeCategory === cat
                          ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 shadow-xs"
                          : "bg-white dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700"
                      }`}
                    >
                      {cat === "ALL" ? "Tất cả" : cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Combo Bundle Summary Card (when Offer nhiều SP = Combo) */}
            {isComboOffer && offer && (
              <div className="p-4 sm:p-5 rounded-3xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-black uppercase">
                      COMBO {resolvedItems.length} SẢN PHẨM
                    </span>
                    {(offer.combo_discount_percent || 0) > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                        GIẢM {offer.combo_discount_percent}%
                      </span>
                    )}
                    {comboOutOfStock ? (
                      <span className="text-xs font-bold text-rose-600">● Combo tạm hết hàng</span>
                    ) : typeof offer.available_quantity === "number" ? (
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        ● Còn {offer.available_quantity} bộ combo
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">● Sẵn sàng giao ngay</span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-2.5 pt-1 flex-wrap">
                    <span className="text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-400">
                      {formatVND(offer.price)}
                    </span>
                    {(offer.combo_original_total || offer.compare_at_price || 0) > offer.price && (
                      <span className="text-xs sm:text-sm text-neutral-400 line-through">
                        {formatVND(offer.combo_original_total || offer.compare_at_price || 0)}
                      </span>
                    )}
                    {(offer.combo_original_total || offer.compare_at_price || 0) > offer.price && (
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        Tiết kiệm {formatVND((offer.combo_original_total || offer.compare_at_price || 0) - offer.price)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-purple-800 dark:text-purple-200">
                    Combo này được bán trọn gói — không tách lẻ từng sản phẩm khi đặt mua.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300">Số bộ:</span>
                  <div className="flex items-center border border-purple-300 dark:border-purple-700 rounded-xl bg-white dark:bg-neutral-900 shadow-2xs">
                    <button
                      type="button"
                      disabled={comboQuantity <= 1 || comboOutOfStock}
                      onClick={() => setComboQuantity((prev) => Math.max(1, prev - 1))}
                      className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 disabled:opacity-30 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={comboOutOfStock ? 0 : 1}
                      disabled={comboOutOfStock}
                      value={comboQuantity}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setComboQuantity(comboOutOfStock ? 0 : Math.min(maxComboQuantity, Math.max(1, isNaN(val) ? 1 : val)));
                      }}
                      className="w-10 text-center text-xs font-black bg-transparent border-0 focus:ring-0 p-0 text-neutral-900 dark:text-neutral-100"
                    />
                    <button
                      type="button"
                      disabled={comboOutOfStock || comboQuantity >= maxComboQuantity}
                      onClick={() => setComboQuantity((prev) => Math.min(maxComboQuantity, prev + 1))}
                      className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-purple-600 disabled:opacity-30 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Items Grid */}
            <div className="space-y-4">
              {filteredItems.map((item) => {
                const isOutOfStock = item.availability_status === "OUT_OF_STOCK";
                const isLowStock = item.availability_status === "LOW_STOCK";
                const hasVariants = Boolean(item.variants && item.variants.length > 0);

                // Single item quantity (when no variants)
                const singleQty = selectedQuantities[item.id] || 0;

                // Total quantity chosen across all variants of this item
                const totalItemVariantsQty = hasVariants
                  ? (item.variants || []).reduce((acc, v) => acc + (selectedQuantities[`${item.id}__${v.id}`] || 0), 0)
                  : singleQty;

                return (
                  <div
                    key={item.id}
                    className={`p-3.5 sm:p-5 rounded-3xl bg-white dark:bg-neutral-900 border transition-all flex flex-row items-start sm:items-stretch gap-3 sm:gap-4 ${
                      totalItemVariantsQty > 0
                        ? "border-emerald-600 ring-2 ring-emerald-500/20 shadow-md"
                        : "border-neutral-200/90 dark:border-neutral-800 hover:border-neutral-300"
                    }`}
                  >
                    {/* Item Image with Neutral Fallback (Aspect 1:1, Compact & Consistent) */}
                    <div className="w-20 h-20 sm:w-32 sm:h-32 aspect-square rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-800 shrink-0 border border-neutral-200 dark:border-neutral-700 relative">
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt={item.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-neutral-400 p-1 text-center">
                          <Package className="w-7 h-7 sm:w-10 sm:h-10 mb-0.5 opacity-40" />
                          <span className="text-[9px] sm:text-[10px] font-medium opacity-60">Chưa có ảnh</span>
                        </div>
                      )}

                      {/* Out of stock badge on image */}
                      {isOutOfStock && (
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-1 text-center">
                          <span className="px-1.5 py-0.5 sm:px-2.5 sm:py-1 rounded-md text-[8px] sm:text-[10px] font-black bg-rose-600 text-white shadow-xs">
                            HẾT HÀNG
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Item Info & Purchasing Stepper */}
                    <div className="flex-1 min-w-0 flex flex-col justify-between space-y-2.5 sm:space-y-3">
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <h3 className="text-xs sm:text-base font-bold text-neutral-900 dark:text-neutral-100 leading-snug line-clamp-2">
                            {item.name}
                          </h3>
                          {item.category && (
                            <span className="px-1.5 sm:px-2 py-0.5 rounded-md text-[9px] sm:text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-500 shrink-0">
                              {item.category}
                            </span>
                          )}
                        </div>

                        {item.description && (
                          <p className="text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                            {item.description}
                          </p>
                        )}

                        {/* Availability Tag */}
                        <div className="flex items-center gap-2 pt-0.5">
                          {isOutOfStock ? (
                            <span className="text-[11px] sm:text-xs font-bold text-rose-600">● Tạm hết hàng</span>
                          ) : isLowStock ? (
                            <span className="text-[11px] sm:text-xs font-bold text-amber-600">● Sắp hết hàng ({item.available_quantity} còn lại)</span>
                          ) : (
                            <span className="text-[11px] sm:text-xs font-semibold text-emerald-600">● Còn hàng sẵn giao ngay</span>
                          )}
                        </div>

                        {/* Attachments if any */}
                        {item.attachments && item.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {item.attachments.map((a) => (
                              <a
                                key={a.id}
                                href={a.file_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950 text-[10px] font-bold text-amber-800 dark:text-amber-300 border border-amber-200"
                              >
                                <Paperclip className="w-3 h-3" />
                                <span>{a.name} ↗</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* ------------------------------------------------------------- */}
                      {/* CASE 0: COMBO COMPONENT (NO INDIVIDUAL STEPPER)               */}
                      {/* ------------------------------------------------------------- */}
                      {isComboOffer ? (
                        <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800 gap-2">
                          <div className="flex items-baseline gap-2">
                            <span className="text-xs sm:text-sm font-bold text-neutral-600 dark:text-neutral-300">
                              Giá lẻ tham khảo: {formatVND(item.price)}
                              {item.unit && <span className="text-[10px] font-normal text-neutral-400"> /{item.unit}</span>}
                            </span>
                          </div>
                          <span className="px-2.5 py-1 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-200 text-xs font-black">
                            SL trong combo: ×{item.bundle_quantity || 1}
                          </span>
                        </div>
                      ) : hasVariants ? (
                        <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-neutral-500 flex items-center gap-1">
                              <Tag className="w-3 h-3" />
                              <span>Phiên Bản ({item.variants?.length}):</span>
                            </span>
                            <span className="text-[11px] sm:text-xs font-bold text-neutral-400">
                              Từ {formatVND(Math.min(...(item.variants?.map((v) => v.price) || [item.price])))}
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            {item.variants?.map((variant) => {
                              const variantKey = `${item.id}__${variant.id}`;
                              const vQty = selectedQuantities[variantKey] || 0;
                              const variantOutOfStock =
                                isOutOfStock ||
                                variant.is_available === false ||
                                variant.availability_status === "OUT_OF_STOCK" ||
                                (variant.inventory_tracking === true && (variant.available_quantity ?? 0) <= 0);
                              const variantAtMax =
                                variant.inventory_tracking === true &&
                                typeof variant.available_quantity === "number" &&
                                vQty >= variant.available_quantity;

                              return (
                                <div
                                  key={variant.id}
                                  className={`p-2.5 sm:p-3 rounded-2xl border transition-all flex flex-row items-center justify-between gap-2 sm:gap-3 ${
                                    vQty > 0
                                      ? "bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-500/80 shadow-2xs"
                                      : "bg-neutral-50/60 dark:bg-neutral-800/40 border-neutral-200 dark:border-neutral-700/80"
                                  }`}
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                                      {variant.name}
                                    </p>
                                    <div className="flex items-baseline gap-1.5 sm:gap-2">
                                      <span className="text-xs sm:text-sm font-black text-rose-600 dark:text-rose-400">
                                        {formatVND(variant.price)}
                                        {item.unit && <span className="text-[10px] font-normal text-neutral-400"> /{item.unit}</span>}
                                      </span>
                                      {variant.compare_at_price && variant.compare_at_price > variant.price && (
                                        <span className="text-[10px] sm:text-[11px] text-neutral-400 line-through">
                                          {formatVND(variant.compare_at_price)}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Variant Quantity Stepper */}
                                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                                    <div className="flex items-center border border-neutral-300 dark:border-neutral-700 rounded-xl bg-white dark:bg-neutral-900 shadow-2xs">
                                      <button
                                        type="button"
                                        disabled={vQty === 0 || variantOutOfStock}
                                        onClick={() => handleUpdateQty(variantKey, -1)}
                                        className="p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 disabled:opacity-30 cursor-pointer"
                                      >
                                        <Minus className="w-3.5 h-3.5" />
                                      </button>
                                      <input
                                        type="number"
                                        min="0"
                                        disabled={variantOutOfStock}
                                        value={vQty}
                                        onChange={(e) => handleSetQtyDirect(variantKey, parseInt(e.target.value) || 0)}
                                        className="w-8 sm:w-9 text-center text-xs font-black bg-transparent border-0 focus:ring-0 p-0 text-neutral-900 dark:text-neutral-100"
                                      />
                                      <button
                                        type="button"
                                        disabled={variantOutOfStock || variantAtMax}
                                        onClick={() => handleUpdateQty(variantKey, 1)}
                                        className="p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-emerald-600 disabled:opacity-30 cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    {variantOutOfStock ? (
                                      <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-neutral-200 dark:bg-neutral-700 text-neutral-500">Hết hàng</span>
                                    ) : vQty === 0 && (
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateQty(variantKey, 1)}
                                        className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-xs cursor-pointer hover:opacity-90 active:scale-95 transition-all whitespace-nowrap"
                                        style={{ backgroundColor: brandColor }}
                                      >
                                        Chọn Mua
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        /* ------------------------------------------------------------- */
                        /* CASE B: SINGLE STANDARD ITEM (NO VARIANTS)                    */
                        /* ------------------------------------------------------------- */
                        <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800 gap-2">
                          <div className="flex items-baseline gap-1.5 sm:gap-2">
                            <span className="text-sm sm:text-lg font-black text-rose-600 dark:text-rose-400">
                              {formatVND(item.price)}
                              {item.unit && <span className="text-[10px] sm:text-xs font-normal text-neutral-400"> /{item.unit}</span>}
                            </span>
                            {item.compare_at_price && item.compare_at_price > item.price && (
                              <span className="text-[10px] sm:text-xs text-neutral-400 line-through">
                                {formatVND(item.compare_at_price)}
                              </span>
                            )}
                          </div>

                          {/* Quantity Stepper */}
                          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                            <div className="flex items-center border border-neutral-300 dark:border-neutral-700 rounded-xl bg-neutral-50 dark:bg-neutral-800 shadow-2xs">
                              <button
                                type="button"
                                disabled={singleQty === 0 || isOutOfStock}
                                onClick={() => handleUpdateQty(item.id, -1)}
                                className="p-1.5 sm:p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 disabled:opacity-30 cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min="0"
                                disabled={isOutOfStock}
                                value={singleQty}
                                onChange={(e) => handleSetQtyDirect(item.id, parseInt(e.target.value) || 0)}
                                className="w-8 sm:w-10 text-center text-xs font-black bg-transparent border-0 focus:ring-0 p-0 text-neutral-900 dark:text-neutral-100"
                              />
                              <button
                                type="button"
                                disabled={isOutOfStock || (item.inventory_tracking === true && typeof item.available_quantity === "number" && singleQty >= item.available_quantity)}
                                onClick={() => handleUpdateQty(item.id, 1)}
                                className="p-1.5 sm:p-2 text-neutral-600 dark:text-neutral-300 hover:text-blue-600 disabled:opacity-30 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {singleQty === 0 && !isOutOfStock && (
                              <button
                                type="button"
                                onClick={() => handleUpdateQty(item.id, 1)}
                                className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl text-xs font-bold text-white shadow-xs cursor-pointer hover:opacity-90 active:scale-95 transition-all whitespace-nowrap"
                                style={{ backgroundColor: brandColor }}
                              >
                                Chọn Mua
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* RIGHT: DESKTOP STICKY ORDER SUMMARY PANEL */}
          <div className="lg:col-span-4 sticky top-20 space-y-4">
            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 shadow-sm space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4" style={{ color: brandColor }} />
                  <span>Tóm Tắt Đơn Hàng</span>
                </h3>
                <span
                  style={{ backgroundColor: `${brandColor}15`, color: brandColor }}
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                >
                  {selectedProductTypesCount} loại • {totalItemsQuantity} sản phẩm đã chọn
                </span>
              </div>

              {/* Selected Items List */}
              {selectedItemsList.length > 0 ? (
                <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                  {selectedItemsList.map((it) => (
                    <div key={it.id} className="flex items-center justify-between text-xs gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-neutral-900 dark:text-neutral-100 truncate">{it.name}</p>
                        <p className="text-[11px] text-neutral-400">
                          {formatVND(it.price)} × {it.quantity}
                        </p>
                      </div>
                      <span className="font-bold text-neutral-900 dark:text-neutral-100 shrink-0">
                        {formatVND(it.line_total)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center text-neutral-400 space-y-1">
                  <Package className="w-8 h-8 mx-auto opacity-30" />
                  <p className="text-xs font-semibold">Chưa chọn sản phẩm</p>
                  <p className="text-[11px] opacity-70">Chọn số lượng sản phẩm ở bên trái để tiếp tục đặt hàng.</p>
                </div>
              )}

              {/* Financial Calculation */}
              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-xs">
                <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Tiền hàng:</span>
                  <span className="font-bold text-neutral-900 dark:text-neutral-100">{formatVND(subtotalAmount)}</span>
                </div>
                <div className="flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Phí giao hàng:</span>
                  <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                    {!hasPhysicalSelected
                      ? "Miễn phí (Không giao hàng)"
                      : isQuoteLater
                      ? "Báo sau"
                      : selectedFulfillment === "STORE_PICKUP"
                      ? "Miễn phí (Tại quầy)"
                      : shippingFee === 0
                      ? "Miễn phí (0 đ)"
                      : formatVND(shippingFee)}
                  </span>
                </div>
                <div className="flex justify-between text-sm pt-2 border-t border-neutral-100 dark:border-neutral-800 font-black">
                  <span>Tổng thanh toán:</span>
                  <span className="text-rose-600 dark:text-rose-400 text-base">{formatVND(grandTotal)}</span>
                </div>
              </div>

              {/* CTA ĐẶT HÀNG */}
              {isComboOffer && offer && (
                <button
                  type="button"
                  disabled={totalItemsQuantity === 0 || comboOutOfStock}
                  onClick={() => addToCart(offer, undefined, comboQuantity, currentStore.store_name)}
                  className="w-full py-3 px-4 rounded-2xl text-xs font-bold border-2 border-purple-500 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>THÊM COMBO VÀO GIỎ</span>
                </button>
              )}

              <button
                type="button"
                disabled={totalItemsQuantity === 0}
                onClick={async () => {
                  await requireAuthForAction("BUY_NOW", `/${storeSlug}/o/${offerSlug}`, () => {
                    if (!customerName && currentUser?.full_name) setCustomerName(currentUser.full_name);
                    if (!customerPhone && currentUser?.primary_phone) setCustomerPhone(currentUser.primary_phone);
                    setOrderSubmitError(null);
                    setShowCheckoutModal(true);
                  });
                }}
                className="w-full py-3.5 px-4 rounded-2xl text-xs sm:text-sm font-black text-white shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 active:scale-98"
                style={{ backgroundColor: brandColor }}
              >
                <span>TIẾP TỤC ĐẶT HÀNG</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* 3. SUPPORTING INFORMATION (DELIVERY & PAYMENT RULES) */}
        <OfferPolicySummary
          paymentSettings={currentStore.advanced_payment_settings}
          fulfillmentSettings={currentStore.fulfillment_settings}
          policies={currentStore.policy_settings}
          onOpenPolicyModal={(tab: "shipping" | "returns" | "warranty" | "payment") => {
            setPolicyInitialTab(tab);
            setShowPoliciesModal(true);
          }}
        />

        {/* 4. SELLER TRUST SUMMARY (BELOW TRANSACTION) */}
        <SellerTrustSummary
          sellerDisplayName={publicOffer?.seller_mini_card.seller_display_name || currentStore.store_name}
          sellerSlug={publicOffer?.seller_mini_card.seller_slug || storeSlug}
          trustScore={publicOffer?.trust_summary.trust_score}
          completionRate={publicOffer?.trust_summary.completion_rate}
          onTimeRate={publicOffer?.trust_summary.on_time_delivery_rate}
          completedTransactions={publicOffer?.trust_summary.completed_transactions}
          isVerified={publicOffer?.trust_summary.is_verified_business}
          memberSince={publicOffer?.trust_summary.member_since}
        />

        {/* 5. OTHER ACTIVE OFFERS FROM STORE */}
        {publicOffer?.other_active_offers && publicOffer.other_active_offers.length > 0 && (
          <OtherActiveOffers offers={publicOffer.other_active_offers} storeName={currentStore.store_name} />
        )}
      </main>

      {/* 6. MOBILE STICKY ORDER BAR */}
      {totalItemsQuantity > 0 && (
        <div className="lg:hidden fixed bottom-4 inset-x-3 z-40 animate-in slide-in-from-bottom-4">
          <div className="p-3.5 bg-neutral-950 text-white dark:bg-white dark:text-neutral-900 rounded-3xl shadow-2xl flex items-center justify-between gap-3 border border-neutral-800 dark:border-neutral-200">
            <div className="flex items-center gap-2.5 min-w-0 pl-1">
              <div
                className="w-8 h-8 rounded-xl text-white flex items-center justify-center font-black text-xs shrink-0 shadow-xs"
                style={{ backgroundColor: brandColor }}
              >
                {totalItemsQuantity}
              </div>
              <div className="truncate">
                <p className="text-[10px] opacity-70">
                  {selectedProductTypesCount} loại ({totalItemsQuantity} sản phẩm)
                </p>
                <p className="text-sm font-black text-rose-400 dark:text-rose-600 truncate">{formatVND(grandTotal)}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={async () => {
                await requireAuthForAction("BUY_NOW", `/${storeSlug}/o/${offerSlug}`, () => {
                  if (!customerName && currentUser?.full_name) setCustomerName(currentUser.full_name);
                  if (!customerPhone && currentUser?.primary_phone) setCustomerPhone(currentUser.primary_phone);
                  setOrderSubmitError(null);
                  setShowCheckoutModal(true);
                });
              }}
              className="px-5 py-2.5 rounded-2xl text-xs font-black text-white shadow-md flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all"
              style={{ backgroundColor: brandColor }}
            >
              <span>ĐẶT HÀNG</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 7. CHECKOUT & DELIVERY MODAL */}
      {showCheckoutModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in">
          <div className="relative w-full max-w-xl max-h-[92vh] bg-white dark:bg-neutral-900 rounded-3xl shadow-2xl border border-neutral-200 dark:border-neutral-800 flex flex-col overflow-hidden">
            {/* Header */}
            <div className="p-5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between shrink-0 bg-white dark:bg-neutral-900">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600">
                  <ShoppingCart className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100">Xác Nhận Đặt Hàng</h3>
                  <p className="text-xs text-neutral-500">
                    {selectedProductTypesCount} loại sản phẩm • {totalItemsQuantity} sản phẩm • Tổng {formatVND(grandTotal)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="p-2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Form */}
            <form onSubmit={handlePlaceOrder} className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5">
              {/* 1. Buyer Info */}
              <div className="space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-neutral-500">1. Thông Tin Người Nhận</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Họ và tên *</label>
                    <input
                      type="text"
                      required
                      placeholder="Nguyễn Văn A"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-medium focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Số điện thoại *</label>
                    <input
                      type="tel"
                      required
                      placeholder="0912345678"
                      value={customerPhone}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        setPhoneError(null);
                      }}
                      className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-medium focus:ring-2 focus:ring-blue-500"
                    />
                    {phoneError && <p className="text-[11px] text-rose-500 mt-1">{phoneError}</p>}
                  </div>
                </div>
              </div>

              {/* 2. Fulfillment Method */}
              <div className="space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-neutral-500">2. Phương Thức Nhận Hàng</h4>
                {hasPhysicalSelected ? (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      {enabledFulfillmentMethods.includes("DELIVERY") && (
                        <button
                          type="button"
                          onClick={() => setSelectedFulfillment("DELIVERY")}
                          className={`p-3 rounded-2xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                            selectedFulfillment === "DELIVERY"
                              ? "border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/50 dark:bg-blue-950/30"
                              : "border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50"
                          }`}
                        >
                          <Truck className="w-4 h-4 text-blue-600 shrink-0" />
                          <div>
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">Giao Hàng Tận Nơi</p>
                            <p className="text-[10px] text-neutral-500">Chuyển phát tiêu chuẩn</p>
                          </div>
                        </button>
                      )}

                      {enabledFulfillmentMethods.includes("STORE_PICKUP") && (
                        <button
                          type="button"
                          onClick={() => setSelectedFulfillment("STORE_PICKUP")}
                          className={`p-3 rounded-2xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                            selectedFulfillment === "STORE_PICKUP"
                              ? "border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/50 dark:bg-blue-950/30"
                              : "border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50"
                          }`}
                        >
                          <StoreIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                          <div>
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">Nhận Tại Cửa Hàng</p>
                            <p className="text-[10px] text-emerald-600 font-bold">Miễn phí ship</p>
                          </div>
                        </button>
                      )}

                      {enabledFulfillmentMethods.includes("SHIPPING_QUOTE_LATER") && (
                        <button
                          type="button"
                          onClick={() => setSelectedFulfillment("SHIPPING_QUOTE_LATER")}
                          className={`p-3 rounded-2xl border text-left flex items-center gap-2.5 transition-all cursor-pointer col-span-2 ${
                            selectedFulfillment === "SHIPPING_QUOTE_LATER"
                              ? "border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/50 dark:bg-blue-950/30"
                              : "border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50"
                          }`}
                        >
                          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                          <div>
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">Báo Phí Giao Sau</p>
                            <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold">Người bán xác nhận phí vận chuyển sau</p>
                          </div>
                        </button>
                      )}
                    </div>

                    {/* Delivery Address or Store Pickup Notice */}
                    {effectiveFulfillment === "DELIVERY" || effectiveFulfillment === "SHIPPING_QUOTE_LATER" ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                            {effectiveFulfillment === "DELIVERY" ? "Địa chỉ nhận hàng *" : "Địa chỉ giao hàng (chờ báo phí) *"}
                          </label>
                          <div className="flex items-center gap-3">
                            {deliveryLocation.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeliveryLocation("");
                                  setGpsCoords(null);
                                }}
                                className="text-[11px] font-bold text-neutral-400 hover:text-red-500 cursor-pointer"
                              >
                                Xóa
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleGetGPSLocation}
                              disabled={isLocatingGPS}
                              className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Navigation className="w-3 h-3" />
                              <span>{isLocatingGPS ? "Đang lấy vị trí..." : "Lấy vị trí"}</span>
                            </button>
                          </div>
                        </div>
                        <textarea
                          required={effectiveFulfillment === "DELIVERY" || effectiveFulfillment === "SHIPPING_QUOTE_LATER"}
                          rows={2}
                          placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố..."
                          value={deliveryLocation}
                          onChange={(e) => setDeliveryLocation(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-medium resize-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    ) : (
                      <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1">
                        <p className="font-bold text-emerald-800 dark:text-emerald-200">Địa chỉ nhận hàng tại cửa hàng:</p>
                        <p className="text-emerald-700 dark:text-emerald-300">{currentStore.address || "Liên hệ cửa hàng để nhận địa chỉ chính xác"}</p>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1">
                    <p className="font-bold text-emerald-800 dark:text-emerald-200">Đơn dịch vụ / sản phẩm số — không cần giao hàng vật lý (Miễn phí vận chuyển)</p>
                    <p className="text-emerald-700 dark:text-emerald-300">Hình thức áp dụng: {shippingCalculation.method_name}</p>
                  </div>
                )}
              </div>

              {/* 3. Payment Method */}
              <div className="space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-neutral-500">3. Phương Thức Thanh Toán</h4>
                {compatiblePaymentMethods.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {compatiblePaymentMethods.map((method) => {
                      const labelInfo =
                        method.type === "VIETQR"
                          ? { title: "Chuyển khoản VietQR", subtitle: "Quét mã QR Napas247 tự động" }
                          : method.type === "COD"
                            ? { title: "Thanh toán khi nhận (COD)", subtitle: "Tiền mặt khi giao hàng" }
                            : method.type === "PAY_AT_STORE"
                              ? { title: "Thanh toán tại quầy", subtitle: "Tiền mặt hoặc quẹt thẻ" }
                              : { title: method.name, subtitle: method.description || "Thanh toán cho đơn hàng" };
                      return (
                        <label key={method.type} className="flex items-center gap-2.5 p-3 rounded-2xl border border-neutral-200 dark:border-neutral-700 cursor-pointer hover:bg-neutral-50">
                          <input
                            type="radio"
                            name="payment_method"
                            checked={paymentMethod === method.type}
                            onChange={() => setPaymentMethod(method.type)}
                            className="w-4 h-4 text-blue-600"
                          />
                          <div>
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">{labelInfo.title}</p>
                            <p className="text-[10px] text-neutral-500">{labelInfo.subtitle}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div role="alert" className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    Cửa hàng chưa bật phương thức thanh toán tương thích với hình thức đơn hàng này (ví dụ cần bật VietQR/Chuyển khoản).
                  </div>
                )}
              </div>

              {/* 4. Notes */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Ghi chú đơn hàng (nếu có)</label>
                <input
                  type="text"
                  placeholder="Ghi chú thời gian giao hàng, lời dặn người bán..."
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-medium"
                />
              </div>

              {/* Order Total Review */}
              <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-neutral-500">Tiền hàng:</span>
                  <span className="font-bold text-neutral-900 dark:text-neutral-100">{formatVND(subtotalAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-500">Phí giao hàng:</span>
                  <span className="font-bold text-neutral-900 dark:text-neutral-100">
                    {!hasPhysicalSelected
                      ? "Miễn phí (Không giao hàng)"
                      : selectedFulfillment === "STORE_PICKUP"
                      ? "Miễn phí"
                      : isQuoteLater
                      ? "Báo sau"
                      : shippingFee === 0
                      ? "Miễn phí (0 đ)"
                      : formatVND(shippingFee)}
                  </span>
                </div>
                <div className="flex justify-between text-sm font-black pt-2 border-t border-neutral-200 dark:border-neutral-700">
                  <span>Tổng thanh toán:</span>
                  <span className="text-rose-600 dark:text-rose-400 text-base">{formatVND(grandTotal)}</span>
                </div>
              </div>

              {orderSubmitError && (
                <div role="alert" className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300">
                  {orderSubmitError}
                </div>
              )}

              {/* Submit CTA */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmittingOrder || compatiblePaymentMethods.length === 0}
                  className="w-full py-3.5 rounded-2xl text-xs sm:text-sm font-black text-white shadow-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-98 transition-all"
                  style={{ backgroundColor: brandColor }}
                >
                  {isSubmittingOrder ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang Xử Lý Đơn Hàng...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 stroke-[3]" />
                      <span>XÁC NHẬN ĐẶT HÀNG</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR Modal */}
      <QRModal
        isOpen={showQR}
        onClose={() => setShowQR(false)}
        url={offerUrl}
        title={offer.name}
        subtitle="Quét mã QR để mở trang ưu đãi trên điện thoại"
      />

      {/* Policies Modal */}
      <StorePoliciesModal
        isOpen={showPoliciesModal}
        onClose={() => setShowPoliciesModal(false)}
        storeName={currentStore.store_name || "Cửa hàng"}
        policies={currentStore.policy_settings || {}}
        initialTab={policyInitialTab}
      />
    </div>
  );
}

export function OfferPageClient({ storeSlug, offerSlug, initialData }: OfferPageClientProps) {
  return (
    <CartProvider storeSlug={storeSlug} storeName={initialData?.store?.store_name}>
      <DirectOfferContent storeSlug={storeSlug} offerSlug={offerSlug} initialData={initialData} />
      <CartDrawer storeSlug={storeSlug} />
    </CartProvider>
  );
}
