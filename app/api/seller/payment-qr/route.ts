import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { assertActorAccess, verifyWriteOrigin, AuthError } from "@/lib/server/auth-service";
import { ServerDbManager } from "@/lib/server/db";
import type { MediaAsset } from "@/types";

const ALLOWED_QR_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_QR_BYTES = 1_500_000;

function resolvePrivateBucket(): string {
  return (process.env.SUPABASE_STORAGE_PRIVATE_BUCKET || "").trim() || "hinex-private";
}

function getSupabaseAdminClient() {
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceRoleKey) return null;
  return { supabaseUrl, serviceRoleKey };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await authorizeApiActor(req, "seller");
    if (!actor.ok) {
      return NextResponse.json(
        { success: false, code: actor.error, error: "Chỉ chủ shop mới được xem ảnh QR riêng." },
        { status: actor.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const assetId = new URL(req.url).searchParams.get("asset_id")?.trim() || "";
    if (!assetId) {
      return NextResponse.json(
        { success: false, code: "MISSING_ASSET_ID" },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const db = (await ServerDbManager.getDbAsync()) as ReturnType<typeof ServerDbManager.getDb> & {
      media_assets?: Array<Record<string, unknown>>;
    };
    const allAssets = [
      ...((db.mediaAssets || []) as unknown as Array<Record<string, unknown>>),
      ...((db.media_assets || []) as unknown as Array<Record<string, unknown>>),
    ];
    const asset = allAssets.find((a) => a.id === assetId && a.status !== "DELETED");
    if (!asset) {
      return NextResponse.json(
        { success: false, code: "QR_ASSET_NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const ownerActor =
      (typeof asset.actor_id === "string" && asset.actor_id) ||
      (typeof asset.organization_id === "string" && asset.organization_id) ||
      "";
    const storeId = typeof asset.store_id === "string" ? asset.store_id : "";
    const matchedStore = storeId ? db.stores.find((s) => s.id === storeId) : undefined;
    const accessTargetActor = ownerActor || matchedStore?.organization_id || matchedStore?.owner_actor_id || "";
    if (!accessTargetActor) {
      return NextResponse.json(
        { success: false, code: "FORBIDDEN_QR_ACCESS" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    if (actor.user?.id) {
      await assertActorAccess(actor.user as Parameters<typeof assertActorAccess>[0], accessTargetActor);
    } else if (actor.actor_id !== accessTargetActor) {
      return NextResponse.json(
        { success: false, code: "FORBIDDEN_QR_ACCESS" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const mimeType = typeof asset.mime_type === "string" ? asset.mime_type : "image/png";
    if (typeof asset.inline_bytes_base64 === "string" && asset.inline_bytes_base64) {
      const bytes = Buffer.from(asset.inline_bytes_base64, "base64");
      return new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "Content-Type": mimeType,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const creds = getSupabaseAdminClient();
    const bucket =
      (typeof asset.storage_bucket === "string" && asset.storage_bucket) ||
      (typeof asset.bucket === "string" && asset.bucket) ||
      resolvePrivateBucket();
    const objectPath =
      (typeof asset.storage_path === "string" && asset.storage_path) ||
      (typeof asset.object_key === "string" && asset.object_key) ||
      "";

    if (creds && bucket && objectPath) {
      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(creds.supabaseUrl, creds.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await supabase.storage.from(bucket).download(objectPath);
      if (!error && data) {
        const bytes = Buffer.from(await data.arrayBuffer());
        return new NextResponse(new Uint8Array(bytes), {
          status: 200,
          headers: {
            "Content-Type": mimeType,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }

    return NextResponse.json(
      { success: false, code: "QR_IMAGE_NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const actor = await authorizeApiActor(req, "seller");
    if (!actor.ok) {
      return NextResponse.json(
        { success: false, code: actor.error, error: "Chỉ chủ shop mới được tải ảnh QR thanh toán." },
        { status: actor.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 });
    }

    const mimeType = typeof body.mime_type === "string" ? body.mime_type.trim().toLowerCase() : "";
    const fileName = typeof body.file_name === "string" ? body.file_name.trim() : "qr-code.png";
    const dataUrl = typeof body.data_url === "string" ? body.data_url.trim() : "";

    if (!ALLOWED_QR_MIME.has(mimeType)) {
      return NextResponse.json(
        { success: false, code: "INVALID_QR_MIME", error: "Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP cho mã QR cá nhân." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const prefix = `data:${mimeType};base64,`;
    const altJpgPrefix = mimeType === "image/jpeg" ? "data:image/jpg;base64," : "";
    const rawBase64 = dataUrl.startsWith(prefix)
      ? dataUrl.slice(prefix.length)
      : altJpgPrefix && dataUrl.startsWith(altJpgPrefix)
      ? dataUrl.slice(altJpgPrefix.length)
      : "";

    if (!rawBase64) {
      return NextResponse.json(
        { success: false, code: "INVALID_QR_DATA", error: "Dữ liệu ảnh QR không đúng định dạng base64." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const bytes = Buffer.from(rawBase64, "base64");
    if (bytes.length === 0 || bytes.length > MAX_QR_BYTES) {
      return NextResponse.json(
        { success: false, code: "QR_IMAGE_TOO_LARGE", error: "Ảnh QR phải có kích thước dưới 1.5 MB." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const sha256Hex = crypto.createHash("sha256").update(bytes).digest("hex");
    const assetId = `ast_qr_${crypto.randomUUID()}`;
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const now = new Date().toISOString();
    const privateBucket = resolvePrivateBucket();
    const objectKey = `actors/${actor.actor_id}/payment-qr/${assetId}.${ext}`;

    const creds = getSupabaseAdminClient();
    let storageProvider: MediaAsset["storage_provider"] = "LOCAL_MOCK";
    if (creds) {
      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(creds.supabaseUrl, creds.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: uploadError } = await supabase.storage
        .from(privateBucket)
        .upload(objectKey, bytes, { contentType: mimeType, upsert: true });
      if (uploadError) {
        return NextResponse.json(
          {
            success: false,
            code: "STORAGE_UPLOAD_FAILED",
            error: `Không thể tải ảnh QR lên Supabase Storage: ${uploadError.message}`,
          },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
      storageProvider = "SUPABASE" as MediaAsset["storage_provider"];
    }

    const { result: savedAsset } = await ServerDbManager.runTransactionAsync((txDb) => {
      txDb.mediaAssets ||= [];
      const sellerStore = txDb.stores.find(
        (s) => s.owner_actor_id === actor.actor_id || s.organization_id === actor.actor_id
      );
      const asset: MediaAsset & {
        store_id?: string;
        storage_bucket?: string;
        storage_path?: string;
        byte_size?: number;
        sha256_hex?: string;
        inline_bytes_base64?: string;
      } = {
        id: assetId,
        organization_id: actor.actor_id,
        owner_type: sellerStore ? "STORE" : "ORGANIZATION",
        owner_id: sellerStore ? sellerStore.id : actor.actor_id,
        store_id: sellerStore?.id,
        storage_provider: storageProvider,
        bucket: privateBucket,
        storage_bucket: privateBucket,
        object_key: objectKey,
        storage_path: objectKey,
        original_file_name: fileName.slice(0, 120),
        mime_type: mimeType,
        file_size: bytes.length,
        byte_size: bytes.length,
        file_extension: ext,
        visibility: "PRIVATE",
        status: "ACTIVE",
        sha256_hash: sha256Hex,
        sha256_hex: sha256Hex,
        hash_algorithm: "SHA-256",
        hashed_at: now,
        uploaded_by_user_id: actor.user?.id,
        ...(!creds ? { inline_bytes_base64: bytes.toString("base64") } : {}),
        created_at: now,
        updated_at: now,
      };
      const existingIdx = txDb.mediaAssets.findIndex((a) => a.id === asset.id);
      if (existingIdx >= 0) {
        txDb.mediaAssets[existingIdx] = { ...txDb.mediaAssets[existingIdx], ...asset };
      } else {
        txDb.mediaAssets.push(asset);
      }
      return asset;
    });

    return NextResponse.json(
      {
        success: true,
        qr_asset_id: savedAsset.id,
        qr_image_url: `/api/seller/payment-qr?asset_id=${encodeURIComponent(savedAsset.id)}`,
        storage_bucket: privateBucket,
        storage_path: objectKey,
        sha256_hash: sha256Hex,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR", error: "Không thể lưu ảnh QR cá nhân." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
