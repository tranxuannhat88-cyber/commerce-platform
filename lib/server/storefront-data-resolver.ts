import { cache } from "react";
import { ServerDbManager } from "./db";
import { withAuthoritativeOfferAvailability } from "./offer-mapping";
import { projectStoreProducts, type InventoryProduct } from "./order-engine";
import {
  sanitizePublicOffer,
  sanitizePublicPaymentAccounts,
  sanitizePublicProduct,
  sanitizePublicSellerProfile,
  sanitizePublicStore,
} from "./public-storefront-serializer";
import {
  Store,
  Offer,
  Product,
  Category,
  Organization,
  StorePublicSettings,
  StorePolicySettings,
  ActorPaymentAccount,
} from "@/types";

export interface ResolvedPublicStoreData {
  store: Store;
  actorType: "PERSONAL" | "ORGANIZATION";
  actorDisplayName: string;
  isVerified: boolean;
  activeOffers: Offer[];
  activeProducts: Product[];
  categories: { id: string; name: string; count: number }[];
  trust: {
    hasRealTrustData: boolean;
    ratingAverage: number | null;
    ratingCount: number;
    completedTransactionsCount: number;
    verifiedReviewCount: number;
  };
  contact: {
    phone?: string;
    email?: string;
    address?: string;
    zaloPhone?: string;
    websiteUrl?: string;
  };
  policies: {
    shippingPolicy?: string;
    returnPolicy?: string;
    warrantyPolicy?: string;
    paymentTerms?: string;
  };
  paymentMethods: string[];
  fulfillmentMethods: string[];
  paymentAccounts?: ActorPaymentAccount[];
}

export interface ResolvedPublicOfferData {
  offer: Offer;
  store: Store | null;
  sellerProfile: Record<string, unknown> | null;
  paymentAccounts: ActorPaymentAccount[];
  bankInfo: {
    is_configured: boolean;
    bank_name: string;
    bank_short_name: string;
    bank_bin: string;
    account_number: string;
    account_name: string;
  };
  otherOffers: Offer[];
  completedOrdersCount?: number;
  reviews?: Array<{ overall_rating?: number; rating?: number; status?: string; [key: string]: unknown }>;
}

function isHiddenOrDiscontinuedProduct(
  productId: string | undefined,
  products: ReadonlyArray<{ id: string; product_status?: unknown }>
): boolean {
  if (!productId) return false;
  const prod = products.find((p) => p.id === productId);
  return Boolean(prod && (prod.product_status === "HIDDEN" || prod.product_status === "DISCONTINUED"));
}

/**
 * Filter out storefront offers (and offer items) pointing to HIDDEN or DISCONTINUED canonical products.
 */
export function filterStorefrontVisibleOffers(
  offers: Offer[],
  products: ReadonlyArray<{ id: string; product_status?: unknown }>
): Offer[] {
  const result: Offer[] = [];
  for (const offer of offers) {
    if (offer.items && offer.items.length > 0) {
      const visibleItems = offer.items.filter(
        (it) => !isHiddenOrDiscontinuedProduct(it.product_id, products)
      );
      if (visibleItems.length === 0) continue;
      result.push(visibleItems.length === offer.items.length ? offer : { ...offer, items: visibleItems });
      continue;
    }
    if (isHiddenOrDiscontinuedProduct(offer.product_id, products)) continue;
    result.push(offer);
  }
  return result;
}

const resolvePublicStoreCached = cache(async (storeSlug: string): Promise<ResolvedPublicStoreData | null> => {
  if (!storeSlug) return null;
  const db = await ServerDbManager.getPublicStoreDbAsync(storeSlug);
  const clean = storeSlug.trim().toLowerCase();
  const store =
    db.stores.find((s) => s.slug?.toLowerCase() === clean || s.id === storeSlug) || null;
  if (!store) {
    return null;
  }
  return StorefrontDataResolver.buildPublicStoreData(store, db);
});

const resolvePublicOfferCached = cache(async (offerSlug: string, storeSlug?: string): Promise<ResolvedPublicOfferData | null> => {
  if (!offerSlug) return null;
  const db = await ServerDbManager.getPublicOfferDbAsync(offerSlug, storeSlug);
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
    return null;
  }

  const authoritativeOffer = withAuthoritativeOfferAvailability(db, rawOffer);
  const rawStore =
    db.stores.find((s) => s.id === authoritativeOffer.store_id) ||
    matchedStore ||
    db.stores.find((s) => s.slug?.toLowerCase() === (authoritativeOffer.store_slug || storeSlug || "").trim().toLowerCase()) ||
    null;

  if (rawStore && !rawStore.logo_url && rawStore.logo_asset_id) {
    const asset = db.mediaAssets?.find((a) => a.id === rawStore.logo_asset_id);
    if (asset?.public_url) rawStore.logo_url = asset.public_url;
  }
  if (rawStore && !rawStore.cover_image_url && rawStore.cover_asset_id) {
    const asset = db.mediaAssets?.find((a) => a.id === rawStore.cover_asset_id);
    if (asset?.public_url) rawStore.cover_image_url = asset.public_url;
  }

  const pub = rawStore?.public_settings;
  const contact = rawStore
    ? {
        phone: pub?.show_business_phone !== false ? (pub?.public_contact_phone || rawStore.phone || undefined) : undefined,
        email: pub?.show_business_email !== false ? (pub?.public_business_email || rawStore.email || undefined) : undefined,
        address: pub?.show_full_address !== false ? (rawStore.address || undefined) : undefined,
      }
    : {};

  const store = rawStore ? (sanitizePublicStore(rawStore, contact) as unknown as Store) : null;
  const paymentAccounts = sanitizePublicPaymentAccounts(db.paymentAccounts || [], rawStore) as unknown as ActorPaymentAccount[];
  const allowedAccountIds = new Set(paymentAccounts.map((a) => String(a.id)));
  const offer = sanitizePublicOffer(authoritativeOffer, rawStore, allowedAccountIds) as unknown as Offer;

  const otherOffers = filterStorefrontVisibleOffers(
    db.offers
      .filter(
        (o) =>
          o.id !== authoritativeOffer.id &&
          o.status === "ACTIVE" &&
          (!o.visibility || o.visibility === "PUBLIC") &&
          (!rawStore || o.store_id === rawStore.id || o.store_slug?.toLowerCase() === rawStore.slug?.toLowerCase())
      )
      .map((o) => withAuthoritativeOfferAvailability(db, o)),
    db.products
  ).map((o) => sanitizePublicOffer(o, rawStore, allowedAccountIds) as unknown as Offer);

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

  return {
    offer,
    store,
    sellerProfile,
    paymentAccounts,
    bankInfo,
    otherOffers,
  };
});

export class StorefrontDataResolver {
  public static async resolvePublicStore(storeSlug: string): Promise<ResolvedPublicStoreData | null> {
    return resolvePublicStoreCached(storeSlug);
  }

  public static async resolvePublicOffer(offerSlug: string, storeSlug?: string): Promise<ResolvedPublicOfferData | null> {
    return resolvePublicOfferCached(offerSlug, storeSlug);
  }

  public static buildPublicStoreData(store: Store, db: ReturnType<typeof ServerDbManager.getDb>): ResolvedPublicStoreData {
    return this.resolveFromStoreObject(store, db);
  }

  private static resolveFromStoreObject(store: Store, db: ReturnType<typeof ServerDbManager.getDb>): ResolvedPublicStoreData {
    // 1. Resolve media URLs from media assets if needed
    if (!store.logo_url && store.logo_asset_id) {
      const asset = db.mediaAssets?.find((a) => a.id === store.logo_asset_id);
      if (asset?.public_url) {
        store.logo_url = asset.public_url;
      }
    }
    if (!store.cover_image_url && store.cover_asset_id) {
      const asset = db.mediaAssets?.find((a) => a.id === store.cover_asset_id);
      if (asset?.public_url) {
        store.cover_image_url = asset.public_url;
      }
    }

    // 2. Resolve Owner Actor (Personal vs Organization)
    const org = db.organizations.find(
      (o) => o.id === store.organization_id || o.id === store.owner_actor_id
    );

    const isOrg = store.owner_actor_type === "ORGANIZATION" || Boolean(org);
    const actorType: "PERSONAL" | "ORGANIZATION" = isOrg ? "ORGANIZATION" : "PERSONAL";
    const actorDisplayName = isOrg ? org?.name || store.store_name : "Cá nhân";

    const isVerified = isOrg
      ? org?.verification_status === "VERIFIED"
      : store.verification_status === "VERIFIED";

    // 3. Resolve Real Published Offers
    const rawActiveOffers = db.offers
      .filter((o) => {
        if (o.status !== "ACTIVE") return false;
        if (o.visibility && o.visibility !== "PUBLIC") return false;
        if (o.store_id && o.store_id === store.id) return true;
        if (o.store_slug && o.store_slug.toLowerCase() === store.slug?.toLowerCase()) return true;
        return !o.store_slug && !o.store_id; // Global or default offers
      })
      .map((o) => withAuthoritativeOfferAvailability(db, o));
    const activeOffers = filterStorefrontVisibleOffers(rawActiveOffers, db.products);

    // 4. Resolve Real Active Products
    const activeProducts = projectStoreProducts(
      db.products as unknown as Array<InventoryProduct & { store_id?: string; product_status?: unknown }>,
      store.id,
      store.organization_id
    ) as unknown as Product[];

    // 5. Extract Real Categories from Products
    const categoryMap = new Map<string, number>();
    activeProducts.forEach((p) => {
      const catName = p.category?.trim() || "Chung";
      categoryMap.set(catName, (categoryMap.get(catName) || 0) + 1);
    });

    const categories = Array.from(categoryMap.entries()).map(([name, count]) => ({
      id: name,
      name,
      count,
    }));

    // 6. Resolve Real Trust & Transactions
    const completedOrders = db.orders.filter(
      (od) =>
        (od.store_id === store.id ||
          od.organization_id === store.organization_id ||
          od.organization_id === store.owner_actor_id) &&
        (od.order_status === "COMPLETED" || od.payment?.payment_status === "PAID")
    );
    const completedCount = completedOrders.length;

    const publishedReviews = (db.reviews || []).filter(
      (r) =>
        (r.reviewee_actor_id === store.owner_actor_id ||
          r.reviewee_actor_id === store.organization_id ||
          r.reviewee_actor_id === store.id) &&
        r.status === "PUBLISHED"
    );

    const reviewCount = publishedReviews.length;
    let ratingAvg: number | null = null;
    if (reviewCount > 0) {
      const totalScore = publishedReviews.reduce((sum, r) => sum + (r.overall_rating || 5), 0);
      ratingAvg = Number((totalScore / reviewCount).toFixed(1));
    }

    const hasRealTrustData = reviewCount > 0 || completedCount > 0;

    // 7. Resolve Real Contact (Only if explicitly enabled or configured)
    const pubSettings = store.public_settings;
    const contactPhone = pubSettings?.show_business_phone !== false ? (pubSettings?.public_contact_phone || store.phone || undefined) : undefined;
    const contact = {
      phone: contactPhone,
      email: pubSettings?.show_business_email !== false ? (pubSettings?.public_business_email || store.email || undefined) : undefined,
      address: pubSettings?.show_full_address !== false ? (store.address || undefined) : undefined,
      zaloPhone: contactPhone,
      websiteUrl: pubSettings?.show_website !== false ? (pubSettings?.website_url || undefined) : undefined,
    };

    // 8. Resolve Real Configured Policies (Zero Fake Fallbacks)
    const policySettings = store.policy_settings;
    const policies = {
      shippingPolicy: policySettings?.shipping_policy?.trim() || undefined,
      returnPolicy: policySettings?.return_policy?.trim() || undefined,
      warrantyPolicy: policySettings?.warranty_policy?.trim() || undefined,
      paymentTerms: policySettings?.payment_terms?.trim() || undefined,
    };

    // 9. Payment Methods
    const paymentMethods: string[] = [];
    const advPayment = store.advanced_payment_settings;
    if (advPayment?.enabled_methods && advPayment.enabled_methods.length > 0) {
      advPayment.enabled_methods.forEach((m) => paymentMethods.push(m));
    } else {
      if (store.payment_settings?.enable_bank_transfer || store.payment_settings?.bank_account_no) {
        paymentMethods.push("VIETQR");
      }
      if (store.payment_settings?.enable_cod !== false) {
        paymentMethods.push("COD");
      }
    }

    // 10. Fulfillment Methods
    const fulfillmentMethods: string[] = [];
    const advFulfillment = store.advanced_fulfillment_settings || store.fulfillment_settings;
    if (advFulfillment?.enabled_methods && advFulfillment.enabled_methods.length > 0) {
      advFulfillment.enabled_methods.forEach((m) => fulfillmentMethods.push(m));
    } else {
      if (store.shipping_settings?.shipping_enabled !== false) fulfillmentMethods.push("DELIVERY");
      if (store.shipping_settings?.enable_store_pickup) fulfillmentMethods.push("STORE_PICKUP");
      if (store.shipping_settings?.enable_quote_later) fulfillmentMethods.push("SHIPPING_QUOTE_LATER");
    }

    const sanitizedStore = sanitizePublicStore(store, contact) as unknown as Store;
    const sanitizedPaymentAccounts = sanitizePublicPaymentAccounts(
      db.paymentAccounts || [],
      store
    ) as unknown as ActorPaymentAccount[];
    const allowedAccountIds = new Set(sanitizedPaymentAccounts.map((a) => String(a.id)));
    const sanitizedOffers = activeOffers.map((o) =>
      sanitizePublicOffer(o, store, allowedAccountIds)
    ) as unknown as Offer[];
    const sanitizedProducts = activeProducts.map((p) => sanitizePublicProduct(p)) as unknown as Product[];

    return {
      store: sanitizedStore,
      actorType,
      actorDisplayName,
      isVerified,
      activeOffers: sanitizedOffers,
      activeProducts: sanitizedProducts,
      categories,
      trust: {
        hasRealTrustData,
        ratingAverage: ratingAvg,
        ratingCount: reviewCount,
        completedTransactionsCount: completedCount,
        verifiedReviewCount: reviewCount,
      },
      contact,
      policies,
      paymentMethods,
      fulfillmentMethods,
      paymentAccounts: sanitizedPaymentAccounts,
    };
  }
}
