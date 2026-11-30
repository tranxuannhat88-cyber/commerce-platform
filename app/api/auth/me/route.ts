import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuthUser } from "@/lib/server/auth-service";

export async function GET(req: NextRequest) {
  try {
    const { user, session } = await requireAuthUser(req);
    return NextResponse.json(
      {
        success: true,
        user,
        session: {
          id: session.id,
          active_actor_id: session.active_actor_id,
          active_actor_type: session.active_actor_type,
          expires_at: session.expires_at,
        },
      },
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
      { success: false, code: "INTERNAL_ERROR", error: "Lỗi kiểm tra phiên." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
