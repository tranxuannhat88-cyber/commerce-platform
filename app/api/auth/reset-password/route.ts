import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  buildClearAuthSessionCookie,
  completePasswordReset,
  getClientIp,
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

    await completePasswordReset(
      {
        phone: String(body.phone || ""),
        reset_code: String(body.reset_code || ""),
        new_password: String(body.new_password || ""),
      },
      { ip: getClientIp(req) }
    );

    const res = NextResponse.json(
      { success: true, message: "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại." },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
    res.headers.set("Set-Cookie", buildClearAuthSessionCookie(req));
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi đặt lại mật khẩu." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
