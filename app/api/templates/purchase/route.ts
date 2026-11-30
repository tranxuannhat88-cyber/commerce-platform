import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError, purchaseSimulatedTemplateLicenseCommand } from "@/lib/server/order-commands";

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) {
    return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  }
  if (actor.authMode === "session" && actor.user?.platform_role !== "PLATFORM_ADMIN") {
    return NextResponse.json(
      { success: false, code: "FORBIDDEN_BILLING_WRITE", error: "Tài khoản thường không được tự kích hoạt gói/bản quyền mẫu trả phí." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 });
  }
  try {
    const templateId = body?.templateId || body?.license?.template_id;
    const { result, revision } = await ServerDbManager.runTransactionAsync((db) =>
      purchaseSimulatedTemplateLicenseCommand(db as any, actor, { templateId })
    );
    return NextResponse.json(
      {
        success: true,
        simulation_only: true,
        revision,
        ...result,
        message: "Simulated local template license recorded successfully",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    if (err instanceof CommandError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("POST /api/templates/purchase error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) {
    return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const db = await ServerDbManager.getDbAsync();
    const licenses = (db.template_licenses || []).filter((lic) => lic.actor_id === actor.actor_id);
    return NextResponse.json({ success: true, licenses }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    console.error("GET /api/templates/purchase error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}
