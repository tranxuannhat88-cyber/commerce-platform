"use client";

import { DarkSelect } from "@/components/shared/dark-select";
import { getSafeCurrentPosition } from "@/lib/client/safe-geolocation";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Store as StoreIcon,
  MapPin,
  Navigation,
  Search,
  ShoppingBag,
  ShoppingCart,
  ExternalLink,
  Package,
  Compass,
  Loader2,
  X,
} from "lucide-react";
import { VIETNAM_PROVINCES } from "@/lib/vietnam-locations";
import { useCart } from "@/components/storefront/cart-drawer";
import type { BuyerStoreCard } from "@/app/api/buyer/stores/route";

const STORAGE_LOCATION_KEY = "hinex_buyer_location_v1";
const SCAN_RADIUS_KM = 15;

interface SavedBuyerLocation {
  province?: string;
  lat?: number;
  lng?: number;
  label?: string;
  mode: "PROVINCE" | "GPS";
}

function StoreDirectoryCard({
  store,
  badge,
}: {
  store: BuyerStoreCard;
  badge?: "PURCHASED" | "NEARBY";
}) {
  const initial = (store.store_name || "S").trim().charAt(0).toUpperCase();
  const distanceLabel =
    store.match_type === "GPS" && store.distance_km !== null
      ? `Cách ~${store.distance_km} km`
      : store.province_name
        ? `Khu vực ${store.province_name}`
        : null;

  return (
    <div className="group rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-[#00A88F]/60 dark:hover:border-[#00A88F]/50 transition-all p-5 flex flex-col justify-between gap-4 shadow-xs">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {store.logo_url ? (
              <img
                src={store.logo_url}
                alt={store.store_name}
                className="w-12 h-12 rounded-2xl object-cover border border-neutral-200 dark:border-neutral-700 shrink-0 bg-neutral-100 dark:bg-neutral-800"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-[#E6F7F4] dark:bg-teal-950/60 border border-[#00A88F]/30 flex items-center justify-center text-[#007C73] dark:text-[#00D1C2] font-black text-lg shrink-0">
                {initial}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-neutral-900 dark:text-neutral-100 truncate">
                {store.store_name}
              </h3>
              <p className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 truncate">
                /s/{store.slug}
              </p>
            </div>
          </div>

          {badge === "PURCHASED" && store.order_count > 0 && (
            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70">
              <ShoppingBag className="w-3 h-3" />
              Đã mua {store.order_count} đơn
            </span>
          )}

          {badge === "NEARBY" && distanceLabel && (
            <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
              <MapPin className="w-3 h-3" />
              {distanceLabel}
            </span>
          )}
        </div>

        {store.description && (
          <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">
            {store.description}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1">
            <Package className="w-3.5 h-3.5 text-[#00A88F]" />
            <span>{store.active_offers_count} Offer đang bán</span>
          </span>
          {(store.address || store.province_name) && (
            <span className="inline-flex items-center gap-1 truncate max-w-full">
              <MapPin className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              <span className="truncate">{store.address || store.province_name}</span>
            </span>
          )}
        </div>
      </div>

      <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
        {badge === "PURCHASED" && store.last_order_at ? (
          <span className="text-[11px] text-neutral-400">
            Mua gần nhất: {new Date(store.last_order_at).toLocaleDateString("vi-VN")}
          </span>
        ) : (
          <span className="text-[11px] text-neutral-400">
            {store.province_name || "Cửa hàng HINEX"}
          </span>
        )}
        <Link
          href={`/s/${store.slug}`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-xs"
        >
          <span>Vào cửa hàng</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}

export default function BuyerStoresPage() {
  const { setIsCartOpen, totalItems } = useCart();

  const [selectedProvince, setSelectedProvince] = useState<string>("");
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; label?: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [locating, setLocating] = useState<boolean>(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [purchasedStores, setPurchasedStores] = useState<BuyerStoreCard[]>([]);
  const [nearbyStores, setNearbyStores] = useState<BuyerStoreCard[]>([]);
  const [hasUserLocation, setHasUserLocation] = useState<boolean>(false);
  const [hydratedLocation, setHydratedLocation] = useState<boolean>(false);

  // Restore saved buyer location from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_LOCATION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedBuyerLocation;
        if (parsed.mode === "GPS" && typeof parsed.lat === "number" && typeof parsed.lng === "number") {
          setGpsCoords({ lat: parsed.lat, lng: parsed.lng, label: parsed.label });
          if (parsed.province) setSelectedProvince(parsed.province);
        } else if (parsed.province) {
          setSelectedProvince(parsed.province);
        }
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydratedLocation(true);
    }
  }, []);

  const fetchStores = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const params = new URLSearchParams();
      params.set("radius_km", String(SCAN_RADIUS_KM));
      if (selectedProvince) params.set("province", selectedProvince);
      if (gpsCoords) {
        params.set("lat", String(gpsCoords.lat));
        params.set("lng", String(gpsCoords.lng));
      }
      if (searchQuery.trim()) params.set("q", searchQuery.trim());

      const res = await fetch(`/api/buyer/stores?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Không thể tải danh sách cửa hàng.");
      }
      setPurchasedStores(data.purchased_stores || []);
      setNearbyStores(data.nearby_stores || []);
      setHasUserLocation(Boolean(data.has_user_location));
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Không thể tải danh sách cửa hàng.");
    } finally {
      setLoading(false);
    }
  }, [selectedProvince, gpsCoords, searchQuery]);

  useEffect(() => {
    if (!hydratedLocation) return;
    const timer = setTimeout(() => {
      void fetchStores();
    }, 150);
    return () => clearTimeout(timer);
  }, [hydratedLocation, fetchStores]);

  const handleSelectProvince = (code: string) => {
    setLocationError(null);
    setSelectedProvince(code);
    setGpsCoords(null);
    try {
      if (code) {
        const payload: SavedBuyerLocation = { mode: "PROVINCE", province: code };
        localStorage.setItem(STORAGE_LOCATION_KEY, JSON.stringify(payload));
      } else {
        localStorage.removeItem(STORAGE_LOCATION_KEY);
      }
    } catch {
      // ignore
    }
  };

  const handleUseCurrentGps = async () => {
    setLocationError(null);
    setLocating(true);
    try {
      const { lat, lng } = await getSafeCurrentPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
      let label = "";
      let provinceCode = "";
      try {
        const res = await fetch(`/api/location/reverse?lat=${lat}&lng=${lng}`, { cache: "no-store" });
        const data = res.ok ? await res.json() : null;
        if (data?.success) {
          label = String(data.short_label || data.address || "");
          provinceCode = String(data.province_code || "");
        }
      } catch {
        // ignore
      }
      const coords = { lat, lng, label: label || undefined };
      setGpsCoords(coords);
      setSelectedProvince(provinceCode);
      try {
        const payload: SavedBuyerLocation = { mode: "GPS", lat, lng, label: label || undefined, province: provinceCode || undefined };
        localStorage.setItem(STORAGE_LOCATION_KEY, JSON.stringify(payload));
      } catch {
        // ignore
      }
    } catch {
      setLocationError("Không thể lấy vị trí tự động. Bạn hãy cấp quyền vị trí hoặc chọn Tỉnh/Thành phố bên cạnh.");
    } finally {
      setLocating(false);
    }
  };

  const handleClearLocation = () => {
    setSelectedProvince("");
    setGpsCoords(null);
    setLocationError(null);
    try {
      localStorage.removeItem(STORAGE_LOCATION_KEY);
    } catch {
      // ignore
    }
  };

  const selectedProvinceName = VIETNAM_PROVINCES.find((p) => p.code === selectedProvince)?.name;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2.5">
            <Compass className="w-6 h-6 text-[#00A88F]" />
            <span>Cửa Hàng & Mua Sắm</span>
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Xem nhanh các cửa hàng bạn đã từng mua và quét cửa hàng ở gần trong bán kính {SCAN_RADIUS_KM} km
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsCartOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-[#00A88F] text-xs font-bold text-neutral-800 dark:text-neutral-100 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <ShoppingCart className="w-4 h-4 text-[#00A88F]" />
          <span>Xem Giỏ Hàng</span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-[#00A88F] text-white">
            {totalItems}
          </span>
        </button>
      </div>

      {/* Location & Search Bar */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-3 shadow-xs">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          {/* Province Select */}
          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold text-neutral-500 dark:text-neutral-400 mb-1">
              Vị trí của bạn (Tỉnh / Thành phố)
            </label>
            <DarkSelect
              value={selectedProvince}
              options={[
                { value: "", label: "-- Chọn Tỉnh / Thành phố --" },
                ...VIETNAM_PROVINCES.map((prov) => ({ value: prov.code, label: prov.name })),
              ]}
              onChange={(val) => handleSelectProvince(val)}
            />
          </div>

          {/* GPS Button */}
          <div className="md:col-span-4">
            <span className="block text-[11px] font-bold text-neutral-500 dark:text-neutral-400 mb-1">
              Hoặc tự động lấy vị trí (quét {SCAN_RADIUS_KM} km)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={locating}
                onClick={handleUseCurrentGps}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
              >
                {locating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Navigation className="w-4 h-4" />
                )}
                <span>{locating ? "Đang lấy vị trí..." : "Lấy vị trí"}</span>
              </button>
              {(selectedProvince || gpsCoords) && (
                <button
                  type="button"
                  onClick={handleClearLocation}
                  title="Xóa vị trí đang chọn"
                  className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Search */}
          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold text-neutral-500 dark:text-neutral-400 mb-1">
              Tìm kiếm cửa hàng
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tên cửa hàng, địa chỉ..."
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:ring-2 focus:ring-[#00A88F] focus:outline-hidden"
              />
            </div>
          </div>
        </div>

        {/* Active Location Status */}
        {(gpsCoords || selectedProvinceName) && (
          <div className="flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 px-3 py-2 rounded-xl">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span>
              {gpsCoords
                ? `Đang quét cửa hàng trong bán kính ${SCAN_RADIUS_KM} km quanh ${gpsCoords.label || selectedProvinceName || "vị trí hiện tại của bạn"}.`
                : `Đang quét cửa hàng tại ${selectedProvinceName} và lân cận trong bán kính ${SCAN_RADIUS_KM} km.`}
            </span>
          </div>
        )}

        {locationError && (
          <div
            role="alert"
            className="text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 px-3 py-2 rounded-xl"
          >
            {locationError}
          </div>
        )}
      </div>

      {fetchError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300"
        >
          {fetchError}
        </div>
      )}

      {/* SECTION 1: CỬA HÀNG ĐÃ MUA */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-blue-500" />
            <span>Cửa hàng bạn đã mua ({purchasedStores.length})</span>
          </h2>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-44 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 animate-pulse"
              />
            ))}
          </div>
        ) : purchasedStores.length === 0 ? (
          <div className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-1.5">
            <StoreIcon className="w-8 h-8 text-neutral-400 mx-auto opacity-60" />
            <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
              Bạn chưa có đơn hàng nào từ các cửa hàng trên HINEX
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Sau khi đặt mua hàng tại bất kỳ cửa hàng nào, cửa hàng đó sẽ tự động hiển thị ở đây để bạn mua lại nhanh.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {purchasedStores.map((s) => (
              <StoreDirectoryCard key={s.id} store={s} badge="PURCHASED" />
            ))}
          </div>
        )}
      </section>

      {/* SECTION 2: CỬA HÀNG Ở GẦN (TRONG 15 KM) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#00A88F]" />
            <span>
              Cửa hàng ở gần trong {SCAN_RADIUS_KM} km
              {hasUserLocation ? ` (${nearbyStores.length})` : ""}
            </span>
          </h2>
        </div>

        {!hasUserLocation ? (
          <div className="p-8 rounded-2xl bg-white dark:bg-neutral-900 border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-2.5">
            <Navigation className="w-9 h-9 text-[#00A88F] mx-auto opacity-80" />
            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
              Chọn vị trí của bạn để quét cửa hàng gần đây
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
              Hãy chọn <strong>Tỉnh / Thành phố</strong> hoặc bấm <strong>Quét vị trí hiện tại (15 km)</strong> ở khung phía trên để xem các cửa hàng gần khu vực của bạn.
            </p>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-44 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 animate-pulse"
              />
            ))}
          </div>
        ) : nearbyStores.length === 0 ? (
          <div className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-1.5">
            <MapPin className="w-8 h-8 text-neutral-400 mx-auto opacity-60" />
            <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
              Chưa tìm thấy cửa hàng nào trong bán kính {SCAN_RADIUS_KM} km tại khu vực đã chọn
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Thử chọn Tỉnh / Thành phố khác hoặc xóa từ khóa tìm kiếm để xem thêm.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {nearbyStores.map((s) => (
              <StoreDirectoryCard key={s.id} store={s} badge="NEARBY" />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
