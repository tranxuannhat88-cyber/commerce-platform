"use client";

import React, { useState, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ResolvedPublicStoreData } from "@/lib/server/storefront-data-resolver";
import { PublicStoreHeader } from "./public-store-header";
import { PublicStoreHero } from "./public-store-hero";
import { PublicStoreSearch } from "./public-store-search";
import { PublicStoreCategories } from "./public-store-categories";
import { PublicStoreActiveOffers } from "./public-store-active-offers";
import { PublicStoreProductGrid } from "./public-store-product-grid";
import { PublicStoreTrust } from "./public-store-trust";
import { PublicStoreAbout } from "./public-store-about";
import { PublicStoreContactPolicies } from "./public-store-contact-policies";
import { PublicStoreFooter } from "./public-store-footer";
import { CartProvider, CartDrawer, useCart } from "@/components/storefront/cart-drawer";
import { useCommerceStore } from "@/lib/db/store";
import { Product, Offer, Store, CoverPositionSettings } from "@/types";
import { formatVND } from "@/lib/utils";

export interface PublicStoreCustomizationOverrides {
  logoUrl?: string;
  coverImageUrl?: string;
  coverPosition?: CoverPositionSettings;
  previewDevice?: "DESKTOP" | "TABLET" | "MOBILE";
  brandColor?: string;
  accentColor?: string;
  primaryCtaText?: string;
  secondaryCtaText?: string;
  visibleSections?: {
    categories?: boolean;
    featured_products?: boolean;
    about?: boolean;
    contact?: boolean;
    reviews?: boolean;
    policies?: boolean;
    offers?: boolean;
  };
  isEditable?: boolean;
  onEditLogo?: () => void;
  onEditBanner?: () => void;
  onEditStoreInfo?: () => void;
}

export interface PublicStoreViewProps {
  initialData?: ResolvedPublicStoreData | null;
  storeSlug: string;
  customizationOverrides?: PublicStoreCustomizationOverrides;
}

function PublicStoreInnerView({ initialData, storeSlug, customizationOverrides }: PublicStoreViewProps) {
  const router = useRouter();
  const { store: clientStore, organization: clientOrg, products: clientProducts, offers: clientOffers, reviews: clientReviews, orders: clientOrders } = useCommerceStore();
  const { addToCart, requireAuthForAction, setIsCartOpen, totalItems, subtotal } = useCart();

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const searchInputRef = useRef<HTMLDivElement>(null);

  // Determine effective store data (SSR initialData or live client state)
  const effectiveData: ResolvedPublicStoreData | null = useMemo(() => {
    if (initialData) return initialData;

    // Fallback to client-side store only inside live editor or when slug explicitly matches
    if (
      clientStore &&
      (Boolean(customizationOverrides?.isEditable) ||
        storeSlug === "auto" ||
        clientStore.slug === storeSlug ||
        clientStore.id === storeSlug)
    ) {
      if (!clientStore.store_name && !clientStore.slug) return null;

      const isOrg = clientStore.owner_actor_type === "ORGANIZATION" || Boolean(clientOrg?.id);
      const activeProducts = (clientProducts || []).filter(
        (p) => !["DISCONTINUED", "HIDDEN", "DRAFT", "ARCHIVED"].includes(p.product_status || "")
      );
      const activeOffers = (clientOffers || []).filter(
        (o) => o.status === "ACTIVE" && (o.visibility || "PUBLIC") === "PUBLIC"
      );

      const categoryMap = new Map<string, number>();
      activeProducts.forEach((p) => {
        const catName = p.category?.trim() || "Chung";
        categoryMap.set(catName, (categoryMap.get(catName) || 0) + 1);
      });
      const categories = Array.from(categoryMap.entries()).map(([name, count]) => ({
        id: name,
        name,
        count,
      }));

      const completedCount = (clientOrders || []).filter(
        (o) => o.order_status === "COMPLETED" || o.payment?.payment_status === "PAID"
      ).length;

      const pubReviews = (clientReviews || []).filter((r) => r.status === "PUBLISHED");
      const reviewCount = pubReviews.length;
      let ratingAvg: number | null = null;
      if (reviewCount > 0) {
        const totalScore = pubReviews.reduce((sum, r) => sum + (r.overall_rating || 5), 0);
        ratingAvg = Number((totalScore / reviewCount).toFixed(1));
      }

      const pubSettings = clientStore.public_settings;
      const policySettings = clientStore.policy_settings;

      const paymentMethods: string[] = [];
      if (clientStore.advanced_payment_settings?.enabled_methods?.length) {
        paymentMethods.push(...clientStore.advanced_payment_settings.enabled_methods);
      } else {
        if (clientStore.payment_settings?.enable_bank_transfer || clientStore.payment_settings?.bank_account_no) paymentMethods.push("VIETQR");
        if (clientStore.payment_settings?.enable_cod !== false) paymentMethods.push("COD");
      }

      const fulfillmentMethods: string[] = [];
      if (clientStore.advanced_fulfillment_settings?.enabled_methods?.length) {
        fulfillmentMethods.push(...clientStore.advanced_fulfillment_settings.enabled_methods);
      } else {
        if (clientStore.shipping_settings?.shipping_enabled !== false) fulfillmentMethods.push("DELIVERY");
        if (clientStore.shipping_settings?.enable_store_pickup) fulfillmentMethods.push("STORE_PICKUP");
      }

      return {
        store: clientStore,
        actorType: isOrg ? "ORGANIZATION" : "PERSONAL",
        actorDisplayName: isOrg ? clientOrg?.name || clientStore.store_name : "Cá nhân",
        isVerified: isOrg ? clientOrg?.verification_status === "VERIFIED" : clientStore.verification_status === "VERIFIED",
        activeOffers,
        activeProducts,
        categories,
        trust: {
          hasRealTrustData: reviewCount > 0 || completedCount > 0,
          ratingAverage: ratingAvg,
          ratingCount: reviewCount,
          completedTransactionsCount: completedCount,
          verifiedReviewCount: reviewCount,
        },
        contact: {
          phone: pubSettings?.show_business_phone !== false ? (pubSettings?.public_contact_phone || clientStore.phone || undefined) : undefined,
          email: pubSettings?.show_business_email !== false ? (pubSettings?.public_business_email || clientStore.email || undefined) : undefined,
          address: pubSettings?.show_full_address !== false ? (clientStore.address || undefined) : undefined,
          zaloPhone: pubSettings?.show_business_phone !== false ? (pubSettings?.public_contact_phone || clientStore.phone || undefined) : undefined,
          websiteUrl: pubSettings?.show_website !== false ? (pubSettings?.website_url || undefined) : undefined,
        },
        policies: {
          shippingPolicy: policySettings?.shipping_policy?.trim() || undefined,
          returnPolicy: policySettings?.return_policy?.trim() || undefined,
          warrantyPolicy: policySettings?.warranty_policy?.trim() || undefined,
          paymentTerms: policySettings?.payment_terms?.trim() || undefined,
        },
        paymentMethods,
        fulfillmentMethods,
      };
    }

    return null;
  }, [initialData, clientStore, clientOrg, clientProducts, clientOffers, clientReviews, clientOrders, storeSlug]);

  if (!effectiveData) {
    const isEditorPreview = Boolean(customizationOverrides?.isEditable);
    return (
      <div
        className={`${
          isEditorPreview ? "min-h-[420px] h-full" : "min-h-screen"
        } flex flex-col items-center justify-center p-6 sm:p-8 text-center bg-neutral-50 dark:bg-neutral-950 font-sans`}
      >
        <div className="w-20 h-20 rounded-3xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-4xl mb-5">
          🏬
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-neutral-900 dark:text-neutral-100">
          {isEditorPreview ? "Bạn chưa thiết lập cửa hàng" : "Cửa hàng không tồn tại"}
        </h2>
        <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-lg mt-3 mb-7">
          {isEditorPreview
            ? "Hãy tạo cửa hàng và chọn đường dẫn (/s/...) để bắt đầu tùy chỉnh giao diện và đăng bán sản phẩm."
            : "Đường dẫn cửa hàng này không tồn tại hoặc đã được thay đổi. Vui lòng kiểm tra lại đường link."}
        </p>
        <Link
          href={isEditorPreview ? "/store-settings" : "/"}
          className="px-7 py-3.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-base font-bold transition-all shadow-md"
        >
          {isEditorPreview ? "Tạo cửa hàng ngay" : "Về trang chủ"}
        </Link>
      </div>
    );
  }

  const { store, activeOffers, activeProducts, categories, trust, contact, policies, paymentMethods, fulfillmentMethods } = effectiveData;
  const brandColor = customizationOverrides?.brandColor || store.customization?.brand_color || "#00A88F";
  const accentColor = customizationOverrides?.accentColor || store.customization?.accent_color || "#00D1C2";
  const effectiveLogoUrl = customizationOverrides?.logoUrl !== undefined ? customizationOverrides.logoUrl : store.logo_url;
  const effectiveCoverUrl = customizationOverrides?.coverImageUrl !== undefined ? customizationOverrides.coverImageUrl : store.cover_image_url;
  const visibleSections = customizationOverrides?.visibleSections;

  // Filter products by category and search
  const filteredProducts = activeProducts.filter((product) => {
    // 1. Category match
    if (selectedCategory !== "ALL") {
      const matchCat = (product.category || "").trim().toLowerCase() === selectedCategory.trim().toLowerCase();
      if (!matchCat) return false;
    }

    // 2. Search query match
    if (searchQuery.trim()) {
      const query = searchQuery.trim().toLowerCase();
      const matchName = (product.name || "").toLowerCase().includes(query);
      const matchSku = (product.sku || "").toLowerCase().includes(query);
      const matchDesc = (product.description || "").toLowerCase().includes(query);
      if (!matchName && !matchSku && !matchDesc) return false;
    }

    return true;
  });

  // Filter offers by category and searchQuery (so searching Menu/Offer names surfaces matching Offers)
  const filteredOffers = activeOffers.filter((offer) => {
    if (selectedCategory !== "ALL") {
      const catNorm = selectedCategory.trim().toLowerCase();
      const matchesCat =
        (offer.category_id || "").trim().toLowerCase() === catNorm ||
        Boolean(offer.items?.some((it) => (it.category || "").trim().toLowerCase() === catNorm));
      if (!matchesCat) return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const matchName = (offer.name || "").toLowerCase().includes(q);
      const matchShort = (offer.short_description || "").toLowerCase().includes(q);
      const matchDesc = (offer.description || "").toLowerCase().includes(q);
      const matchItem = Boolean(offer.items?.some((it) => (it.name || "").toLowerCase().includes(q)));
      if (!matchName && !matchShort && !matchDesc && !matchItem) return false;
    }
    return true;
  });

  const handleOpenSearch = () => {
    searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const input = searchInputRef.current?.querySelector("input");
    input?.focus();
  };

  const handleAddToCart = (p: Product) => {
    const activeSlug = store.slug || storeSlug || "auto";
    const singleSimpleOffer = activeOffers.find(
      (o) =>
        o.status === "ACTIVE" &&
        o.offer_structure !== "MENU_CATALOG" &&
        !(o.items && o.items.length > 1) &&
        !(o.variants && o.variants.length > 0) &&
        (o.product_id === p.id || (o.items?.length === 1 && o.items[0].product_id === p.id))
    );
    if (singleSimpleOffer) {
      addToCart(singleSimpleOffer, undefined, 1, store.store_name);
      return;
    }

    const matchingOffer = activeOffers.find(
      (o) =>
        o.status === "ACTIVE" &&
        (o.product_id === p.id ||
          o.items?.some(
            (it) =>
              it.product_id === p.id ||
              it.id === p.id ||
              it.name.trim().toLowerCase() === p.name.trim().toLowerCase()
          ))
    );
    if (!matchingOffer) return;

    if (matchingOffer.is_combo) {
      addToCart(matchingOffer, undefined, 1, store.store_name);
      return;
    }

    const offerVariants =
      matchingOffer.variants?.length
        ? matchingOffer.variants
        : matchingOffer.items?.length === 1 && matchingOffer.items[0].variants?.length
        ? matchingOffer.items[0].variants
        : undefined;
    if (!matchingOffer.items || matchingOffer.items.length <= 1) {
      addToCart(matchingOffer, offerVariants?.[0], 1, store.store_name);
      return;
    }

    router.push(`/${activeSlug}/o/${matchingOffer.slug}`);
  };

  const handleBuyNow = async (_p: Product, targetOffer: Offer) => {
    const activeSlug = store.slug || storeSlug || "auto";
    const targetUrl = `/${activeSlug}/o/${targetOffer.slug}`;
    await requireAuthForAction("BUY_NOW", targetUrl, () => {
      router.push(targetUrl);
    });
  };

  return (
    <div className="min-h-screen bg-neutral-50/70 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans pb-24 selection:bg-blue-600 selection:text-white">
      {/* 1. PUBLIC HEADER */}
      <PublicStoreHeader
        storeName={store.store_name}
        storeSlug={store.slug || storeSlug || "auto"}
        brandColor={brandColor}
        onOpenSearch={handleOpenSearch}
      />

      {/* 2. STORE HERO & IDENTITY */}
      <PublicStoreHero
        storeName={store.store_name}
        storeSlug={store.slug || storeSlug || "auto"}
        logoUrl={effectiveLogoUrl}
        coverImageUrl={effectiveCoverUrl}
        coverPosition={customizationOverrides?.coverPosition || store.cover_position || store.customization?.cover_position}
        previewDevice={customizationOverrides?.previewDevice}
        description={store.description}
        actorType={effectiveData.actorType}
        location={effectiveData.contact.address || store.address}
        isVerified={effectiveData.isVerified}
        phone={effectiveData.contact.phone}
        brandColor={brandColor}
        accentColor={accentColor}
        primaryCtaText={customizationOverrides?.primaryCtaText}
        secondaryCtaText={customizationOverrides?.secondaryCtaText}
        isEditable={customizationOverrides?.isEditable}
        onEditLogo={customizationOverrides?.onEditLogo}
        onEditBanner={customizationOverrides?.onEditBanner}
        onEditStoreInfo={customizationOverrides?.onEditStoreInfo}
      />

      {/* MAIN COMMERCE CONTAINER */}
      <main
        className={`max-w-6xl mx-auto ${
          customizationOverrides?.previewDevice === "MOBILE"
            ? "px-3 py-5 space-y-6"
            : "px-4 sm:px-6 py-6 sm:py-8 space-y-8"
        }`}
      >
        {/* 3. SEARCH & 4. CATEGORIES */}
        {visibleSections?.categories !== false && (
          <div ref={searchInputRef} className="space-y-3 pt-1">
            <PublicStoreSearch
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              totalProductsCount={activeProducts.length}
            />

            <PublicStoreCategories
              categories={categories}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              brandColor={brandColor}
            />
          </div>
        )}

        {/* 5. ACTIVE OFFERS (Filtered by searchQuery & selectedCategory) */}
        {visibleSections?.offers !== false && filteredOffers.length > 0 && (
          <PublicStoreActiveOffers
            offers={filteredOffers}
            storeSlug={store.slug || storeSlug || "auto"}
            brandColor={brandColor}
            accentColor={accentColor}
            previewDevice={customizationOverrides?.previewDevice}
          />
        )}

        {/* 6. PRODUCTS & SERVICES GRID */}
        {visibleSections?.featured_products !== false && (
          <PublicStoreProductGrid
            products={filteredProducts}
            offers={activeOffers}
            storeSlug={store.slug || storeSlug || "auto"}
            brandColor={brandColor}
            onAddToCart={handleAddToCart}
            onBuyNow={handleBuyNow}
            previewDevice={customizationOverrides?.previewDevice}
          />
        )}

        {/* 7. TRUST & REPUTATION SUMMARY */}
        {visibleSections?.reviews !== false && (
          <PublicStoreTrust
            trust={trust}
            isVerified={effectiveData.isVerified}
            brandColor={brandColor}
            previewDevice={customizationOverrides?.previewDevice}
          />
        )}

        {/* 8. ABOUT STORE */}
        {visibleSections?.about !== false && (
          <PublicStoreAbout
            storeName={store.store_name}
            description={store.description}
            brandColor={brandColor}
          />
        )}

        {/* 9. CONTACT & POLICIES */}
        {visibleSections?.contact !== false && (
          <PublicStoreContactPolicies
            storeName={store.store_name}
            contact={contact}
            policies={policies}
            paymentMethods={paymentMethods}
            fulfillmentMethods={fulfillmentMethods}
            brandColor={brandColor}
            previewDevice={customizationOverrides?.previewDevice}
          />
        )}

        {/* 10. FOOTER */}
        <PublicStoreFooter storeName={store.store_name} />
      </main>

      {/* FLOATING MOBILE CART BUTTON */}
      {totalItems > 0 && (
        <div className="sm:hidden fixed bottom-4 inset-x-3 z-40 animate-in slide-in-from-bottom-4">
          <button
            onClick={() => setIsCartOpen(true)}
            className="w-full p-3.5 text-white rounded-2xl shadow-xl flex items-center justify-between font-bold text-xs transition-all cursor-pointer active:scale-98"
            style={{ backgroundColor: brandColor }}
          >
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-white text-neutral-900 flex items-center justify-center font-black text-[11px]">
                {totalItems}
              </span>
              <span>Xem giỏ hàng</span>
            </div>
            <div className="flex items-center gap-1">
              <span>{formatVND(subtotal)}</span>
              <span>→</span>
            </div>
          </button>
        </div>
      )}

      {/* CART DRAWER */}
      <CartDrawer storeSlug={store.slug || storeSlug || "auto"} />
    </div>
  );
}

export function PublicStoreView({ initialData, storeSlug, customizationOverrides }: PublicStoreViewProps) {
  return (
    <CartProvider storeSlug={storeSlug} storeName={initialData?.store?.store_name}>
      <PublicStoreInnerView
        initialData={initialData}
        storeSlug={storeSlug}
        customizationOverrides={customizationOverrides}
      />
    </CartProvider>
  );
}
