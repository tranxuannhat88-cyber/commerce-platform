"use client";

import React from "react";
import Link from "next/link";
import { Sparkles, ArrowRight, Package, ListOrdered, Tag } from "lucide-react";
import { Offer } from "@/types";
import { formatVND } from "@/lib/utils";
import { AppUrlService } from "@/lib/services/url";

interface PublicStoreActiveOffersProps {
  offers: Offer[];
  storeSlug: string;
  brandColor?: string;
  accentColor?: string;
  previewDevice?: "DESKTOP" | "TABLET" | "MOBILE";
}

export function PublicStoreActiveOffers({
  offers,
  storeSlug,
  brandColor = "#00A88F",
  accentColor = "#00D1C2",
  previewDevice,
}: PublicStoreActiveOffersProps) {
  if (!offers || offers.length === 0) {
    return null;
  }

  const gridClass =
    previewDevice === "MOBILE"
      ? "grid grid-cols-1 gap-3.5"
      : previewDevice === "TABLET"
      ? "grid grid-cols-2 gap-4"
      : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5";

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5" style={{ color: brandColor }} />
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-neutral-100 tracking-tight">
            Ưu Đãi & Offer Đang Mở
          </h2>
          <span className="text-xs font-semibold text-neutral-400">({offers.length})</span>
        </div>
      </div>

      <div className={gridClass}>
        {offers.map((offer) => {
          const isCombo = Boolean(offer.is_combo && offer.items && offer.items.length > 0);
          const isCatalog = !isCombo && (offer.offer_structure === "MENU_CATALOG" || (offer.items && offer.items.length > 1));
          const itemPrices = (offer.items || [])
            .map((it) => Number(it.price) || 0)
            .filter((p) => p > 0);
          const minCatalogPrice =
            isCatalog && itemPrices.length > 0 ? Math.min(...itemPrices) : offer.price;
          const displayImage = offer.image_url || (offer.items && offer.items.length > 0 && offer.items[0].image_url);
          const offerHref = `/${storeSlug}/o/${offer.slug}`;
          const itemCount = offer.items?.length || 1;
          const comboOriginal = offer.combo_original_total || offer.compare_at_price;
          const comboDiscountPct = Number(offer.combo_discount_percent || 0);

          return (
            <Link
              key={offer.id}
              href={offerHref}
              className="group bg-white dark:bg-neutral-900 rounded-2xl sm:rounded-3xl border border-neutral-200/90 dark:border-neutral-800 hover:border-[#00A88F]/80 dark:hover:border-[#00A88F]/80 shadow-xs hover:shadow-lg transition-all duration-300 flex flex-col justify-between overflow-hidden cursor-pointer"
            >
              <div>
                {/* Offer Image */}
                <div className="relative aspect-16/10 bg-neutral-100 dark:bg-neutral-800 overflow-hidden flex items-center justify-center">
                  {displayImage ? (
                    <img
                      src={displayImage}
                      alt={offer.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-neutral-400 bg-neutral-100/80 dark:bg-neutral-800/80">
                      <Package className="w-8 h-8 mb-1 opacity-40" />
                      <span className="text-[10px] font-medium opacity-60">Chưa có hình ảnh</span>
                    </div>
                  )}

                  {/* Badges */}
                  <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                    {isCombo ? (
                      <>
                        <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-purple-700 text-white backdrop-blur-md flex items-center gap-1 shadow-xs">
                          <ListOrdered className="w-3 h-3" />
                          <span>COMBO ({itemCount} SP)</span>
                        </span>
                        {comboDiscountPct > 0 && (
                          <span className="px-2 py-1 rounded-lg text-[10px] font-black bg-rose-600 text-white shadow-xs">
                            -{comboDiscountPct}%
                          </span>
                        )}
                      </>
                    ) : isCatalog ? (
                      <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#007C73] text-white backdrop-blur-md flex items-center gap-1 shadow-xs">
                        <ListOrdered className="w-3 h-3" />
                        <span>OFFER ({itemCount} MỤC)</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#0D1B2A]/90 text-white backdrop-blur-md flex items-center gap-1 shadow-xs">
                        <span>{offer.offer_type === "PRODUCT" ? "📦 SẢN PHẨM" : "🛠️ DỊCH VỤ"}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Body Details */}
                <div className="p-4 space-y-2">
                  <h3 className="font-bold text-sm sm:text-base text-neutral-900 dark:text-neutral-100 line-clamp-1 group-hover:text-[#007C73] dark:group-hover:text-[#00D1C2] transition-colors">
                    {offer.name}
                  </h3>

                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-lg sm:text-xl font-black" style={{ color: brandColor }}>
                      {isCombo ? formatVND(offer.price) : isCatalog ? `Từ ${formatVND(minCatalogPrice)}` : formatVND(offer.price)}
                    </span>
                    {isCombo && comboOriginal && comboOriginal > offer.price ? (
                      <span className="text-xs sm:text-sm text-neutral-400 line-through">
                        {formatVND(comboOriginal)}
                      </span>
                    ) : offer.compare_at_price ? (
                      <span className="text-xs sm:text-sm text-neutral-400 line-through">
                        {formatVND(offer.compare_at_price)}
                      </span>
                    ) : null}
                    {offer.service_unit && !isCombo && (
                      <span className="text-xs sm:text-sm text-neutral-400">/{offer.service_unit}</span>
                    )}
                  </div>

                  {offer.short_description && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                      {offer.short_description}
                    </p>
                  )}
                </div>
              </div>

              {/* Bottom Action */}
              <div className="p-4 pt-0">
                <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-xs font-bold" style={{ color: brandColor }}>
                  <span>Xem chi tiết & Đặt mua</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
