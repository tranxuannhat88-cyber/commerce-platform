import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  buildAuthSessionCookie,
  getClientIp,
  registerUser,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";

export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_JSON", error: "Dữ liệu JSON không hợp lệ." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Ignore any client-supplied platform_role or role; registerUser always enforces "USER"
    const { user, rawSessionToken } = await registerUser(
      {
        phone: String(body.phone || ""),
        password: String(body.password || ""),
        full_name: typeof body.full_name === "string" ? body.full_name : undefined,
        primary_email: typeof body.primary_email === "string" ? body.primary_email : undefined,
      },
      {
        ip: getClientIp(req),
        userAgent: req.headers.get("user-agent") || undefined,
      }
    );

    const res = NextResponse.json(
      { success: true, user },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
    res.headers.set("Set-Cookie", buildAuthSessionCookie(rawSessionToken, req));
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi máy chủ khi đăng ký." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
