import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { getPgPool, isPostgresDriverEnabled } from "@/lib/server/pg-pool";
import {
  evaluatePublicMediaAccess,
  type PublicMediaAssetRecord,
} from "@/lib/server/public-order-serializer";

async function loadPublicAssetMetadata(assetId: string): Promise<{
  asset: PublicMediaAssetRecord | null;
  storeIsActive?: boolean;
  productStatus?: string;
}> {
  if (isPostgresDriverEnabled() && process.env.DATABASE_URL) {
    const pool = getPgPool();
    const res = await pool.query(
      `SELECT m.id, m.actor_id, m.store_id, m.product_id, m.order_id, m.visibility,
              m.storage_bucket, m.storage_path, m.mime_type, m.byte_size, m.sha256_hex, m.status,
              (s.public_settings->>'is_active')::boolean AS store_is_active, p.product_status
       FROM media_assets m
       LEFT JOIN stores s ON s.id = m.store_id
       LEFT JOIN products p ON p.id = m.product_id
       WHERE m.id = $1
       LIMIT 1`,
      [assetId]
    );
    const row = res.rows[0];
    if (!row) return { asset: null };
    return {
      asset: row as PublicMediaAssetRecord,
      storeIsActive: row.store_is_active ?? undefined,
      productStatus: row.product_status ?? undefined,
    };
  }

  const db = (await ServerDbManager.getDbAsync()) as unknown as {
    media_assets?: PublicMediaAssetRecord[];
    stores?: Array<{ id: string; is_active?: boolean }>;
    products?: Array<{ id: string; product_status?: string }>;
  };
  const asset = (db.media_assets || []).find((a) => a.id === assetId) || null;
  if (!asset) return { asset: null };
  const store = asset.store_id
    ? (db.stores || []).find((s) => s.id === asset.store_id)
    : undefined;
  const product = asset.product_id
    ? (db.products || []).find((p) => p.id === asset.product_id)
    : undefined;
  return {
    asset,
    storeIsActive: store?.is_active,
    productStatus: product?.product_status,
  };
}

async function readAssetBytes(asset: PublicMediaAssetRecord): Promise<Buffer | null> {
  if (asset.inline_bytes_base64) {
    return Buffer.from(asset.inline_bytes_base64, "base64");
  }
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (supabaseUrl && serviceRoleKey) {
    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.storage
      .from(asset.storage_bucket)
      .download(asset.storage_path);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }
  return null;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  try {
    const { assetId } = await context.params;
    const { asset, storeIsActive, productStatus } = await loadPublicAssetMetadata(assetId);
    const verdict = evaluatePublicMediaAccess(asset, { storeIsActive, productStatus });

    if (!verdict.allowed) {
      return NextResponse.json(
        { success: false, code: verdict.code },
        { status: verdict.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    const bytes = await readAssetBytes(asset!);
    if (!bytes) {
      return NextResponse.json(
        { success: false, code: "MEDIA_CONTENT_UNAVAILABLE" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": asset!.mime_type || "application/octet-stream",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("GET /api/media/public/[assetId] failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
