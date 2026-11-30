import { NextRequest, NextResponse } from "next/server";
import { StorefrontDataResolver } from "@/lib/server/storefront-data-resolver";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const slug = new URL(req.url).searchParams.get("slug")?.trim();
    if (!slug) {
      return NextResponse.json(
        { success: false, code: "MISSING_SLUG", error: "Missing slug parameter" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const resolved = await StorefrontDataResolver.resolvePublicStore(slug);
    if (!resolved) {
      return NextResponse.json(
        { success: false, code: "STORE_NOT_FOUND", error: "Store not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const paymentAccounts = resolved.paymentAccounts || [];

    return NextResponse.json(
      {
        success: true,
        store: resolved.store,
        offers: resolved.activeOffers,
        products: resolved.activeProducts,
        categories: resolved.categories,
        contact: resolved.contact,
        policies: resolved.policies,
        trust: resolved.trust,
        paymentAccounts,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    console.error("GET /api/storefront/store error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR", error: "Internal Server Error" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
