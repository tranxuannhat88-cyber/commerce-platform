import { NextRequest, NextResponse } from "next/server";
import {
  adminIssuePasswordReset,
  AuthError,
  getClientIp,
  requirePlatformAdmin,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";

export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requirePlatformAdmin(req);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, code: "INVALID_JSON", error: "Dữ liệu JSON không hợp lệ." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const result = await adminIssuePasswordReset(
      user,
      {
        target_phone: String(body.target_phone || ""),
        verification_note:
          typeof body.verification_note === "string"
            ? body.verification_note
            : undefined,
      },
      { ip: getClientIp(req) }
    );

    return NextResponse.json(
      { success: true, ...result },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi cấp mã đặt lại mật khẩu." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
