import { NextRequest, NextResponse } from "next/server";
import { canIssueLocalSession, createLocalSession, existingLocalSession, localSessionCookie, sellerBootstrapAuthorized, type LocalRole } from "@/lib/server/local-auth";

export async function POST(request: NextRequest) {
  if (!canIssueLocalSession(request)) {
    return NextResponse.json({ success: false, error: "LOCAL_LOOPBACK_ONLY" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  let role: LocalRole;
  try {
    const body = await request.json();
    if (body?.role !== "guest" && body?.role !== "seller") return NextResponse.json({ success: false, error: "INVALID_ROLE" }, { status: 400 });
    role = body.role;
  } catch {
    return NextResponse.json({ success: false, error: "INVALID_JSON" }, { status: 400 });
  }
  try {
    const current = existingLocalSession(request, role);
    if (role === "seller" && !current && !sellerBootstrapAuthorized(request)) return NextResponse.json({ success: false, error: "SELLER_BOOTSTRAP_REQUIRED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const response = NextResponse.json({ success: true, role }, { headers: { "Cache-Control": "no-store" } });
    if (!current) response.headers.set("Set-Cookie", localSessionCookie(createLocalSession(role), role));
    return response;
  } catch {
    return NextResponse.json({ success: false, error: "LOCAL_SESSION_DISABLED" }, { status: 403 });
  }
}