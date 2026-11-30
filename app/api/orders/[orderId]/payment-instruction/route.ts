import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { verifyWriteOrigin, AuthError } from "@/lib/server/auth-service";
import { getAuthStore } from "@/lib/server/auth-store";
import { CommandError, issueReplacementPaymentInstruction } from "@/lib/server/order-commands";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    verifyWriteOrigin(req);
    const actor = await authorizeApiActor(req, "seller");
    if (!actor.ok) {
      return NextResponse.json(
        { success: false, code: actor.error, error: "Chỉ chủ shop mới có quyền phát hành hướng dẫn thanh toán thay thế." },
        { status: actor.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    const { orderId } = await context.params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 });
    }

    const { result, revision } = await ServerDbManager.runTransactionAsync((txDb) =>
      issueReplacementPaymentInstruction(txDb as any, actor, {
        order_id: orderId,
        payment_account_id: typeof body.payment_account_id === "string" ? body.payment_account_id : undefined,
        bank_name: typeof body.bank_name === "string" ? body.bank_name : undefined,
        account_number: typeof body.account_number === "string" ? body.account_number : undefined,
        account_holder: typeof body.account_holder === "string" ? body.account_holder : undefined,
        qr_image_url: typeof body.qr_image_url === "string" ? body.qr_image_url : undefined,
        transfer_content: typeof body.transfer_content === "string" ? body.transfer_content : undefined,
        reason: typeof body.reason === "string" ? body.reason : "",
        created_by_user_id: actor.user?.id,
      })
    );

    await getAuthStore().appendAuditLog({
      id: `audit_${crypto.randomUUID()}`,
      actor_user_id: actor.user?.id || null,
      actor_scope_id: result.order.organization_id,
      action: "ORDER_REPLACEMENT_PAYMENT_ISSUED",
      target_type: "ORDER",
      target_id: result.order.id,
      reason: typeof body.reason === "string" ? body.reason.trim() : "",
      metadata: {
        order_number: result.order.order_number,
        replacement_account_id: typeof body.payment_account_id === "string" ? body.payment_account_id : null,
      },
      ip_address: req.headers.get("x-real-ip") || null,
      created_at: new Date().toISOString(),
    });

    return NextResponse.json(
      { success: true, order: result.order, revision },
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
      { success: false, code: "STORAGE_OR_SERVER_ERROR", error: "Không thể phát hành hướng dẫn thanh toán thay thế." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
