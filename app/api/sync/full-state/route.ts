import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { Store, Offer, Product, ActorPaymentAccount, Order, Organization, PersonalActor } from "@/types";
import { authorizeApiActor } from "@/lib/server/api-auth";
import { withAuthoritativeOfferAvailability } from "@/lib/server/offer-mapping";

export async function GET(req: NextRequest) {
  const requestedActor = new URL(req.url).searchParams.get("actor_id");
  const actor = await authorizeApiActor(req, "seller", requestedActor);
  if (!actor.ok) return NextResponse.json({ success: false, code: actor.error }, { status: actor.status, headers: { "Cache-Control": "no-store" } });
  try {
    const db = await ServerDbManager.getScopedDbAsync(actor.actor_id);

    // Primary store & seller: isolate ORGANIZATION vs PERSONAL scope so an owner's Org store never shadows their Personal store
    const isOrgContext = db.stores.some(
      (s) => s.owner_actor_type === "ORGANIZATION" && s.organization_id === actor.actor_id
    );
    const ownedStores = isOrgContext
      ? db.stores.filter(
          (s) => s.owner_actor_type === "ORGANIZATION" && s.organization_id === actor.actor_id
        )
      : db.stores.filter(
          (s) =>
            s.owner_actor_type !== "ORGANIZATION" &&
            (s.owner_actor_id === actor.actor_id || s.organization_id === actor.actor_id)
        );
    const store =
      ownedStores.find((s) => s.slug && s.slug !== "auto") ||
      ownedStores[0] ||
      null;
    if (!store) {
      const paymentAccounts = (db.paymentAccounts || []).filter((pa) => pa.actor_id === actor.actor_id);
      const sellerProfile = db.sellerProfiles?.[actor.actor_id] || null;
      return NextResponse.json({
        success: true,
        actor_id: actor.actor_id,
        store: null,
        offers: [],
        products: [],
        orders: [],
        inventory: [],
        inventoryMovements: [],
        ledger: (db.ledger || []).filter((entry) => entry.organization_id === actor.actor_id),
        expenses: (db.expenses || []).filter((exp) => exp.organization_id === actor.actor_id),
        templateLicenses: (db.template_licenses || []).filter((lic) => lic.actor_id === actor.actor_id),
        paymentAccounts: paymentAccounts || [],
        organizations: db.organizations || [],
        sellerProfile,
        reviews: db.reviews || [],
        quotations: (db.quotations || []).filter((q) => q.seller_user_id === actor.actor_id || q.seller_organization_id === actor.actor_id),
        last_updated_at: db.last_updated_at,
        revision: db.revision ?? 0,
      });
    }
    const sellerProfile = db.sellerProfiles?.[store.id || store.owner_actor_id] || db.sellerProfiles?.[actor.actor_id] || null;
    const paymentAccounts = (db.paymentAccounts || []).filter((pa) => pa.actor_id === (store.owner_actor_id || store.id));

    return NextResponse.json({
      success: true,
      actor_id: actor.actor_id,
      store,
      offers: (db.offers || []).filter((offer) => offer.store_id === store.id).map((offer) => withAuthoritativeOfferAvailability(db, offer)),
      products: (db.products || []).filter((product) => product.store_id === store.id),
      orders: (db.orders || []).filter((order) => order.store_id === store.id),
      inventory: (db.products || []).filter((product) => product.store_id === store.id && product.inventory_tracking === true).flatMap((product) => {
        const targets = product.variants?.length ? product.variants.map((variant) => ({
          id: `${product.id}:${variant.id}`, variant_id: variant.id, variant_name: variant.name,
          on_hand: Number(variant.on_hand_quantity), reserved: Number(variant.reserved_quantity), available: Number(variant.on_hand_quantity) - Number(variant.reserved_quantity),
        })) : [{ id: `${product.id}:DEFAULT`, variant_id: undefined, variant_name: undefined, on_hand: Number(product.on_hand_quantity), reserved: Number(product.reserved_quantity), available: Number(product.available_quantity) }];
        return targets.map((target) => ({ id: target.id, organization_id: product.organization_id, offer_id: product.id, offer_name: product.name, variant_id: target.variant_id, variant_name: target.variant_name, warehouse_id: product.warehouse_id || "warehouse_local_default", on_hand: target.on_hand, reserved: target.reserved, available: target.available, minimum_stock: product.low_stock_threshold || 0, updated_at: product.updated_at || new Date(0).toISOString() }));
      }),
      inventoryMovements: (db.inventoryMovements || []).filter((movement) => movement.store_id === store.id).map((movement) => {
        const product = db.products.find((row) => row.id === movement.product_id);
        const variant = product?.variants?.find((row) => row.id === movement.product_variant_id);
        const type = movement.movement_type === "RESTOCK" ? "PURCHASE" : movement.movement_type;
        const quantity = movement.movement_type === "SALE" || movement.movement_type === "RESERVATION" ? -movement.quantity : movement.quantity;
        return {
          id: movement.id, organization_id: movement.organization_id, inventory_item_id: `${movement.product_id || "unknown"}:${movement.product_variant_id || "DEFAULT"}`,
          product_id: movement.product_id, product_variant_id: movement.product_variant_id, warehouse_id: movement.warehouse_id,
          offer_name: product ? `${product.name}${variant ? ` — ${variant.name}` : ""}` : "Sản phẩm không còn trong danh mục",
          movement_type: type, quantity, before_qty: movement.available_before, after_qty: movement.available_after,
          reference_type: movement.reference_type, reference_id: movement.reference_id,
          business_event_key: movement.business_event_key, note: `${movement.movement_type}${movement.reference_id ? ` • ${movement.reference_id}` : ""}`,
          created_by: movement.created_by, created_at: movement.created_at,
        };
      }),
      ledger: (db.ledger || []).filter((entry) => entry.organization_id === store.organization_id || entry.organization_id === store.owner_actor_id),
      expenses: (db.expenses || []).filter((exp) => exp.organization_id === store.organization_id || exp.organization_id === store.owner_actor_id),
      templateLicenses: (db.template_licenses || []).filter((lic) => lic.actor_id === actor.actor_id || lic.actor_id === store.owner_actor_id || lic.actor_id === store.organization_id),
      paymentAccounts: paymentAccounts || [],
      organizations: db.organizations || [],
      sellerProfile,
      reviews: db.reviews || [],
      quotations: (db.quotations || []).filter(
        (q) =>
          (store.id && q.store_id === store.id) ||
          q.seller_user_id === actor.actor_id ||
          q.seller_organization_id === store.owner_actor_id ||
          (store.organization_id && q.seller_organization_id === store.organization_id)
      ),
      last_updated_at: db.last_updated_at,
      revision: db.revision ?? 0,
    });
  } catch (err: unknown) {
    console.error("GET /api/sync/full-state error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return NextResponse.json({ success: false, code: "FULL_STATE_WRITE_DISABLED", error: "Full-state POST cannot update orders or stock; use scoped command and canonical CRUD routes." }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
