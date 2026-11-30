import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError, transitionOrder } from "@/lib/server/order-commands";
import { PostgresDriverError } from "@/lib/server/pg-db-adapter";

export async function POST(request: NextRequest, context: { params: Promise<{ orderId: string }> }) {
  const actor = await authorizeApiActor(request, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  try {
    const { orderId } = await context.params;
    const { result: order, revision } = await ServerDbManager.runTransactionAsync((db) => transitionOrder(db as any, actor, { ...body, order_id: orderId }));
    return NextResponse.json({ success: true, order, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CommandError || error instanceof PostgresDriverError) return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
