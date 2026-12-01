
import fs from "node:fs";
import path from "node:path";
import { AtomicJsonStore } from "@/lib/server/atomic-json-store";
import { isPostgresDriverEnabled } from "@/lib/server/pg-pool";
import {
  assertPostgresConfigured,
  checkActorHasStorePg,
  connectWithRetry,
  loadServerDbFromPg,
  PostgresDriverError,
  readRevisionFromPg,
  releasePgClient,
  runPgDbTransaction,
  type SqlTxClient,
} from "@/lib/server/pg-db-adapter";

import {

  Offer,

  Store,

  Product,

  ActorPaymentAccount,

  Order,
  RequestRFQ,

  Organization,

  TemplateLicense,

  TransactionReview,

  ReviewReport,

  ActorReviewStats,

  ReviewResponse,

  GuestIdentity,

  ReviewInvitation,

  LedgerEntry,

  Expense,

  MediaAsset,

} from "@/types";

import { ReviewRevealService } from "@/lib/services/review-reveal-service";

import { TransactionReviewService } from "@/lib/services/transaction-review-service";

import { GuestClaimService } from "@/lib/services/guest-claim-service";

import { cleanPhoneNumber, slugify } from "@/lib/utils";



export interface ServerSellerProfile {

  actor_id?: string;

  actor_type?: "PERSONAL" | "ORGANIZATION";

  display_name?: string;

  full_name?: string;

  org_name?: string;

  avatar_url?: string;

  phone?: string;

  email?: string;

}

export interface ServerInventoryMovement {
  id: string;
  organization_id: string;
  store_id?: string;
  warehouse_id?: string;
  product_id?: string;
  product_variant_id?: string;
  movement_type: "RESERVATION" | "RESERVATION_RELEASE" | "SALE" | "RESTOCK";
  quantity: number;
  reference_type: string;
  reference_id: string;
  business_event_key: string;
  created_by: string;
  created_at: string;
  available_before?: number;
  available_after?: number;
  on_hand_before?: number;
  on_hand_after?: number;
  reserved_before?: number;
  reserved_after?: number;
}



export interface ServerDatabase {

  stores: Store[];

  offers: Offer[];

  products: Product[];

  paymentAccounts: ActorPaymentAccount[];

  orders: Order[];
  requests?: RequestRFQ[];

  organizations: Organization[];

  template_licenses: TemplateLicense[];

  sellerProfiles?: Record<string, ServerSellerProfile>;

  reviews: TransactionReview[];

  reviewReports: ReviewReport[];

  actorReviewStats?: Record<string, ActorReviewStats>;

  guestIdentities?: GuestIdentity[];

  reviewInvitations?: ReviewInvitation[];

  mediaAssets?: MediaAsset[];

  ledger?: LedgerEntry[];

  expenses?: Expense[];

  idempotency_records?: Record<string, any>;
  buyerCarts?: Array<{
    id: string;
    user_id: string;
    store_id: string;
    items: Array<{ offer_id: string; offer_item_id?: string; variant_id?: string; quantity: number }>;
    updated_at: string;
  }>;

  revision?: number;
  local_fixture_id?: string;

  inventoryMovements?: ServerInventoryMovement[];

  quotations?: import("@/types").Quotation[];

  last_updated_at: string;

}



const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = process.env.HINEX_LOCAL_DATA_FILE
  ? path.resolve(process.env.HINEX_LOCAL_DATA_FILE)
  : path.join(DATA_DIR, "server-db.json");
const LOCAL_DATA_ROOT = path.resolve(DATA_DIR);

function assertLocalFixture(db: ServerDatabase) {
  if (process.env.HINEX_LOCAL_MODE === "1") {
    const relative = path.relative(LOCAL_DATA_ROOT, DB_FILE);
    if (process.env.NODE_ENV === "production" || relative.startsWith("..") || path.isAbsolute(relative) || db.local_fixture_id !== "hinex-f02-f03-f10-v25") {
      throw new Error("LOCAL_FIXTURE_REQUIRED");
    }
  }
}



// In-memory cache for ultra-fast reading





function getInitialDb(): ServerDatabase {

  return {

    stores: [

      {

        id: "store_invamax_workspace",

        organization_id: "org_invamax",

        owner_actor_id: "usr_owner",

        owner_actor_type: "ORGANIZATION",

        store_name: "INVAMAX workspace",

        slug: "invamax-workspace",

        logo_url: "",

        cover_image_url: "",

        description: "",

        phone: "",

        email: "",

        address: "",

        is_active: true,

        payment_settings: {

          enable_cod: true,

          enable_bank_transfer: true,

        },

        shipping_settings: {

          shipping_enabled: true,

          default_fixed_fee: 30000,

          free_shipping_threshold: 500000,

          enable_store_pickup: true,

          enable_quote_later: true,

        },

        created_at: new Date().toISOString(),

        updated_at: new Date().toISOString(),

      },

    ],

    offers: [],

    products: [],

    paymentAccounts: [],

    orders: [],

    organizations: [

      {

        id: "org_invamax",

        name: "INVAMAX workspace",

        slug: "invamax-workspace",

        org_type: "COMPANY",

        created_at: new Date().toISOString(),

        updated_at: new Date().toISOString(),

      },

    ],

    template_licenses: [],

    sellerProfiles: {},

    reviews: [],

    reviewReports: [],

    actorReviewStats: {},

    guestIdentities: [],

    reviewInvitations: [],

    mediaAssets: [],

    ledger: [],

    idempotency_records: {},

  revision: 0,

    inventoryMovements: [],

    expenses: [],

    quotations: [],
    requests: [],

    last_updated_at: new Date().toISOString(),

  };

}



function normalizeDb(db: ServerDatabase): ServerDatabase {
  const initial = getInitialDb();
  return {
    ...initial,
    ...db,
    stores: Array.isArray(db.stores) && db.stores.length ? db.stores : initial.stores,
    offers: db.offers || [], products: db.products || [], paymentAccounts: db.paymentAccounts || [], orders: db.orders || [],
    organizations: Array.isArray(db.organizations) && db.organizations.length ? db.organizations : initial.organizations,
    template_licenses: db.template_licenses || [], sellerProfiles: db.sellerProfiles || {}, reviews: db.reviews || [],
    reviewReports: db.reviewReports || [], actorReviewStats: db.actorReviewStats || {}, guestIdentities: db.guestIdentities || [],
    reviewInvitations: db.reviewInvitations || [], mediaAssets: db.mediaAssets || [], ledger: db.ledger || [], expenses: db.expenses || [],
    inventoryMovements: db.inventoryMovements || [], quotations: db.quotations || [], requests: db.requests || [],
    idempotency_records: db.idempotency_records || {}, buyerCarts: db.buyerCarts || [], revision: db.revision ?? 0, last_updated_at: db.last_updated_at || new Date().toISOString(),
  };
}

export function normalizeServerDb(db: Partial<ServerDatabase>): ServerDatabase {
  return normalizeDb(db as ServerDatabase);
}

const dbStore = new AtomicJsonStore<ServerDatabase>(DB_FILE, getInitialDb);
export class ServerDbManager {

  public static isPostgresMode(): boolean {
    return isPostgresDriverEnabled();
  }

  public static getRevision(): number { return this.getDb().revision ?? 0; }

  /**
   * Đọc toàn bộ Database từ file / cache (chế độ json).
   * Fail-closed khi HINEX_STORAGE_DRIVER=postgres: tuyệt đối không fallback JSON.
   */
  public static getDb(): ServerDatabase {
    if (isPostgresDriverEnabled()) {
      throw new PostgresDriverError(
        "POSTGRES_ASYNC_REQUIRED",
        "HINEX_STORAGE_DRIVER=postgres đang bật; không cho phép đọc fallback từ data/server-db.json.",
        503
      );
    }
    const db = normalizeDb(dbStore.read());
    assertLocalFixture(db);
    return db;
  }

  private static async readPgWithRetry(
    options?: {
      actorScopeId?: string;
      storeCatalogScope?: string;
      publicStoreScope?: string;
      publicOfferScope?: { offerSlug: string; storeSlug?: string };
      rfqScope?: { actorScopeId?: string; requestNumber?: string };
      buyerOrdersScope?: string;
    }
  ): Promise<ServerDatabase> {
    const pool = assertPostgresConfigured();
    for (let attempt = 0; attempt < 2; attempt++) {
      const client = await connectWithRetry(pool);
      let readErr: unknown;
      try {
        return await loadServerDbFromPg(client as unknown as SqlTxClient, normalizeServerDb, {
          includeIdempotency: false,
          ...(options?.actorScopeId ? { actorScopeId: options.actorScopeId } : {}),
          ...(options?.storeCatalogScope ? { storeCatalogScope: options.storeCatalogScope } : {}),
          ...(options?.publicStoreScope ? { publicStoreScope: options.publicStoreScope } : {}),
          ...(options?.publicOfferScope ? { publicOfferScope: options.publicOfferScope } : {}),
          ...(options?.rfqScope ? { rfqScope: options.rfqScope } : {}),
          ...(options?.buyerOrdersScope ? { buyerOrdersScope: options.buyerOrdersScope } : {}),
        });
      } catch (err) {
        readErr = err;
        const msg = err instanceof Error ? err.message : "";
        if (attempt === 0 && /terminated|reset|ECONNRESET|closed|timeout/i.test(msg)) {
          continue;
        }
        throw err;
      } finally {
        releasePgClient(client, readErr);
      }
    }
    throw new Error("PG_READ_FAILED");
  }

  public static async getDbAsync(): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry();
  }

  public static async getScopedDbAsync(actorId: string): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ actorScopeId: actorId });
  }

  public static async getStoreCatalogDbAsync(storeSlugOrId: string): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ storeCatalogScope: storeSlugOrId });
  }

  public static async getPublicStoreDbAsync(storeSlugOrId: string): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ publicStoreScope: storeSlugOrId });
  }

  public static async getPublicOfferDbAsync(offerSlug: string, storeSlug?: string): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ publicOfferScope: { offerSlug, storeSlug } });
  }

  public static async getRfqDbAsync(options?: { actorScopeId?: string; requestNumber?: string }): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ rfqScope: options || {} });
  }

  public static async getBuyerOrdersDbAsync(buyerUserId: string): Promise<ServerDatabase> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb();
    }
    return await this.readPgWithRetry({ buyerOrdersScope: buyerUserId });
  }

  public static async actorHasStoreAsync(actorId: string): Promise<boolean> {
    if (!isPostgresDriverEnabled()) {
      const db = this.getDb();
      return (db.stores || []).some(
        (s) =>
          ((s.owner_actor_type === "ORGANIZATION" && s.organization_id === actorId) ||
            (s.owner_actor_type !== "ORGANIZATION" &&
              (s.owner_actor_id === actorId || s.organization_id === actorId))) &&
          Boolean(s.slug && s.slug !== "auto")
      );
    }
    const pool = assertPostgresConfigured();
    const client = await connectWithRetry(pool);
    let readErr: unknown;
    try {
      return await checkActorHasStorePg(client as unknown as SqlTxClient, actorId);
    } catch (err) {
      readErr = err;
      throw err;
    } finally {
      releasePgClient(client, readErr);
    }
  }

  public static async getRevisionAsync(): Promise<number> {
    if (!isPostgresDriverEnabled()) {
      return this.getDb().revision ?? 0;
    }
    const pool = assertPostgresConfigured();
    const client = await connectWithRetry(pool);
    let readErr: unknown;
    try {
      return await readRevisionFromPg(client as unknown as SqlTxClient);
    } catch (err) {
      readErr = err;
      throw err;
    } finally {
      releasePgClient(client, readErr);
    }
  }

  public static runTransaction<T>(mutate: (db: ServerDatabase) => T): T {
    if (isPostgresDriverEnabled()) {
      throw new PostgresDriverError(
        "POSTGRES_ASYNC_REQUIRED",
        "HINEX_STORAGE_DRIVER=postgres đang bật; không cho phép ghi fallback vào data/server-db.json.",
        503
      );
    }
    return dbStore.transact((draft) => {
      Object.assign(draft, normalizeDb(draft));
      assertLocalFixture(draft);
      const result = mutate(draft);
      draft.revision = (draft.revision ?? 0) + 1;
      draft.last_updated_at = new Date().toISOString();
      return result;
    });
  }

  public static async runTransactionAsync<T>(
    mutate: (db: ServerDatabase) => T
  ): Promise<{ result: T; revision: number }> {
    if (!isPostgresDriverEnabled()) {
      const result = this.runTransaction(mutate);
      return { result, revision: this.getRevision() };
    }
    const pool = assertPostgresConfigured();
    return await runPgDbTransaction(normalizeServerDb, mutate, pool);
  }

  public static async runStoreSyncTransactionAsync<T>(
    actorId: string,
    mutate: (db: ServerDatabase) => T
  ): Promise<{ result: T; revision: number }> {
    if (!isPostgresDriverEnabled()) {
      const result = this.runTransaction(mutate);
      return { result, revision: this.getRevision() };
    }
    const pool = assertPostgresConfigured();
    return await runPgDbTransaction(normalizeServerDb, mutate, pool, {
      storeSyncScopeActorId: actorId,
    });
  }

  public static async runCatalogTransactionAsync<T>(
    actorId: string,
    scopeId: string,
    mutate: (db: ServerDatabase) => T
  ): Promise<{ result: T; revision: number }> {
    if (!isPostgresDriverEnabled()) {
      const result = this.runTransaction(mutate);
      return { result, revision: this.getRevision() };
    }
    const pool = assertPostgresConfigured();
    return await runPgDbTransaction(normalizeServerDb, mutate, pool, {
      catalogScope: { actorId, scopeId },
    });
  }

  public static saveDb(db: ServerDatabase): boolean {
    if (isPostgresDriverEnabled()) {
      throw new PostgresDriverError(
        "POSTGRES_ASYNC_REQUIRED",
        "HINEX_STORAGE_DRIVER=postgres đang bật; không cho phép saveDb vào data/server-db.json.",
        503
      );
    }
    const expectedVersion = db.revision ?? 0;
    dbStore.transact((current) => {
        assertLocalFixture(current);
      if ((current.revision ?? 0) !== expectedVersion) throw new Error("DB_VERSION_CONFLICT");
      Object.assign(current, normalizeDb(db));
      current.revision = expectedVersion + 1;
      current.last_updated_at = new Date().toISOString();
    });
    return true;
  }
  public static getStoreBySlug(slug: string): Store | null {

    const db = this.getDb();

    if (!slug) return db.stores[0] || null;

    const cleanSlug = slug.trim().toLowerCase();

    const slugified = slugify(slug);



    const found = db.stores.find((s) => {

      if (!s) return false;

      const sSlug = (s.slug || "").trim().toLowerCase();

      const sNameSlug = slugify(s.store_name || "");

      const sId = (s.id || "").trim().toLowerCase();



      return (

        sSlug === cleanSlug ||

        sId === cleanSlug ||

        sNameSlug === slugified ||

        sNameSlug === cleanSlug ||

        slugify(sSlug) === slugified ||

        (s.organization_id && s.organization_id.toLowerCase() === cleanSlug) ||

        (s.owner_actor_id && s.owner_actor_id.toLowerCase() === cleanSlug)

      );

    });



    const storeToReturn = found || ((cleanSlug === "invamax-workspace" || cleanSlug === "auto") && db.stores.length > 0 ? db.stores[0] : null);

    if (storeToReturn) {

      if (!storeToReturn.logo_url && storeToReturn.logo_asset_id) {

        const asset = db.mediaAssets?.find((a) => a.id === storeToReturn.logo_asset_id);

        if (asset?.public_url) storeToReturn.logo_url = asset.public_url;

      }

      if (!storeToReturn.cover_image_url && storeToReturn.cover_asset_id) {

        const asset = db.mediaAssets?.find((a) => a.id === storeToReturn.cover_asset_id);

        if (asset?.public_url) storeToReturn.cover_image_url = asset.public_url;

      }

    }



    return storeToReturn;

  }



  public static getSellerProfile(storeIdOrActorId?: string): ServerSellerProfile | undefined {

    const db = this.getDb();

    if (!storeIdOrActorId) {

      const firstKey = Object.keys(db.sellerProfiles || {})[0];

      return firstKey ? db.sellerProfiles?.[firstKey] : undefined;

    }

    if (db.sellerProfiles?.[storeIdOrActorId]) {

      return db.sellerProfiles[storeIdOrActorId];

    }

    // Search by actor_id

    const found = Object.values(db.sellerProfiles || {}).find(

      (p) => p.actor_id === storeIdOrActorId

    );

    if (found) return found;

    const firstKey = Object.keys(db.sellerProfiles || {})[0];

    return firstKey ? db.sellerProfiles?.[firstKey] : undefined;

  }



  public static upsertStore(store: Store, sellerProfile?: ServerSellerProfile): Store {

    const db = this.getDb();

    const cleanSlug = (store.slug && store.slug !== "auto") 

      ? store.slug.trim().toLowerCase() 

      : (store.store_name ? slugify(store.store_name) : "invamax-workspace");



    const canonicalStore: Store = {

      ...store,

      slug: cleanSlug,

      updated_at: new Date().toISOString(),

    };



    const existingIndex = db.stores.findIndex((s) => 

      (store.id && s.id === store.id) || 

      (s.slug && s.slug.toLowerCase() === cleanSlug) ||

      (store.organization_id && s.organization_id === store.organization_id)

    );



    if (existingIndex >= 0) {

      const existing = db.stores[existingIndex];

      db.stores[existingIndex] = {

        ...existing,

        ...canonicalStore,

        cover_image_url: canonicalStore.cover_image_url !== undefined

          ? canonicalStore.cover_image_url

          : existing.cover_image_url,

        cover_asset_id: canonicalStore.cover_asset_id !== undefined

          ? canonicalStore.cover_asset_id

          : existing.cover_asset_id,

        logo_url: canonicalStore.logo_url !== undefined

          ? canonicalStore.logo_url

          : existing.logo_url,

        logo_asset_id: canonicalStore.logo_asset_id !== undefined

          ? canonicalStore.logo_asset_id

          : existing.logo_asset_id,

        cover_position: canonicalStore.cover_position !== undefined

          ? canonicalStore.cover_position

          : existing.cover_position,

      };

    } else {

      db.stores.push({ ...canonicalStore, created_at: store.created_at || new Date().toISOString() });

    }



    if (!db.sellerProfiles) {

      db.sellerProfiles = {};

    }

    if (sellerProfile) {

      if (canonicalStore.id) db.sellerProfiles[canonicalStore.id] = sellerProfile;

      if (canonicalStore.owner_actor_id) db.sellerProfiles[canonicalStore.owner_actor_id] = sellerProfile;

      if (sellerProfile.actor_id) db.sellerProfiles[sellerProfile.actor_id] = sellerProfile;

    }



    this.saveDb(db);

    return canonicalStore;

  }



  // =========================================================================

  // MEDIA ASSET ACTIONS

  // =========================================================================

  public static saveMediaAsset(asset: MediaAsset): MediaAsset {

    const db = this.getDb();

    if (!db.mediaAssets) {

      db.mediaAssets = [];

    }

    const existingIndex = db.mediaAssets.findIndex((a) => a.id === asset.id);

    if (existingIndex >= 0) {

      db.mediaAssets[existingIndex] = { ...db.mediaAssets[existingIndex], ...asset };

    } else {

      db.mediaAssets.push(asset);

    }

    this.saveDb(db);

    return asset;

  }



  public static getMediaAsset(assetId: string): MediaAsset | null {

    const db = this.getDb();

    return db.mediaAssets?.find((a) => a.id === assetId) || null;

  }



  // =========================================================================

  // OFFER ACTIONS

  // =========================================================================

  public static getOfferBySlug(storeSlug: string, offerSlug: string): Offer | null {

    const db = this.getDb();

    if (!offerSlug) return null;

    const cleanOfferSlug = offerSlug.trim().toLowerCase();

    const slugifiedOffer = slugify(offerSlug);



    // 1. Direct search by slug, ID, or slugified name

    const matched = db.offers.find((o) => {

      if (!o) return false;

      const oSlug = (o.slug || "").trim().toLowerCase();

      const oNameSlug = slugify(o.name || "");

      const oId = o.id || "";



      return (

        oSlug === cleanOfferSlug ||

        oId === offerSlug ||

        oNameSlug === slugifiedOffer ||

        slugify(oSlug) === slugifiedOffer ||

        o.name.trim().toLowerCase() === cleanOfferSlug

      );

    });



    if (matched) return matched;



    // 2. Fuzzy search (if partial match)

    const fuzzy = db.offers.find((o) => {

      const oNameSlug = slugify(o.name || "");

      return oNameSlug.includes(slugifiedOffer) || slugifiedOffer.includes(oNameSlug);

    });



    return fuzzy || null;

  }



  public static getActiveOffersByStore(storeIdOrSlug: string): Offer[] {

    const db = this.getDb();

    const clean = storeIdOrSlug.trim().toLowerCase();

    const store = db.stores.find((s) => s.id === storeIdOrSlug || s.slug?.toLowerCase() === clean);



    return db.offers.filter((o) => {

      if (o.status !== "ACTIVE") return false;

      if (store && (o.store_id === store.id || o.store_slug?.toLowerCase() === store.slug?.toLowerCase())) return true;

      return o.store_slug?.toLowerCase() === clean || o.store_id === clean;

    });

  }



  public static upsertOffer(offer: Offer): Offer {

    const db = this.getDb();

    const existingIndex = db.offers.findIndex((o) => o.id === offer.id || o.slug === offer.slug);



    if (existingIndex >= 0) {

      const existing = db.offers[existingIndex];

      const mergedImage = offer.image_url !== undefined ? offer.image_url : (existing.image_url || "");

      const mergedItems = offer.items !== undefined ? offer.items : existing.items;



      db.offers[existingIndex] = {

        ...existing,

        ...offer,

        image_url: mergedImage,

        items: mergedItems,

        updated_at: new Date().toISOString(),

      };

    } else {

      db.offers.push({ ...offer, created_at: offer.created_at || new Date().toISOString() });

    }



    this.saveDb(db);

    return offer;

  }



  public static deleteOffer(offerIdOrSlug: string): boolean {

    const db = this.getDb();

    const initialLen = db.offers.length;

    const clean = offerIdOrSlug.trim().toLowerCase();

    db.offers = db.offers.filter((o) => o.id !== offerIdOrSlug && o.slug?.toLowerCase() !== clean);

    if (db.offers.length !== initialLen) {

      this.saveDb(db);

      return true;

    }

    return false;

  }



  // =========================================================================

  // PAYMENT ACCOUNTS ACTIONS

  // =========================================================================

  public static getPaymentAccounts(actorId?: string): ActorPaymentAccount[] {

    const db = this.getDb();

    if (!actorId) return db.paymentAccounts;

    const matched = db.paymentAccounts.filter((a) => a.actor_id === actorId || a.is_default);

    if (matched.length > 0) return matched;

    return db.paymentAccounts;

  }



  public static upsertPaymentAccount(account: ActorPaymentAccount): ActorPaymentAccount {

    const db = this.getDb();

    const existingIndex = db.paymentAccounts.findIndex((a) => a.id === account.id || (a.account_number === account.account_number && a.bank_bin === account.bank_bin));



    if (account.is_default) {

      // Set all other accounts of this actor to non-default

      db.paymentAccounts = db.paymentAccounts.map((a) =>

        a.actor_id === account.actor_id ? { ...a, is_default: false } : a

      );

    }



    if (existingIndex >= 0) {

      db.paymentAccounts[existingIndex] = { ...db.paymentAccounts[existingIndex], ...account, updated_at: new Date().toISOString() };

    } else {

      db.paymentAccounts.push({ ...account, created_at: account.created_at || new Date().toISOString() });

    }



    this.saveDb(db);

    return account;

  }



  public static upsertPaymentAccounts(accounts: ActorPaymentAccount[]): void {

    const db = this.getDb();

    accounts.forEach((acc) => {

      const idx = db.paymentAccounts.findIndex((a) => a.id === acc.id || (a.account_number === acc.account_number && a.bank_bin === acc.bank_bin));

      if (idx >= 0) {

        db.paymentAccounts[idx] = { ...db.paymentAccounts[idx], ...acc, updated_at: new Date().toISOString() };

      } else {

        db.paymentAccounts.push({ ...acc, created_at: acc.created_at || new Date().toISOString() });

      }

    });

    this.saveDb(db);

  }



  public static deletePaymentAccount(accountId: string): boolean {

    const db = this.getDb();

    const initialLen = db.paymentAccounts.length;

    db.paymentAccounts = db.paymentAccounts.filter((a) => a.id !== accountId);

    if (db.paymentAccounts.length !== initialLen) {

      this.saveDb(db);

      return true;

    }

    return false;

  }



  // =========================================================================

  // ORDERS ACTIONS (CROSS-DEVICE BUYER -> SELLER)

  // =========================================================================

  public static getOrders(storeIdOrSlug?: string): Order[] {

    const db = this.getDb();

    if (!storeIdOrSlug) return db.orders;

    const clean = storeIdOrSlug.trim().toLowerCase();

    const store = db.stores.find((s) => s.id === storeIdOrSlug || s.slug?.toLowerCase() === clean);



    return db.orders.filter((o) => {

      if (store && o.store_id === store.id) return true;

      return o.store_id === storeIdOrSlug;

    });

  }



  public static createOrder(order: Order): Order {

    const db = this.getDb();

    const existingIndex = db.orders.findIndex((o) => o.id === order.id || o.order_number === order.order_number);



    if (existingIndex >= 0) {

      db.orders[existingIndex] = { ...db.orders[existingIndex], ...order, updated_at: new Date().toISOString() };

    } else {

      db.orders.unshift({ ...order, created_at: order.created_at || new Date().toISOString() });

    }



    this.saveDb(db);

    return order;

  }



  public static updateOrderStatus(orderId: string, status: Order["order_status"]): Order | null {

    const db = this.getDb();

    const order = db.orders.find((o) => o.id === orderId);

    if (!order) return null;



    order.order_status = status;

    order.updated_at = new Date().toISOString();

    this.saveDb(db);

    return order;

  }



  // =========================================================================

  // TEMPLATE LICENSES ACTIONS

  // =========================================================================

  public static getTemplateLicenses(actorId?: string): TemplateLicense[] {

    const db = this.getDb();

    if (!db.template_licenses) db.template_licenses = [];

    if (!actorId) return db.template_licenses;

    return db.template_licenses.filter((l) => l.actor_id === actorId);

  }



  public static upsertTemplateLicense(license: TemplateLicense): TemplateLicense {

    const db = this.getDb();

    if (!db.template_licenses) db.template_licenses = [];



    const existingIdx = db.template_licenses.findIndex(

      (l) =>

        l.id === license.id ||

        (l.actor_id === license.actor_id &&

          (l.template_id === license.template_id || l.template_code === license.template_code))

    );



    if (existingIdx >= 0) {

      db.template_licenses[existingIdx] = {

        ...db.template_licenses[existingIdx],

        ...license,

      };

    } else {

      db.template_licenses.push(license);

    }



    this.saveDb(db);

    return license;

  }



  public static hasActiveLicense(actorId: string, templateIdOrCode: string): boolean {

    const licenses = this.getTemplateLicenses(actorId);

    const clean = templateIdOrCode.trim().toLowerCase();

    return licenses.some(

      (l) =>

        (l.template_id.toLowerCase() === clean || l.template_code.toLowerCase() === clean) &&

        l.status === "ACTIVE"

    );

  }



  // ==========================================

  // VERIFIED REVIEWS & REPUTATION ENGINE

  // ==========================================



  public static getAllReviews(): TransactionReview[] {

    const db = this.getDb();

    if (!db.reviews) db.reviews = [];

    

    // Process Double-Blind reveal whenever reviews are read

    const { updatedReviews, newlyPublishedCount } = ReviewRevealService.processDoubleBlindReveal(db.reviews);

    if (newlyPublishedCount > 0) {

      db.reviews = updatedReviews;

      this.saveDb(db);

    }

    return db.reviews;

  }



  public static getActorReviews(actorId: string, currentActorId?: string): TransactionReview[] {

    const all = this.getAllReviews();

    const forActor = all.filter((r) => r.reviewee_actor_id === actorId || r.reviewer_actor_id === actorId);

    return ReviewRevealService.sanitizeReviewsForActor(forActor, currentActorId);

  }



  public static getActorReviewStats(actorId: string, actorType: "PERSONAL" | "ORGANIZATION" = "PERSONAL"): ActorReviewStats {

    const all = this.getAllReviews();

    return TransactionReviewService.calculateActorStats(actorId, actorType, all);

  }



  public static upsertReview(review: TransactionReview): { review: TransactionReview; isRevealed: boolean } {

    const db = this.getDb();

    if (!db.reviews) db.reviews = [];



    const existingIdx = db.reviews.findIndex(

      (r) =>

        r.id === review.id ||

        (r.transaction_id === review.transaction_id &&

          (review.reviewer_guest_identity_id

            ? r.reviewer_guest_identity_id === review.reviewer_guest_identity_id

            : r.reviewer_actor_id === review.reviewer_actor_id))

    );



    if (existingIdx >= 0) {

      db.reviews[existingIdx] = {

        ...db.reviews[existingIdx],

        ...review,

        updated_at: new Date().toISOString(),

      };

    } else {

      db.reviews.unshift(review);

    }



    // Run Double-Blind reveal check

    const { updatedReviews } = ReviewRevealService.processDoubleBlindReveal(db.reviews);

    db.reviews = updatedReviews;

    this.saveDb(db);



    const saved = db.reviews.find((r) => r.id === review.id) || review;

    return {

      review: saved,

      isRevealed: saved.status === "PUBLISHED",

    };

  }



  public static respondToReview(reviewId: string, response: ReviewResponse): TransactionReview | null {

    const db = this.getDb();

    if (!db.reviews) db.reviews = [];



    const targetIdx = db.reviews.findIndex((r) => r.id === reviewId);

    if (targetIdx < 0) return null;



    db.reviews[targetIdx] = {

      ...db.reviews[targetIdx],

      response,

      updated_at: new Date().toISOString(),

    };



    this.saveDb(db);

    return db.reviews[targetIdx];

  }



  public static reportReview(report: ReviewReport): ReviewReport {

    const db = this.getDb();

    if (!db.reviewReports) db.reviewReports = [];



    db.reviewReports.unshift(report);

    this.saveDb(db);

    return report;

  }



  // ==========================================

  // GUEST IDENTITIES & REVIEW INVITATIONS

  // ==========================================



  public static getGuestIdentities(): GuestIdentity[] {

    const db = this.getDb();

    return db.guestIdentities || [];

  }



  public static upsertGuestIdentity(guest: GuestIdentity): GuestIdentity {

    const db = this.getDb();

    if (!db.guestIdentities) db.guestIdentities = [];



    const idx = db.guestIdentities.findIndex((g) => g.id === guest.id || (g.verified_phone && g.verified_phone === guest.verified_phone));

    if (idx >= 0) {

      db.guestIdentities[idx] = {

        ...db.guestIdentities[idx],

        ...guest,

        updated_at: new Date().toISOString(),

      };

    } else {

      db.guestIdentities.push(guest);

    }

    this.saveDb(db);

    return guest;

  }



  public static getReviewInvitations(): ReviewInvitation[] {

    const db = this.getDb();

    return db.reviewInvitations || [];

  }



  public static getReviewInvitationByToken(token: string): ReviewInvitation | null {

    const db = this.getDb();

    const invitations = db.reviewInvitations || [];

    return invitations.find((i) => i.secure_token_hash === token || i.secure_token_hash === `tok_${token}`) || null;

  }



  public static upsertReviewInvitation(invitation: ReviewInvitation): ReviewInvitation {

    const db = this.getDb();

    if (!db.reviewInvitations) db.reviewInvitations = [];



    const idx = db.reviewInvitations.findIndex((i) => i.id === invitation.id || i.secure_token_hash === invitation.secure_token_hash);

    if (idx >= 0) {

      db.reviewInvitations[idx] = {

        ...db.reviewInvitations[idx],

        ...invitation,

      };

    } else {

      db.reviewInvitations.push(invitation);

    }

    this.saveDb(db);

    return invitation;

  }



  public static claimGuestHistoryForActor(actorId: string, phone: string) {

    const db = this.getDb();

    const result = GuestClaimService.applyClaim({

      actorId,

      verifiedPhone: phone,

      guestIdentities: db.guestIdentities || [],

      orders: db.orders || [],

      transactions: [],

    });



    db.guestIdentities = result.updatedGuestIdentities;

    db.orders = result.updatedOrders;

    this.saveDb(db);

    return result;

  }



  /**

   * Xác nhận thanh toán đơn hàng nguyên tử (Local File DB)

   */

  public static confirmOrderPayment(params: {
    order_id: string;
    amount: number;
    payment_method?: string;
    provider_reference?: string;
    idempotency_key: string;
    is_simulation?: boolean;
  }): {
    success: boolean;
    code: "SUCCESS" | "ALREADY_PROCESSED" | "IN_PROGRESS" | "ORDER_NOT_FOUND" | "STORAGE_ERROR" | "SIMULATION_NOT_ALLOWED" | "INVALID_AMOUNT";
    order?: Order;
    ledger_entry?: LedgerEntry;
    error?: string;
  } {
    const { order_id, amount, payment_method, provider_reference, idempotency_key, is_simulation } = params;

    if (!order_id || !idempotency_key) {
      return { success: false, code: "ORDER_NOT_FOUND", error: "Missing order_id or idempotency_key" };
    }

    if (typeof amount !== "number" || amount <= 0) {
      return { success: false, code: "INVALID_AMOUNT", error: "Invalid payment amount" };
    }

    // Backend verification of simulation permission:
    const isSimulationAllowed = process.env.NODE_ENV !== "production" || process.env.ALLOW_PAYMENT_SIMULATION === "true";
    if (is_simulation && !isSimulationAllowed) {
      return { success: false, code: "SIMULATION_NOT_ALLOWED", error: "Payment simulation is disabled in this environment" };
    }

    const currentDb = this.getDb();
    currentDb.idempotency_records = currentDb.idempotency_records || {};

    // 1. Idempotency Check
    const existingKey = currentDb.idempotency_records[idempotency_key];
    if (existingKey) {
      const now = Date.now();
      const createdAt = existingKey.created_at ? new Date(existingKey.created_at).getTime() : 0;
      const isStale = (now - createdAt) > 60000; // > 60 seconds considered stale/crashed

      if (existingKey.status === "PROCESSING" && !isStale) {
        return { success: false, code: "IN_PROGRESS", error: "Transaction is currently being processed" };
      }

      if (existingKey.status === "COMPLETED") {
        const foundOrder = currentDb.orders?.find(o => o.id === existingKey.order_id || o.order_number === existingKey.order_id);
        const foundLedger = currentDb.ledger?.find(l => l.id === existingKey.ledger_id || l.idempotency_key === idempotency_key);
        return {
          success: true,
          code: "ALREADY_PROCESSED",
          order: foundOrder,
          ledger_entry: foundLedger
        };
      }
    }

    // 2. Find target order
    const orderIndex = (currentDb.orders || []).findIndex(
      (o) => o.id === order_id || o.order_number === order_id
    );

    if (orderIndex === -1) {
      return { success: false, code: "ORDER_NOT_FOUND", error: `Order ${order_id} not found` };
    }

    // 3. Copy-on-write clone to prevent in-memory mutation before disk flush
    const clonedDb: ServerDatabase = JSON.parse(JSON.stringify(currentDb));
    clonedDb.idempotency_records = clonedDb.idempotency_records || {};
    clonedDb.ledger = clonedDb.ledger || [];

    const targetOrder = clonedDb.orders[orderIndex];

    // Check if already paid
    if (targetOrder.payment?.payment_status === "PAID" || targetOrder.payment_status === "PAID") {
      const foundLedger = clonedDb.ledger.find(l => l.reference_id === targetOrder.id);
      clonedDb.idempotency_records[idempotency_key] = {
        status: "COMPLETED",
        order_id: targetOrder.id,
        ledger_id: foundLedger?.id,
        created_at: new Date().toISOString()
      };
      this.saveDb(clonedDb);
      return {
        success: true,
        code: "ALREADY_PROCESSED",
        order: targetOrder,
        ledger_entry: foundLedger
      };
    }

    // Mark as in-progress in clonedDb
    clonedDb.idempotency_records[idempotency_key] = {
      status: "PROCESSING",
      order_id: targetOrder.id,
      created_at: new Date().toISOString()
    };

    // Update target order with version increment
    targetOrder.order_status = "CONFIRMED";
    targetOrder.payment_status = "PAID";
    targetOrder.version = (targetOrder.version || 1) + 1;
    targetOrder.updated_at = new Date().toISOString();

    if (targetOrder.payment) {
      targetOrder.payment.payment_status = "PAID";
      targetOrder.payment.paid_at = new Date().toISOString();
      targetOrder.payment.amount_paid = amount;
      targetOrder.payment.provider_reference = provider_reference || idempotency_key;
      targetOrder.payment.is_simulation = !!is_simulation;
      targetOrder.payment.updated_at = new Date().toISOString();
    } else {
      targetOrder.payment = {
        id: "pay-" + Date.now(),
        organization_id: targetOrder.organization_id || "org_default",
        order_id: targetOrder.id,
        payment_method: (payment_method as any) || "VIETQR",
        payment_status: "PAID",
        amount: amount,
        amount_paid: amount,
        currency: "VND",
        provider: "VIETQR",
        provider_reference: provider_reference || idempotency_key,
        is_simulation: !!is_simulation,
        paid_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
    }

    // Create corresponding Ledger entry
    const newLedgerEntry: LedgerEntry = {
      id: "led-" + Date.now(),
      organization_id: targetOrder.organization_id || "org_default",
      entry_type: "PAYMENT_RECEIVED",
      direction: "CREDIT",
      amount: amount,
      reference_type: "ORDER",
      reference_id: targetOrder.id,
      description: `Thu tiền đơn hàng ${targetOrder.order_number}${is_simulation ? " (Test Pay)" : ""}`,
      is_simulation: !!is_simulation,
      idempotency_key: idempotency_key,
      created_at: new Date().toISOString()
    };
    clonedDb.ledger.push(newLedgerEntry);

    // Mark idempotency completed
    clonedDb.idempotency_records[idempotency_key] = {
      status: "COMPLETED",
      order_id: targetOrder.id,
      ledger_id: newLedgerEntry.id,
      created_at: new Date().toISOString()
    };

    // Commit to disk
    const saved = this.saveDb(clonedDb);
    if (!saved) {
      return {
        success: false,
        code: "STORAGE_ERROR",
        error: "Failed to persist transaction to disk"
      };
    }

    return {
      success: true,
      code: "SUCCESS",
      order: targetOrder,
      ledger_entry: newLedgerEntry
    };
  }
}
