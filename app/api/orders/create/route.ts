import { NextRequest, NextResponse } from "next/server";
import { normalizeServerDb, ServerDbManager } from "@/lib/server/db";
import { AuthError, requireAuthUser, verifyWriteOrigin } from "@/lib/server/auth-service";
import { CommandError, createOfferOrder } from "@/lib/server/order-commands";
import { isPostgresDriverEnabled } from "@/lib/server/pg-pool";
import { createOfferOrderPg, PostgresDriverError } from "@/lib/server/pg-db-adapter";
import { serializeBuyerOrder } from "@/lib/server/buyer-order-serializer";
import { removeBuyerCartLinesForStore } from "@/lib/server/buyer-cart-store";

export async function POST(request: NextRequest) {
  let actor: {
    ok: true;
    actor_id: string;
    role: "buyer";
    scope_id: string;
    user_id: string;
    user: { id: string };
    authMode: "session";
  };

  try {
    verifyWriteOrigin(request);
    const { user, session } = await requireAuthUser(request);
    const resolvedActorId = session.active_actor_id || user.personal_actor_id;
    actor = {
      ok: true,
      actor_id: resolvedActorId,
      role: "buyer",
      scope_id: `user:${user.id}:order`,
      user_id: user.id,
      user: { id: user.id },
      authMode: "session",
    };
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, code: "AUTH_SESSION_REQUIRED", error: "Vui lòng đăng nhập để đặt hàng." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  let input: any;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ success: false, code: "INVALID_JSON" }, { status: 400 });
  }

  try {
    if (isPostgresDriverEnabled()) {
      const { order, revision } = await createOfferOrderPg(
        normalizeServerDb,
        (db, act, payload) => createOfferOrder(db as any, act as any, payload),
        actor as any,
        input
      );
      const db = await ServerDbManager.getPublicStoreDbAsync(order.store_id || "");
      const store = order.store_id ? (db.stores || []).find((s) => s.id === order.store_id) || null : null;
      if (order.store_id) {
        const orderedLines = (order.items || []).map((it) => ({
          offer_id: it.offer_id,
          variant_id: it.variant_id,
        }));
        await removeBuyerCartLinesForStore(actor.user_id, order.store_id, orderedLines).catch(() => {});
      }
      return NextResponse.json(
        { success: true, order: serializeBuyerOrder(order, store, db.paymentAccounts || []), revision },
        { status: 201, headers: { "Cache-Control": "no-store" } }
      );
    }

    const order = ServerDbManager.runTransaction((db) =>
      createOfferOrder(db as any, actor as any, input)
    );
    if (order.store_id) {
      const orderedLines = (order.items || []).map((it) => ({
        offer_id: it.offer_id,
        variant_id: it.variant_id,
      }));
      await removeBuyerCartLinesForStore(actor.user_id, order.store_id, orderedLines).catch(() => {});
    }
    const db = ServerDbManager.getDb();
    const store = order.store_id ? (db.stores || []).find((s) => s.id === order.store_id) || null : null;
    return NextResponse.json(
      {
        success: true,
        order: serializeBuyerOrder(order, store, db.paymentAccounts || []),
        revision: ServerDbManager.getRevision(),
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof PostgresDriverError) {
      return NextResponse.json(
        { success: false, code: error.code, error: error.message },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof CommandError) {
      return NextResponse.json(
        { success: false, code: error.code, error: error.message, details: error.details },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("Order create persistence failed", error);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
