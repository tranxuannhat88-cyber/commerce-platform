import { NextRequest, NextResponse } from "next/server";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { ServerDbManager } from "@/lib/server/db";

export async function GET(req: NextRequest) {
  const actor = await authorizeApiActor(req, "guest");
  if (!actor.ok) {
    return NextResponse.json(
      { success: false, code: actor.error },
      { status: actor.status, headers: { "Cache-Control": "no-store" } }
    );
  }
  try {
    const revision = await ServerDbManager.getRevisionAsync();
    return NextResponse.json(
      { success: true, revision },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("GET /api/sync/revision error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
