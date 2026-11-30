import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json(
    {
      success: false,
      code: "GUEST_CLAIM_DISABLED",
      error: "Không hỗ trợ tự động gán đơn ẩn danh cũ theo số điện thoại.",
    },
    { status: 410, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      code: "GUEST_CLAIM_DISABLED",
      error: "Không hỗ trợ tự động gán đơn ẩn danh cũ theo số điện thoại.",
    },
    { status: 410, headers: { "Cache-Control": "no-store" } }
  );
}
