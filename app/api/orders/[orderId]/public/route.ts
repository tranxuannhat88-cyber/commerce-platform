import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import {
  AuthError,
  assertActorAccess,
  checkRateLimit,
  requireAuthUser,
  verifyWriteOrigin,
} from "@/lib/server/auth-service";
import { getAuthStore } from "@/lib/server/auth-store";
import {
  generatePublicAccessToken,
  hashPublicAccessToken,
  serializeOrderTokenLevel2,
  verifyPublicAccessToken,
  type ActivePaymentInstructionInput,
} from "@/lib/server/public-order-serializer";
import type { Order } from "@/types";

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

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

function resolveStoredTokenHash(order: Order): string | null {
  const meta = order.metadata as Record<string, unknown> | undefined;
  if (typeof meta?.public_access_token_hash === "string" && meta.public_access_token_hash) {
    return meta.public_access_token_hash;
  }
  if (typeof meta?.public_access_token === "string" && meta.public_access_token) {
    return hashPublicAccessToken(meta.public_access_token);
  }
  return null;
}

function resolveActiveInstruction(
  order: Order,
  db: ReturnType<typeof ServerDbManager.getDb>
): ActivePaymentInstructionInput | null {
  const snapshot = order.payment_snapshot;
  const replacementRaw = order.metadata?.active_payment_instruction as
    | {
        payment_account_id?: string;
        bank_name?: string;
        account_number?: string;
        account_holder?: string;
        transfer_content?: string;
      }
    | undefined;

  if (replacementRaw?.bank_name && replacementRaw?.account_number && replacementRaw?.account_holder) {
    if (replacementRaw.payment_account_id) {
      const repAcc = db.paymentAccounts.find((a) => a.id === replacementRaw.payment_account_id);
      if (repAcc && repAcc.verification_status === "SUSPENDED") return null;
    }
    return {
      is_active: true,
      is_replacement: true,
      bank_name: replacementRaw.bank_name,
      account_number: replacementRaw.account_number,
      account_holder: replacementRaw.account_holder,
      qr_image_url: `/api/orders/${encodeURIComponent(order.order_number)}/payment-qr`,
      transfer_content: replacementRaw.transfer_content || order.order_number,
    };
  }

  if (!snapshot) return null;

  const accountId =
    typeof order.metadata?.payment_account_id === "string"
      ? order.metadata.payment_account_id
      : undefined;
  const transferContent =
    typeof order.metadata?.transfer_note === "string"
      ? order.metadata.transfer_note
      : order.order_number;

  if (accountId) {
    const account = db.paymentAccounts.find((a) => a.id === accountId);
    if (!account || account.verification_status === "SUSPENDED") {
      return null;
    }
    return {
      is_active: true,
      is_replacement: false,
      bank_name: account.bank_short_name || account.bank_name,
      account_number: account.account_number,
      account_holder: account.account_name,
      qr_image_url: `/api/orders/${encodeURIComponent(order.order_number)}/payment-qr`,
      transfer_content: transferContent,
    };
  }

  const bankSnap = snapshot.bank_account_snapshot;
  if (!bankSnap) return null;

  return {
    is_active: true,
    is_replacement: false,
    bank_name: bankSnap.bank_short_name || bankSnap.bank_name,
    account_number: bankSnap.account_number,
    account_holder: bankSnap.account_name,
    qr_image_url: `/api/orders/${encodeURIComponent(order.order_number)}/payment-qr`,
    transfer_content: transferContent,
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const clientIp = getClientIp(req);
    const rl = checkRateLimit("public_order_token", clientIp, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, code: "RATE_LIMITED" },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { orderId } = await context.params;
    const token = extractOrderToken(req);
    const db = await ServerDbManager.getDbAsync();
    const order = db.orders.find(
      (candidate) => candidate.id === orderId || candidate.order_number === orderId
    );

    if (!order) {
      return NextResponse.json(
        { success: false, code: "ORDER_TOKEN_INVALID" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const storedHash = resolveStoredTokenHash(order);
    if (!verifyPublicAccessToken(token, storedHash)) {
      return NextResponse.json(
        { success: false, code: "ORDER_TOKEN_INVALID" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const activeInstruction = resolveActiveInstruction(order, db);
    return NextResponse.json(
      {
        success: true,
        order: serializeOrderTokenLevel2(order, activeInstruction),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/orders/[orderId]/public failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requireAuthUser(req);
    const { orderId } = await context.params;
    const db = await ServerDbManager.getDbAsync();
    const existingOrder = db.orders.find(
      (candidate) => candidate.id === orderId || candidate.order_number === orderId
    );
    if (!existingOrder) {
      throw new AuthError("ORDER_NOT_FOUND", "Order not found.", 404);
    }
    if (existingOrder.buyer_user_id) {
      throw new AuthError(
        "PUBLIC_TOKEN_DISABLED_FOR_ACCOUNT_ORDER",
        "Đơn hàng gắn tài khoản người mua chỉ xem qua đăng nhập tại Đơn hàng của tôi.",
        403
      );
    }

    await assertActorAccess(user, existingOrder.organization_id);

    const { token, tokenHash } = generatePublicAccessToken();
    const now = new Date().toISOString();

    const { result: updatedOrder } = await ServerDbManager.runTransactionAsync((txDb) => {
      const idx = txDb.orders.findIndex((candidate) => candidate.id === existingOrder.id);
      if (idx === -1) {
        throw new AuthError("ORDER_NOT_FOUND", "Order not found.", 404);
      }
      const existing = txDb.orders[idx];
      txDb.orders[idx] = {
        ...existing,
        metadata: {
          ...(existing.metadata || {}),
          public_access_token: undefined,
          public_access_token_hash: tokenHash,
          token_rotated_at: now,
        },
        updated_at: now,
      };
      return txDb.orders[idx];
    });

    await getAuthStore().appendAuditLog({
      id: `audit_${crypto.randomUUID()}`,
      actor_user_id: user.id,
      actor_scope_id: updatedOrder.organization_id,
      action: "ORDER_PUBLIC_TOKEN_ROTATED",
      target_type: "ORDER",
      target_id: updatedOrder.id,
      reason: "Shop owner rotated public order access token",
      ip_address: getClientIp(req),
      created_at: now,
      metadata: {
        order_number: updatedOrder.order_number,
        rotated_at: now,
      },
    });

    return NextResponse.json(
      {
        success: true,
        order_number: updatedOrder.order_number,
        public_access_token: token,
        rotated_at: now,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: error.code, error: error.message },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("POST /api/orders/[orderId]/public failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
