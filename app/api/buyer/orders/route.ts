import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { AuthError, requireAuthUser } from "@/lib/server/auth-service";
import { isOrderOwnedByBuyerUser, serializeBuyerOrder } from "@/lib/server/buyer-order-serializer";

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireAuthUser(req);
    const db = await ServerDbManager.getBuyerOrdersDbAsync(user.id);
    const storeById = new Map((db.stores || []).map((s) => [s.id, s]));
    const myOrders = (db.orders || [])
      .filter((order) => isOrderOwnedByBuyerUser(order, user.id))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((order) =>
        serializeBuyerOrder(
          order,
          order.store_id ? storeById.get(order.store_id) || null : null,
          db.paymentAccounts || []
        )
      );

    return NextResponse.json(
      { success: true, count: myOrders.length, orders: myOrders },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("GET /api/buyer/orders error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
