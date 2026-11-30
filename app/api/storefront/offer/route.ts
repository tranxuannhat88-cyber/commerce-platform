import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { withAuthoritativeOfferAvailability } from "@/lib/server/offer-mapping";
import {
  sanitizePublicOffer,
  sanitizePublicPaymentAccounts,
  sanitizePublicSellerProfile,
  sanitizePublicStore,
} from "@/lib/server/public-storefront-serializer";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const storeSlug = searchParams.get("store_slug");
    const offerSlug = searchParams.get("offer_slug");

    if (!offerSlug) {
      return NextResponse.json({ success: false, error: "Missing offer_slug parameter" }, { status: 400 });
    }

    const db = await ServerDbManager.getPublicOfferDbAsync(offerSlug, storeSlug || undefined);
    const cleanOfferSlug = offerSlug.trim().toLowerCase();
    const cleanStoreSlug = (storeSlug || "").trim().toLowerCase();
    const matchedStore = cleanStoreSlug
      ? db.stores.find((s) => s.slug?.toLowerCase() === cleanStoreSlug || s.id === storeSlug) || null
      : null;
    const rawOffer =
      db.offers.find(
        (o) =>
          o.slug?.toLowerCase() === cleanOfferSlug &&
          (!cleanStoreSlug || o.store_slug?.toLowerCase() === cleanStoreSlug || (matchedStore && o.store_id === matchedStore.id))
      ) ||
      db.offers.find((o) => o.id === offerSlug) ||
      null;
    if (!rawOffer || rawOffer.status !== "ACTIVE" || (rawOffer.visibility && rawOffer.visibility !== "PUBLIC")) {
      return NextResponse.json({ success: false, error: "Offer not found on server" }, { status: 404 });
    }

    const authoritativeOffer = withAuthoritativeOfferAvailability(db, rawOffer);
    const rawStore =
      db.stores.find((s) => s.id === authoritativeOffer.store_id) ||
      matchedStore ||
      db.stores.find((s) => s.slug?.toLowerCase() === (authoritativeOffer.store_slug || storeSlug || "").trim().toLowerCase()) ||
      null;

    const pub = rawStore?.public_settings;
    const contact = rawStore
      ? {
          phone: pub?.show_business_phone !== false ? (pub?.public_contact_phone || rawStore.phone || undefined) : undefined,
          email: pub?.show_business_email !== false ? (pub?.public_business_email || rawStore.email || undefined) : undefined,
          address: pub?.show_full_address !== false ? (rawStore.address || undefined) : undefined,
        }
      : {};

    const store = rawStore ? sanitizePublicStore(rawStore, contact) : null;
    const paymentAccounts = sanitizePublicPaymentAccounts(db.paymentAccounts || [], rawStore);
    const allowedAccountIds = new Set(paymentAccounts.map((a) => String(a.id)));
    const offer = sanitizePublicOffer(authoritativeOffer, rawStore, allowedAccountIds);

    const rawSellerProfile =
      (rawStore?.id && db.sellerProfiles?.[rawStore.id]) ||
      (rawStore?.owner_actor_id && db.sellerProfiles?.[rawStore.owner_actor_id]) ||
      (authoritativeOffer.store_id && db.sellerProfiles?.[authoritativeOffer.store_id]) ||
      null;
    const sellerProfile = sanitizePublicSellerProfile(
      rawSellerProfile as Record<string, unknown> | null,
      rawStore?.store_name,
      rawStore?.verification_status === "VERIFIED"
    );

    const storePaySettings = (store?.payment_settings || {}) as Record<string, unknown>;
    const defaultAcc = paymentAccounts.find((a) => a.is_default) || paymentAccounts[0];
    const bankInfo = {
      is_configured: Boolean(defaultAcc?.account_number || storePaySettings.bank_account_no),
      bank_name: String(defaultAcc?.bank_name || storePaySettings.bank_name || ""),
      bank_short_name: String(defaultAcc?.bank_short_name || defaultAcc?.bank_name || storePaySettings.bank_name || ""),
      bank_bin: String(defaultAcc?.bank_bin || storePaySettings.bank_bin || "970422"),
      account_number: String(defaultAcc?.account_number || storePaySettings.bank_account_no || ""),
      account_name: String(defaultAcc?.account_name || storePaySettings.bank_account_name || ""),
    };

    return NextResponse.json(
      {
        success: true,
        offer,
        store,
        sellerProfile,
        paymentAccounts,
        bankInfo,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    console.error("GET /api/storefront/offer error:", err);
    return NextResponse.json({ success: false, error: "Internal Server Error" }, { status: 500 });
  }
}
