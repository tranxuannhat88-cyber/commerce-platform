import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { AuthError, requireAuthUser } from "@/lib/server/auth-service";
import { isOrderOwnedByBuyerUser, serializeBuyerOrder } from "@/lib/server/buyer-order-serializer";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderNumber: string }> }
) {
  try {
    const { user } = await requireAuthUser(req);
    const { orderNumber } = await context.params;
    const db = await ServerDbManager.getDbAsync();
    const order = (db.orders || []).find(
      (candidate) => candidate.order_number === orderNumber || candidate.id === orderNumber
    );
    if (!order) {
      return NextResponse.json(
        { success: false, code: "ORDER_NOT_FOUND", error: "Không tìm thấy đơn hàng." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (!isOrderOwnedByBuyerUser(order, user.id)) {
      return NextResponse.json(
        { success: false, code: "FORBIDDEN_ORDER_ACCESS", error: "Bạn không có quyền xem đơn hàng này." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    const store = order.store_id
      ? (db.stores || []).find((s) => s.id === order.store_id) || null
      : null;
    return NextResponse.json(
      {
        success: true,
        order: serializeBuyerOrder(order, store, db.paymentAccounts || []),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("GET /api/buyer/orders/[orderNumber] error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
