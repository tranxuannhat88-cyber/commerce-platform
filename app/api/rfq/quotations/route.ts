import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { submitRfqQuotation, type QuoteInput } from "@/lib/server/rfq-commands";
import { CommandError } from "@/lib/server/order-commands";

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
const quoteTypes = ["PRODUCT", "SERVICE", "DIGITAL_PRODUCT"] as const;
function parseQuoteInput(value: Record<string, unknown>, operationId: string): QuoteInput | null {
  if (typeof value.request_id !== "string" || typeof value.store_id !== "string" || typeof value.guest_seller_name !== "string" || !value.guest_seller_name.trim() || typeof value.guest_phone !== "string" || !value.guest_phone.trim() || !Array.isArray(value.items) || !value.items.length || value.items.length > 100) return null;
  for (const key of ["guest_company_name", "guest_email", "lead_time", "payment_terms", "delivery_terms", "warranty", "note"] as const) if (value[key] !== undefined && typeof value[key] !== "string") return null;
  for (const key of ["discount", "tax", "shipping_fee"] as const) if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || (value[key] as number) < 0)) return null;
  const items = [];
  for (const line of value.items) {
    if (!isRecord(line) || typeof line.request_item_id !== "string" || !Number.isSafeInteger(line.unit_price) || (line.unit_price as number) < 0 || !quoteTypes.includes(line.offer_type as typeof quoteTypes[number])) return null;
    if (line.product_id !== undefined && typeof line.product_id !== "string") return null;
    if (line.product_variant_id !== undefined && typeof line.product_variant_id !== "string") return null;
    items.push({ request_item_id: line.request_item_id, unit_price: line.unit_price as number, offer_type: line.offer_type as typeof quoteTypes[number], product_id: line.product_id as string | undefined, product_variant_id: line.product_variant_id as string | undefined });
  }
  return {
    client_operation_id: operationId, request_id: value.request_id, store_id: value.store_id,
    guest_seller_name: value.guest_seller_name.trim(), guest_company_name: value.guest_company_name as string | undefined,
    guest_phone: value.guest_phone.trim(), guest_email: value.guest_email as string | undefined, currency: "VND",
    discount: (value.discount as number | undefined) ?? 0, tax: (value.tax as number | undefined) ?? 0,
    shipping_fee: (value.shipping_fee as number | undefined) ?? 0,
    lead_time: value.lead_time as string | undefined, payment_terms: value.payment_terms as string | undefined,
    delivery_terms: value.delivery_terms as string | undefined, warranty: value.warranty as string | undefined,
    note: value.note as string | undefined, status: "SUBMITTED", items,
  };
}

export async function GET(req: NextRequest) {
  const actor = await authorizeApiActor(req, "guest");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  const db = await ServerDbManager.getDbAsync();
  const ownedRequestIds = new Set((db.requests || []).filter((request) => request.metadata?.buyer_guest_scope_id === actor.scope_id).map((request) => request.id));
  return NextResponse.json({ success: true, quotations: (db.quotations || []).filter((quote) => ownedRequestIds.has(quote.request_id)), revision: db.revision ?? 0 }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 }); }
  if (!isRecord(body) || typeof body.client_operation_id !== "string" || !isRecord(body.quotation)) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  const quoteInput = parseQuoteInput(body.quotation, body.client_operation_id);
  if (!quoteInput) return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 });
  try {
    const { result: quotation, revision } = await ServerDbManager.runTransactionAsync((db) => submitRfqQuotation(db, actor, quoteInput));
    return NextResponse.json({ success: true, quotation, revision }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    if (err instanceof CommandError) return NextResponse.json({ success: false, code: err.code, error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
    console.error("POST /api/rfq/quotations transaction failed", err);
    return NextResponse.json({ success: false, code: "STORAGE_OR_SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
