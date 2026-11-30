import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError, createExpenseCommand } from "@/lib/server/order-commands";

export async function POST(request: NextRequest) {
  const actor = await authorizeApiActor(request, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  try {
    const { result, revision } = await ServerDbManager.runTransactionAsync((db) => createExpenseCommand(db as any, actor, body));
    return NextResponse.json({ success: true, ...result, revision }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CommandError) return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
