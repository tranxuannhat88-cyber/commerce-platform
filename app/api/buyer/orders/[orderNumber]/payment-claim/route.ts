import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { AuthError, requireAuthUser, verifyWriteOrigin } from "@/lib/server/auth-service";
import { getAuthStore } from "@/lib/server/auth-store";
import { serializeBuyerOrder } from "@/lib/server/buyer-order-serializer";
import { CommandError, recordBuyerPaymentClaim } from "@/lib/server/order-commands";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderNumber: string }> }
) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requireAuthUser(req);
    const { orderNumber } = await context.params;
    const body = await req.json().catch(() => ({}));
    const note = typeof body?.note === "string" ? body.note : undefined;

    const { result, revision } = await ServerDbManager.runTransactionAsync((txDb) =>
      recordBuyerPaymentClaim(txDb as any, {
        order_id_or_number: orderNumber,
        buyer_user_id: user.id,
        note,
      })
    );

    const db = await ServerDbManager.getDbAsync();
    const store = db.stores.find((s) => s.id === result.order.store_id) || null;
    await getAuthStore().appendAuditLog({
      id: `audit_${crypto.randomUUID()}`,
      actor_user_id: user.id,
      actor_scope_id: result.order.organization_id,
      action: "BUYER_PAYMENT_CLAIMED",
      target_type: "ORDER",
      target_id: result.order.id,
      reason: note || "Khách báo đã chuyển khoản",
      metadata: { order_number: result.order.order_number },
      ip_address: req.headers.get("x-real-ip") || null,
      created_at: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        success: true,
        order: serializeBuyerOrder(result.order, store, db.paymentAccounts),
        revision,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError || err instanceof CommandError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR", error: "Không thể ghi nhận thông báo chuyển khoản." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
