import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { applyTemplateToStoreCommand, CommandError } from "@/lib/server/order-commands";

export async function POST(req: NextRequest) {
  const actor = await authorizeApiActor(req, "seller");
  if (!actor.ok) {
    return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  }
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 });
  }
  try {
    const { result, revision } = await ServerDbManager.runTransactionAsync((db) => applyTemplateToStoreCommand(db as any, actor, body));
    return NextResponse.json(
      {
        success: true,
        revision,
        ...result,
        message: `Template ${result.appliedTemplate.name} applied successfully.`,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    if (err instanceof CommandError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("POST /api/templates/apply error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}
