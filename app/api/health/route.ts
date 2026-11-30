import { NextResponse } from "next/server";
import { DOMAIN_CONFIG } from "@/lib/config/domain";

export async function GET() {
  const localModeEnabled =
    process.env.NODE_ENV === "development" && process.env.HINEX_LOCAL_MODE === "1";
  return NextResponse.json(
    {
      status: "ok",
      app_env: DOMAIN_CONFIG.APP_ENV,
      app_stage: DOMAIN_CONFIG.APP_STAGE,
      canonical_domain: DOMAIN_CONFIG.CANONICAL_PUBLIC_DOMAIN,
      version: "1.2.0",
      maintenance_mode: DOMAIN_CONFIG.MAINTENANCE_MODE,
      search_indexing: DOMAIN_CONFIG.PUBLIC_SEARCH_INDEXING,
      local_mode_enabled: localModeEnabled,
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
