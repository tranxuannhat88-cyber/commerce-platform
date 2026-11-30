import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAuthUser, verifyWriteOrigin } from "@/lib/server/auth-service";
import {
  addBuyerCartLineForStore,
  clearBuyerCartForStore,
  getAllBuyerCartsForUser,
  getBuyerCartForStore,
  saveBuyerCartForStore,
} from "@/lib/server/buyer-cart-store";

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireAuthUser(req);
    const includeAll = req.nextUrl.searchParams.get("all");
    if (includeAll === "true" || includeAll === "1") {
      const groups = await getAllBuyerCartsForUser(user.id);
      return NextResponse.json(
        { success: true, groups },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }
    const storeSlug = req.nextUrl.searchParams.get("store_slug") || "";
    if (!storeSlug.trim()) {
      return NextResponse.json(
        { success: false, code: "STORE_SLUG_REQUIRED", error: "Thiếu mã cửa hàng." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    const cart = await getBuyerCartForStore(user.id, storeSlug);
    return NextResponse.json(
      { success: true, ...cart },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (err instanceof Error && err.message === "STORE_NOT_FOUND") {
      return NextResponse.json(
        { success: false, code: "STORE_NOT_FOUND", error: "Cửa hàng không tồn tại." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("GET /api/buyer/cart error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requireAuthUser(req);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const storeSlug = typeof body?.store_slug === "string" ? body.store_slug.trim() : "";
    if (!storeSlug) {
      return NextResponse.json(
        { success: false, code: "STORE_SLUG_REQUIRED", error: "Thiếu mã cửa hàng." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (body?.mode === "ADD" && body.item && typeof body.item === "object") {
      const itemRec = body.item as Record<string, unknown>;
      const offerId = typeof itemRec.offer_id === "string" ? itemRec.offer_id.trim() : "";
      if (!offerId) {
        return NextResponse.json(
          { success: false, code: "INVALID_CART_ITEM", error: "Thiếu offer_id." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }
      const cart = await addBuyerCartLineForStore(user.id, storeSlug, {
        offer_id: offerId,
        offer_item_id: typeof itemRec.offer_item_id === "string" ? itemRec.offer_item_id : undefined,
        variant_id: typeof itemRec.variant_id === "string" ? itemRec.variant_id : undefined,
        quantity: typeof itemRec.quantity === "number" ? itemRec.quantity : 1,
      });
      return NextResponse.json(
        { success: true, ...cart },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const cart = await saveBuyerCartForStore(user.id, storeSlug, body?.items ?? []);
    return NextResponse.json(
      { success: true, ...cart },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (err instanceof Error && err.message === "STORE_NOT_FOUND") {
      return NextResponse.json(
        { success: false, code: "STORE_NOT_FOUND", error: "Cửa hàng không tồn tại." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("PUT /api/buyer/cart error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const { user } = await requireAuthUser(req);
    const storeSlug = req.nextUrl.searchParams.get("store_slug") || "";
    if (!storeSlug.trim()) {
      return NextResponse.json(
        { success: false, code: "STORE_SLUG_REQUIRED" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    await clearBuyerCartForStore(user.id, storeSlug);
    return NextResponse.json(
      { success: true },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("DELETE /api/buyer/cart error:", err);
    return NextResponse.json(
      { success: false, code: "STORAGE_OR_SERVER_ERROR" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
