import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { Order } from "@/types";
import { authorizeApiActor } from "@/lib/server/api-auth";

export async function GET(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  try {
    const { searchParams } = new URL(req.url);
    const storeSlug = searchParams.get("store_slug");
    const storeId = searchParams.get("store_id");

    const db = await ServerDbManager.getScopedDbAsync(actor.actor_id);
    const ownedStores = db.stores.filter((store) => store.owner_actor_id === actor.actor_id || store.organization_id === actor.actor_id);
    const ownedIds = new Set(ownedStores.map((store) => store.id));
    const orders = (db.orders || []).filter((order) => ownedIds.has(order.store_id || "") && (!storeId || order.store_id === storeId) && (!storeSlug || ownedStores.find((store) => store.id === order.store_id)?.slug === storeSlug));
    return NextResponse.json({ success: true, count: orders.length, orders, revision: db.revision ?? 0 });
  } catch (err: unknown) {
    console.error("GET /api/sync/orders error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return NextResponse.json({ success: false, code: "ORDER_SYNC_DISABLED", error: "Orders must be created or transitioned through server command routes." }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
