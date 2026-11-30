import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { createRfqRequest, type RequestInput } from "@/lib/server/rfq-commands";
import { CommandError } from "@/lib/server/order-commands";

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
const requestTypes = ["PRODUCT_REQUEST", "SERVICE_REQUEST", "RFQ", "CUSTOM_MANUFACTURING", "REPAIR_REQUEST", "PROCUREMENT_REQUEST"] as const;
const requestVisibilities = ["PUBLIC_LINK", "PRIVATE_INVITE"] as const;
function parseRequestInput(value: Record<string, unknown>, operationId: string): RequestInput | null {
  if (typeof value.title !== "string" || !value.title.trim() || value.title.length > 200 || typeof value.description !== "string" || !value.description.trim() || !requestTypes.includes(value.request_type as typeof requestTypes[number]) || !requestVisibilities.includes(value.visibility as typeof requestVisibilities[number]) || typeof value.slug !== "string" || !value.slug.trim()) return null;
  for (const key of ["buyer_name", "buyer_phone", "buyer_email", "delivery_location", "required_date", "quotation_deadline"] as const) if (value[key] !== undefined && typeof value[key] !== "string") return null;
  if (value.target_budget !== undefined && (!Number.isSafeInteger(value.target_budget) || (value.target_budget as number) < 0)) return null;
  if (value.attachments !== undefined && (!Array.isArray(value.attachments) || value.attachments.length > 30 || value.attachments.some((attachment) => !isRecord(attachment) || typeof attachment.file_name !== "string" || typeof attachment.file_url !== "string" || (attachment.file_size !== undefined && (!Number.isSafeInteger(attachment.file_size) || (attachment.file_size as number) < 0))))) return null;
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > 100) return null;
  const items = [];
  for (const raw of value.items) {
    if (!isRecord(raw) || typeof raw.name !== "string" || !raw.name.trim() || typeof raw.unit !== "string" || !raw.unit.trim() || !Number.isSafeInteger(raw.quantity) || (raw.quantity as number) <= 0) return null;
    if (raw.description !== undefined && typeof raw.description !== "string") return null;
    if (raw.specification !== undefined && typeof raw.specification !== "string") return null;
    if (raw.target_price !== undefined && (!Number.isSafeInteger(raw.target_price) || (raw.target_price as number) < 0)) return null;
    items.push({ name: raw.name.trim(), unit: raw.unit.trim(), quantity: raw.quantity as number, description: raw.description as string | undefined, specification: raw.specification as string | undefined, target_price: raw.target_price as number | undefined });
  }
  const attachments = Array.isArray(value.attachments) ? value.attachments.map((attachment) => ({ file_name: (attachment as Record<string, unknown>).file_name as string, file_url: (attachment as Record<string, unknown>).file_url as string, file_size: (attachment as Record<string, unknown>).file_size as number | undefined, mime_type: (attachment as Record<string, unknown>).mime_type as string | undefined })) : undefined;
  if (attachments?.some((attachment) => attachment.mime_type !== undefined && typeof attachment.mime_type !== "string")) return null;
  return { client_operation_id: operationId, request_type: value.request_type as RequestInput["request_type"], visibility: value.visibility as RequestInput["visibility"], title: value.title.trim(), slug: value.slug.trim(), description: value.description.trim(), target_budget: value.target_budget as number | undefined, buyer_name: value.buyer_name as string | undefined, buyer_phone: value.buyer_phone as string | undefined, buyer_email: value.buyer_email as string | undefined, delivery_location: value.delivery_location as string | undefined, required_date: value.required_date as string | undefined, quotation_deadline: value.quotation_deadline as string | undefined, allow_partial_quote: value.allow_partial_quote === true, status: "OPEN", items, attachments: attachments?.map((attachment) => ({ ...attachment, id: `request_attachment_${Date.now()}`, request_id: "", created_at: new Date().toISOString() })) };
}

export async function GET(req: NextRequest) {
  const number = new URL(req.url).searchParams.get("request_number");
  if (number) {
    const db = await ServerDbManager.getRfqDbAsync({ requestNumber: number });
    const request = db.requests?.find((row) => row.request_number === number && row.visibility === "PUBLIC_LINK" && ["OPEN", "QUOTING"].includes(row.status));
    if (!request) return NextResponse.json({ success: false, code: "REQUEST_NOT_FOUND" }, { status: 404 });
    const { buyer_phone: _phone, buyer_email: _email, metadata: _metadata, ...publicRequest } = request;
    return NextResponse.json({ success: true, request: publicRequest, revision: db.revision ?? 0 }, { headers: { "Cache-Control": "no-store" } });
  }
  const actor = await authorizeApiActor(req, "guest");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  const db = await ServerDbManager.getRfqDbAsync({ actorScopeId: actor.scope_id });
  const requests = (db.requests || []).filter((row) => row.metadata?.buyer_guest_scope_id === actor.scope_id);
  const quotations = (db.quotations || []).filter((quote) => requests.some((request) => request.id === quote.request_id));
  return NextResponse.json({ success: true, requests, quotations, revision: db.revision ?? 0 }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "guest");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  if (!isRecord(body) || typeof body.client_operation_id !== "string" || !isRecord(body.request)) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  const requestInput = parseRequestInput(body.request, body.client_operation_id);
  if (!requestInput) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  try {
    const { result: request, revision } = await ServerDbManager.runTransactionAsync((db) => createRfqRequest(db, actor, requestInput));
    return NextResponse.json({ success: true, request, revision }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    console.error("POST /api/rfq/requests transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
