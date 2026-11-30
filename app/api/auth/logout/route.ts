import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  buildClearAuthSessionCookie,
  logoutSession,
  readAuthSessionToken,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";

export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const token = readAuthSessionToken(req);
    await logoutSession(token);
    const res = NextResponse.json(
      { success: true },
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
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi máy chủ khi đăng xuất." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
