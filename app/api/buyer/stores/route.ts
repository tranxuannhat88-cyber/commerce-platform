import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuthUser } from "@/lib/server/auth-service";
import { getPgPool, isPostgresDriverEnabled } from "@/lib/server/pg-pool";
import { ServerDbManager } from "@/lib/server/db";
import {
  findProvinceByCodeOrName,
  haversineKm,
  inferProvinceFromAddress,
  normalizeViText,
} from "@/lib/vietnam-locations";

interface RawStoreSummary {
  id: string;
  slug: string;
  store_name: string;
  logo_url?: string | null;
  description?: string | null;
  address?: string | null;
  public_settings?: {
    province?: string;
    latitude?: number;
    longitude?: number;
    show_description?: boolean;
    show_full_address?: boolean;
  } | null;
  active_offers_count: number;
}

interface PurchaseStats {
  order_count: number;
  last_order_at: string | null;
}

export interface BuyerStoreCard {
  id: string;
  slug: string;
  store_name: string;
  logo_url: string | null;
  description: string | null;
  address: string | null;
  province_code: string | null;
  province_name: string | null;
  active_offers_count: number;
  order_count: number;
  last_order_at: string | null;
  distance_km: number | null;
  match_type: "GPS" | "PROVINCE" | "AREA" | null;
}

function parseCoord(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function digitsOnly(value?: string | null): string {
  return String(value || "").replace(/\D/g, "");
}

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireAuthUser(req);

    const { searchParams } = new URL(req.url);
    const provinceParam = (searchParams.get("province") || "").trim();
    const qParam = normalizeViText(searchParams.get("q") || "");
    const rawRadius = Number(searchParams.get("radius_km") || "15");
    const radiusKm = Number.isFinite(rawRadius) ? Math.min(Math.max(rawRadius, 1), 200) : 15;

    const queryLat = parseCoord(searchParams.get("lat"));
    const queryLng = parseCoord(searchParams.get("lng"));
    const selectedProvince = findProvinceByCodeOrName(provinceParam);

    const userLat = queryLat ?? selectedProvince?.lat ?? null;
    const userLng = queryLng ?? selectedProvince?.lng ?? null;
    const hasUserLocation = userLat !== null && userLng !== null;
    const hasExactUserGps = queryLat !== null && queryLng !== null;

    const userPhoneDigits = digitsOnly(user.phone_normalized);

    let stores: RawStoreSummary[] = [];
    const purchaseMap = new Map<string, PurchaseStats>();

    if (isPostgresDriverEnabled()) {
      const pool = getPgPool();
      const [storesRes, ordersRes] = await Promise.all([
        pool.query<{
          id: string;
          slug: string;
          store_name: string;
          logo_url: string | null;
          description: string | null;
          address: string | null;
          public_settings: RawStoreSummary["public_settings"];
          active_offers_count: number;
        }>(
          `SELECT
             s.id,
             s.slug,
             s.store_name,
             s.logo_url,
             s.description,
             s.address,
             s.public_settings,
             COUNT(o.id) FILTER (
               WHERE o.status = 'ACTIVE' AND COALESCE(o.visibility, 'PUBLIC') = 'PUBLIC'
             )::int AS active_offers_count
           FROM stores s
           LEFT JOIN offers o ON o.store_id = s.id
           WHERE COALESCE(TRIM(s.slug), '') <> ''
           GROUP BY s.id
           ORDER BY s.updated_at DESC
           LIMIT 300`
        ),
        pool.query<{
          store_id: string;
          order_count: number;
          last_order_at: string | null;
        }>(
          `SELECT
             store_id,
             COUNT(*)::int AS order_count,
             MAX(created_at)::text AS last_order_at
           FROM orders
           WHERE buyer_user_id = $1
              OR ($2 <> '' AND REGEXP_REPLACE(COALESCE(customer_phone, ''), '\\D', '', 'g') = $2)
           GROUP BY store_id`,
          [user.id, userPhoneDigits]
        ),
      ]);

      stores = storesRes.rows;
      for (const row of ordersRes.rows) {
        if (!row.store_id) continue;
        purchaseMap.set(row.store_id, {
          order_count: Number(row.order_count || 0),
          last_order_at: row.last_order_at || null,
        });
      }
    } else {
      const db = await ServerDbManager.getDbAsync();
      const activeCountByStore = new Map<string, number>();
      for (const offer of db.offers || []) {
        if (offer.status === "ACTIVE" && (offer.visibility || "PUBLIC") === "PUBLIC" && offer.store_id) {
          activeCountByStore.set(offer.store_id, (activeCountByStore.get(offer.store_id) || 0) + 1);
        }
      }
      stores = (db.stores || [])
        .filter((s) => Boolean(s.slug?.trim()))
        .map((s) => ({
          id: s.id,
          slug: s.slug,
          store_name: s.store_name,
          logo_url: s.logo_url || null,
          description: s.description || null,
          address: s.address || null,
          public_settings: s.public_settings || null,
          active_offers_count: activeCountByStore.get(s.id) || 0,
        }));

      for (const ord of db.orders || []) {
        const matchUser = ord.buyer_user_id === user.id;
        const matchPhone = userPhoneDigits !== "" && digitsOnly(ord.customer_phone) === userPhoneDigits;
        if (!matchUser && !matchPhone) continue;
        if (!ord.store_id) continue;
        const prev = purchaseMap.get(ord.store_id) || { order_count: 0, last_order_at: null };
        const nextLast =
          !prev.last_order_at || (ord.created_at && ord.created_at > prev.last_order_at)
            ? ord.created_at || prev.last_order_at
            : prev.last_order_at;
        purchaseMap.set(ord.store_id, {
          order_count: prev.order_count + 1,
          last_order_at: nextLast,
        });
      }
    }

    const cards: BuyerStoreCard[] = [];
    for (const s of stores) {
      const ps = s.public_settings || {};
      const storeProv =
        findProvinceByCodeOrName(ps.province) || inferProvinceFromAddress(s.address);
      const storeLat = parseCoord(ps.latitude);
      const storeLng = parseCoord(ps.longitude);
      const hasStoreGps = storeLat !== null && storeLng !== null;

      if (qParam) {
        const hay = normalizeViText(
          `${s.store_name} ${s.description || ""} ${s.address || ""} ${storeProv?.name || ""}`
        );
        if (!hay.includes(qParam)) continue;
      }

      let distanceKm: number | null = null;
      let matchType: BuyerStoreCard["match_type"] = null;

      if (hasUserLocation && userLat !== null && userLng !== null) {
        if (hasStoreGps && storeLat !== null && storeLng !== null) {
          distanceKm = haversineKm(userLat, userLng, storeLat, storeLng);
          if (distanceKm <= radiusKm) {
            matchType = "GPS";
          }
        } else if (storeProv) {
          if (selectedProvince && storeProv.code === selectedProvince.code) {
            distanceKm = hasExactUserGps
              ? haversineKm(userLat, userLng, storeProv.lat, storeProv.lng)
              : 0;
            matchType = "PROVINCE";
          } else {
            const areaDist = haversineKm(userLat, userLng, storeProv.lat, storeProv.lng);
            if (areaDist <= radiusKm) {
              distanceKm = areaDist;
              matchType = "AREA";
            }
          }
        }
      }

      const purchase = purchaseMap.get(s.id);
      cards.push({
        id: s.id,
        slug: s.slug,
        store_name: s.store_name,
        logo_url: s.logo_url || null,
        description: ps.show_description === false ? null : s.description || null,
        address: ps.show_full_address === false ? (storeProv?.name || null) : s.address || null,
        province_code: storeProv?.code || null,
        province_name: storeProv?.name || null,
        active_offers_count: s.active_offers_count,
        order_count: purchase?.order_count || 0,
        last_order_at: purchase?.last_order_at || null,
        distance_km: distanceKm,
        match_type: matchType,
      });
    }

    const purchasedStores = cards
      .filter((c) => c.order_count > 0)
      .sort((a, b) => {
        if (a.last_order_at && b.last_order_at && a.last_order_at !== b.last_order_at) {
          return a.last_order_at < b.last_order_at ? 1 : -1;
        }
        return b.order_count - a.order_count;
      });

    const nearbyStores = hasUserLocation
      ? cards
          .filter((c) => c.match_type !== null)
          .sort((a, b) => {
            const rank = (m: BuyerStoreCard["match_type"]) => (m === "GPS" ? 0 : m === "PROVINCE" ? 1 : 2);
            const rDiff = rank(a.match_type) - rank(b.match_type);
            if (rDiff !== 0) return rDiff;
            const dA = a.distance_km ?? 9999;
            const dB = b.distance_km ?? 9999;
            if (dA !== dB) return dA - dB;
            return b.active_offers_count - a.active_offers_count;
          })
      : [];

    return NextResponse.json(
      {
        success: true,
        radius_km: radiusKm,
        selected_province: selectedProvince
          ? { code: selectedProvince.code, name: selectedProvince.name }
          : null,
        has_user_location: hasUserLocation,
        purchased_stores: purchasedStores,
        nearby_stores: nearbyStores,
        total_stores_count: cards.length,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("GET /api/buyer/stores error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR", error: "Không thể tải danh sách cửa hàng." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
