import { NextRequest, NextResponse } from "next/server";
import type { Order } from "@/types";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { acceptRfqQuotation } from "@/lib/server/rfq-commands";
import { CommandError } from "@/lib/server/order-commands";

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "guest");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  if (!isRecord(body) || typeof body.client_operation_id !== "string" || typeof body.quotation_id !== "string") return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  try {
    const { result: order, revision } = await ServerDbManager.runTransactionAsync((db) => acceptRfqQuotation(db, actor, { client_operation_id: body.client_operation_id as string, quotation_id: body.quotation_id as string }));
    return NextResponse.json({ success: true, order, revision }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code, error: err.message, ...(err.details ? { details: err.details } : {}) }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    console.error("POST /api/rfq/quotations/accept transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
