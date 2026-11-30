import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { assertActorAccess, requireAuthUser } from "@/lib/server/auth-service";
import {
  evaluatePaymentQrAccess,
  type PublicMediaAssetRecord,
} from "@/lib/server/public-order-serializer";

function extractOrderToken(req: Request): string {
  const headerToken = req.headers.get("x-order-token")?.trim();
  if (headerToken) return headerToken;
  const auth = req.headers.get("authorization")?.trim();
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const urlToken = new URL(req.url).searchParams.get("token")?.trim();
  return urlToken || "";
}

async function readPrivateQrBytes(params: {
  asset?: PublicMediaAssetRecord | null;
  qrImageUrl?: string;
}): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const { asset, qrImageUrl } = params;

  if (asset?.inline_bytes_base64) {
    return {
      bytes: Buffer.from(asset.inline_bytes_base64, "base64"),
      mimeType: asset.mime_type || "image/png",
    };
  }

  const storageBucket =
    asset?.storage_bucket ||
    ((asset as unknown as { bucket?: string } | null)?.bucket ?? "");
  const storagePath =
    asset?.storage_path ||
    ((asset as unknown as { object_key?: string } | null)?.object_key ?? "");
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (storageBucket && storagePath && supabaseUrl && serviceRoleKey) {
    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.storage
      .from(storageBucket)
      .download(storagePath);
    if (!error && data) {
      return {
        bytes: Buffer.from(await data.arrayBuffer()),
        mimeType: asset?.mime_type || "image/png",
      };
    }
  }

  if (qrImageUrl && qrImageUrl.startsWith("data:image/")) {
    const commaIdx = qrImageUrl.indexOf(",");
    if (commaIdx > 0) {
      const header = qrImageUrl.slice(5, commaIdx);
      const mimeType = header.split(";")[0] || "image/png";
      const base64Part = qrImageUrl.slice(commaIdx + 1);
      return {
        bytes: Buffer.from(base64Part, "base64"),
        mimeType,
      };
    }
  }

  return null;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await context.params;
    const db = (await ServerDbManager.getDbAsync()) as ReturnType<typeof ServerDbManager.getDb> & {
      media_assets?: PublicMediaAssetRecord[];
    };

    const order = db.orders.find(
      (candidate) => candidate.id === orderId || candidate.order_number === orderId
    );
    if (!order) {
      return NextResponse.json(
        { success: false, code: "ORDER_NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    let isAuthorizedShopOwner = false;
    let isAuthorizedBuyer = false;
    try {
      const { user } = await requireAuthUser(req);
      if (order.buyer_user_id && order.buyer_user_id === user.id) {
        isAuthorizedBuyer = true;
      }
      try {
        await assertActorAccess(user, order.organization_id);
        isAuthorizedShopOwner = true;
      } catch {
        isAuthorizedShopOwner = false;
      }
    } catch {
      isAuthorizedShopOwner = false;
      isAuthorizedBuyer = false;
    }

    const providedToken = extractOrderToken(req);
    const replacementRaw = order.metadata?.active_payment_instruction as
      | { payment_account_id?: string; qr_image_url?: string }
      | undefined;
    const accountId =
      replacementRaw?.payment_account_id ||
      (typeof order.metadata?.payment_account_id === "string"
        ? order.metadata.payment_account_id
        : undefined);
    const paymentAccount = accountId
      ? db.paymentAccounts.find((acc) => acc.id === accountId) || null
      : null;

    const verdict = isAuthorizedBuyer
      ? paymentAccount?.verification_status === "SUSPENDED"
        ? { allowed: false as const, status: 403 as const, code: "PAYMENT_ACCOUNT_INACTIVE" }
        : { allowed: true as const }
      : evaluatePaymentQrAccess({
          order: replacementRaw
            ? {
                ...order,
                metadata: {
                  ...(order.metadata || {}),
                  payment_account_id: replacementRaw.payment_account_id,
                },
              }
            : order,
          providedToken,
          isAuthorizedShopOwner,
          paymentAccount,
        });

    if (!verdict.allowed) {
      return NextResponse.json(
        { success: false, code: verdict.code },
        { status: verdict.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const bankSnap = order.payment_snapshot?.bank_account_snapshot as
      | { qr_image_url?: string }
      | undefined;
    const extractAssetIdFromUrl = (url?: string): string | undefined => {
      if (!url) return undefined;
      const m = url.match(/[?&]asset_id=([^&]+)/);
      if (!m?.[1]) return undefined;
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    };
    const qrAssetId =
      (typeof order.metadata?.qr_asset_id === "string" && order.metadata.qr_asset_id) ||
      extractAssetIdFromUrl(replacementRaw?.qr_image_url) ||
      extractAssetIdFromUrl(paymentAccount?.qr_image_url) ||
      extractAssetIdFromUrl(bankSnap?.qr_image_url);
    const allAssets = [
      ...((db.media_assets || []) as PublicMediaAssetRecord[]),
      ...((db.mediaAssets || []) as unknown as PublicMediaAssetRecord[]),
    ];
    const asset = qrAssetId
      ? allAssets.find((m) => m.id === qrAssetId) || null
      : null;

    const qrData = await readPrivateQrBytes({
      asset,
      qrImageUrl:
        paymentAccount?.qr_image_url ||
        replacementRaw?.qr_image_url ||
        bankSnap?.qr_image_url,
    });

    if (!qrData) {
      return NextResponse.json(
        { success: false, code: "QR_IMAGE_NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    return new NextResponse(new Uint8Array(qrData.bytes), {
      status: 200,
      headers: {
        "Content-Type": qrData.mimeType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("GET /api/orders/[orderId]/payment-qr failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
