import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { assertNoBillingPayloadTampering, BillingGuardError } from "@/lib/server/billing-guard";
import { CommandError } from "@/lib/server/order-commands";
import { syncStoreWithPaymentAccounts } from "@/lib/server/store-sync-commands";

import { sanitizePublicPaymentAccounts } from "@/lib/server/public-storefront-serializer";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get("slug");

    if (slug) {
      const db = await ServerDbManager.getPublicStoreDbAsync(slug);
      const cleanSlug = slug.trim().toLowerCase();
      const store = db.stores.find((s) => s.slug?.toLowerCase() === cleanSlug || s.id === slug) || null;
      if (!store) {
        return NextResponse.json({ success: false, error: "Store not found" }, { status: 404 });
      }
      const seller = await authorizeApiActor(req, "seller");
      const ownsStore =
        seller.ok &&
        (seller.actor_id === store.owner_actor_id || seller.actor_id === store.organization_id);
      const actorId = store.owner_actor_id || store.id;
      const paymentAccounts = ownsStore
        ? (db.paymentAccounts || []).filter((pa) => pa.actor_id === actorId || pa.actor_id === store.organization_id)
        : sanitizePublicPaymentAccounts(db.paymentAccounts || [], store);
      const sellerProfile = db.sellerProfiles?.[store.id || store.owner_actor_id] || null;
      return NextResponse.json({ success: true, store, sellerProfile, paymentAccounts });
    }

    const seller = await authorizeApiActor(req, "seller");
    const db = seller.ok
      ? await ServerDbManager.getScopedDbAsync(seller.actor_id)
      : await ServerDbManager.getDbAsync();
    return NextResponse.json({ success: true, stores: db.stores });
  } catch (err: unknown) {
    console.error("GET /api/sync/store error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  try {
    if (body && typeof body === "object") {
      assertNoBillingPayloadTampering(body as Record<string, unknown>, actor.user?.platform_role === "PLATFORM_ADMIN");
    }
    if (!body?.store || typeof body.store.id !== "string") return NextResponse.json({ success: false, code: "INVALID_STORE" }, { status: 400 });
    const { result, revision } = await ServerDbManager.runStoreSyncTransactionAsync(actor.actor_id, (db) =>
      syncStoreWithPaymentAccounts(db as any, actor, body)
    );
    return NextResponse.json({
      success: true,
      revision,
      ...result,
    });
  } catch (err: unknown) {
    if (err instanceof BillingGuardError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    console.error("POST /api/sync/store transaction failed", err);
    return NextResponse.json(
      {
        success: false,
        code: "STORAGE_OR_SERVER_ERROR",
        error: "Không thể lưu dữ liệu lên máy chủ (lỗi kết nối cơ sở dữ liệu). Vui lòng thử lại.",
      },
      { status: 500 }
    );
  }
}
