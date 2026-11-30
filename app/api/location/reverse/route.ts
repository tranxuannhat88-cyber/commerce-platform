import { NextRequest, NextResponse } from "next/server";
import {
  VIETNAM_PROVINCES,
  haversineKm,
  inferProvinceFromAddress,
} from "@/lib/vietnam-locations";

interface NominatimAddress {
  house_number?: string;
  road?: string;
  neighbourhood?: string;
  quarter?: string;
  suburb?: string;
  village?: string;
  town?: string;
  city_district?: string;
  county?: string;
  city?: string;
  state?: string;
}

function buildVietnameseAddress(addr?: NominatimAddress, fallbackDisplay?: string): string {
  if (!addr) return (fallbackDisplay || "").trim();
  const street = [addr.house_number, addr.road].filter(Boolean).join(" ").trim();
  const ward = addr.suburb || addr.quarter || addr.village || addr.neighbourhood || "";
  const district = addr.city_district || addr.county || addr.town || "";
  const province = addr.city || addr.state || "";

  const parts: string[] = [];
  for (const part of [street, ward, district, province]) {
    const clean = part.trim();
    if (!clean) continue;
    if (!parts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      parts.push(clean);
    }
  }
  if (parts.length > 0) return parts.join(", ");
  return (fallbackDisplay || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !/^\d{5,6}$/.test(s) && s.toLowerCase() !== "việt nam" && s.toLowerCase() !== "vietnam")
    .slice(0, 4)
    .join(", ");
}

function nearestProvince(lat: number, lng: number) {
  let best = VIETNAM_PROVINCES[0];
  let bestDist = Infinity;
  for (const prov of VIETNAM_PROVINCES) {
    const d = haversineKm(lat, lng, prov.lat, prov.lng);
    if (d < bestDist) {
      bestDist = d;
      best = prov;
    }
  }
  return best;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get("lat"));
  const lng = Number(searchParams.get("lng"));

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return NextResponse.json(
      { success: false, error: "Tọa độ không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let address = "";
  let shortLabel = "";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&accept-language=vi&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "HINEX-Commerce/1.0 (https://app.hinex.vn)",
        "Accept-Language": "vi,en;q=0.8",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as { display_name?: string; address?: NominatimAddress };
      address = buildVietnameseAddress(data.address, data.display_name);
      const addrObj = data.address;
      if (addrObj) {
        const shortParts = [
          addrObj.suburb || addrObj.quarter || addrObj.village,
          addrObj.city_district || addrObj.county || addrObj.town,
          addrObj.city || addrObj.state,
        ].filter((v): v is string => Boolean(v && v.trim()));
        shortLabel = Array.from(new Set(shortParts)).join(", ");
      }
    }
  } catch {
    // Network timeout or blocked: fall back to nearest Vietnam province
  }

  const inferred = inferProvinceFromAddress(address) || nearestProvince(lat, lng);
  if (!address) {
    address = inferred.name;
  }
  if (!shortLabel) {
    shortLabel = address;
  }

  return NextResponse.json(
    {
      success: true,
      address,
      short_label: shortLabel,
      province_code: inferred.code,
      province_name: inferred.name,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
