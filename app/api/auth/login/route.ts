import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  buildAuthSessionCookie,
  getClientIp,
  loginWithPassword,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";
import { ServerDbManager } from "@/lib/server/db";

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

    const { user, rawSessionToken } = await loginWithPassword(
      {
        phone: String(body.phone || ""),
        password: String(body.password || ""),
      },
      {
        ip: getClientIp(req),
        userAgent: req.headers.get("user-agent") || undefined,
      }
    );

    let hasStore = false;
    try {
      hasStore = await ServerDbManager.actorHasStoreAsync(user.personal_actor_id);
    } catch {
      hasStore = false;
    }

    const res = NextResponse.json(
      { success: true, user, has_store: hasStore },
      { status: 200, headers: { "Cache-Control": "no-store" } }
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
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi máy chủ khi đăng nhập." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
