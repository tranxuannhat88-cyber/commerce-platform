import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { CommandError, restockProduct } from "@/lib/server/order-commands";
import { PostgresDriverError } from "@/lib/server/pg-db-adapter";

export async function POST(request: NextRequest) {
  const actor = await authorizeApiActor(request, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let input: any;
  try { input = await request.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  try {
    const { result, revision } = await ServerDbManager.runCatalogTransactionAsync(actor.actor_id, actor.scope_id, (db) => restockProduct(db as any, actor, input));
    return NextResponse.json({ success: true, result, revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CommandError || error instanceof PostgresDriverError) return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
