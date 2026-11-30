import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError, recordPayment } from "@/lib/server/order-commands";

export async function POST(request: NextRequest) {
  const actor = await authorizeApiActor(request, "seller");
  if (!actor.ok) {
    return NextResponse.json(
      { success: false, code: actor.status === 401 ? actor.error : "SELLER_ROLE_REQUIRED", error: "Chỉ chủ shop mới có quyền xác nhận đã thu tiền đơn hàng." },
      { status: actor.status === 401 ? 401 : 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  try {
    let body: any;
    try { body = await request.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
    const operationId = body?.client_operation_id || body?.idempotency_key;
    const { result, revision } = await ServerDbManager.runTransactionAsync((db) => recordPayment(db as any, actor, {
      order_id: body?.order_id, amount: body?.amount,
      payment_method: body?.payment_method || "OTHER",
      provider_reference: body?.provider_reference || operationId,
      client_operation_id: operationId, is_simulation: true,
    }));
    return NextResponse.json({ success: true, code: "SUCCESS", ...result, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CommandError) return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
