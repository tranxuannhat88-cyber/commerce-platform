import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { PhoneNormalizationService } from "@/lib/auth/phone";
import { checkRateLimit } from "@/lib/server/auth-service";
import { serializeOrderLookupSummary } from "@/lib/server/public-order-serializer";

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

async function handleLookup(req: Request, orderNumberRaw: string, phoneRaw: string) {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit("public_order_lookup", clientIp, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        success: false,
        code: "RATE_LIMITED",
        error: "Bạn đã thử tra cứu quá nhiều lần. Vui lòng thử lại sau.",
      },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  const orderNumber = orderNumberRaw.trim();
  const phone = phoneRaw.trim();
  if (!orderNumber || !phone || !PhoneNormalizationService.isValidPhone(phone)) {
    return NextResponse.json(
      {
        success: false,
        code: "ORDER_LOOKUP_FAILED",
        error: "Không tìm thấy đơn hàng khớp với thông tin đã nhập.",
      },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const normalizedPhone = PhoneNormalizationService.normalize(phone);
  const db = await ServerDbManager.getDbAsync();
  const order = db.orders.find(
    (candidate) =>
      (candidate.order_number === orderNumber || candidate.id === orderNumber) &&
      PhoneNormalizationService.normalize(candidate.customer_phone || "") === normalizedPhone
  );

  if (!order) {
    return NextResponse.json(
      {
        success: false,
        code: "ORDER_LOOKUP_FAILED",
        error: "Không tìm thấy đơn hàng khớp với thông tin đã nhập.",
      },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      success: true,
      order: serializeOrderLookupSummary(order),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const orderNumber = url.searchParams.get("order_number") || "";
    const phone = url.searchParams.get("phone") || "";
    return await handleLookup(req, orderNumber, phone);
  } catch (error) {
    console.error("GET /api/orders/lookup failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const orderNumber = typeof body?.order_number === "string" ? body.order_number : "";
    const phone = typeof body?.phone === "string" ? body.phone : "";
    return await handleLookup(req, orderNumber, phone);
  } catch (error) {
    console.error("POST /api/orders/lookup failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
