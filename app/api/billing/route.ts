import { NextRequest, NextResponse } from "next/server";
import {
  assertActorAccess,
  AuthError,
  requireAuthUser,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";
import {
  BillingGuardError,
  getBillingStore,
  handleBillingMutation,
} from "@/lib/server/billing-guard";

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireAuthUser(req);
    const requestedActor = req.nextUrl.searchParams.get("actor_id") || user.personal_actor_id;
    await assertActorAccess(user, requestedActor);

    const state = await getBillingStore().getActorBillingState(requestedActor);
    return NextResponse.json(
      { success: true, actor_id: requestedActor, ...state },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError || err instanceof BillingGuardError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi tải thông tin gói dịch vụ." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requireAuthUser(req);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_JSON", error: "Dữ liệu JSON không hợp lệ." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const requestedAction =
      typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
    const isAdminConfirmPaid =
      user.platform_role === "PLATFORM_ADMIN" && requestedAction === "CONFIRM_PAID";

    const requestedActor =
      typeof body.actor_id === "string" && body.actor_id.trim()
        ? body.actor_id.trim()
        : user.personal_actor_id;
    if (!isAdminConfirmPaid) {
      await assertActorAccess(user, requestedActor);
    }

    const result = await handleBillingMutation(user, requestedActor, body);
    return NextResponse.json(
      { success: true, ...result },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError || err instanceof BillingGuardError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi xử lý yêu cầu Billing." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
