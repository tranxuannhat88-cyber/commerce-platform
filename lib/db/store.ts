"use client";

import { triggerNotificationAlert } from "@/lib/client/notification-sound";

import { useState, useEffect } from "react";
import {
  Organization,
  OrganizationMember,
  PersonalActor,
  WorkContext,
  Store,
  BusinessParty,
  Category,
  Collection,
  Offer,
  RequestRFQ,
  Quotation,
  QuotationVersion,
  DocumentHash,
  VerificationRecord,
  MerkleBatch,
  BlockchainAnchor,
  Transaction,
  Order,
  Payment,
  Warehouse,
  InventoryItem,
  InventoryMovement,
  LedgerEntry,
  Expense,
  AppNotification,
  OfferVariant,
  RequestItem,
  QuotationItem,
  OrderItem,
  Product,
  ShippingMethod,
  ShippingZone,
  OrderShippingSnapshot,
  ShippingStatus,
  ActorPaymentAccount,
  StorePaymentSettings,
  StoreFulfillmentSettings,
  PaymentMethodType,
  FulfillmentMethodType,
  TemplateLicense,
  StoreCustomizationSettings,
  TransactionReview,
  ReviewReport,
  ActorReviewStats,
  ReviewRole,
  ReviewResponse,
  GuestIdentity,
  ReviewInvitation,
} from "@/types";
import { TransactionReviewService } from "@/lib/services/transaction-review-service";
import { ReviewRevealService } from "@/lib/services/review-reveal-service";
import { ReviewEligibilityService } from "@/lib/services/review-eligibility-service";
import { GuestIdentityService } from "@/lib/services/guest-identity-service";
import { GuestClaimService } from "@/lib/services/guest-claim-service";
import { computeFinancialMetrics } from "@/lib/finance/financial-metrics";
import { clearCartsOnNormalLogout } from "@/lib/client/buyer-cart-storage";
import { ACTIVE_USER_MARKER_KEY } from "@/lib/client/draft-namespace";

import {
  INITIAL_PERSONAL_ACTOR,
  INITIAL_ORGANIZATION,
  INITIAL_ORGANIZATIONS,
  INITIAL_ORGANIZATION_MEMBERS,
  INITIAL_STORE,
  INITIAL_PAYMENT_ACCOUNTS,
  INITIAL_CATEGORIES,
  INITIAL_COLLECTIONS,
  INITIAL_OFFERS,
  INITIAL_PRODUCTS,
  INITIAL_WAREHOUSES,
  INITIAL_INVENTORY,
  INITIAL_MOVEMENTS,
  INITIAL_REQUESTS,
  INITIAL_QUOTATIONS,
  INITIAL_ORDERS,
  INITIAL_PARTIES,
  INITIAL_LEDGER,
  INITIAL_EXPENSES,
  INITIAL_NOTIFICATIONS,
  INITIAL_DOCUMENT_HASHES,
  INITIAL_QUOTATION_VERSIONS,
  INITIAL_VERIFICATION_RECORDS,
  INITIAL_MERKLE_BATCHES,
  INITIAL_BLOCKCHAIN_ANCHORS,
  INITIAL_TRANSACTIONS,
  INITIAL_SHIPPING_METHODS,
  INITIAL_SHIPPING_ZONES,
  INITIAL_USER_IDENTITY,
  INITIAL_PASSKEYS,
  INITIAL_AUTH_SESSION,
  INITIAL_SUBSCRIPTION,
  INITIAL_SUBSCRIPTION_PERSONAL,
  INITIAL_SUBSCRIPTIONS,
  INITIAL_BILLING_ORDERS,
  INITIAL_BILLING_INVOICES,
  INITIAL_TEMPLATE_LICENSES,
} from "./mock-data";
import { UserIdentity, PasskeyCredential, AuthSession, AuthMethodType } from "@/lib/auth/types";
import { PhoneNormalizationService } from "@/lib/auth/phone";
import {
  Subscription,
  BillingOrder,
  BillingInvoice,
  BillingPlanCode,
  BillingPeriod,
  BillingOrderType,
} from "@/lib/billing/types";
import { BillingService } from "@/lib/billing/billing-service";
import { EntitlementService } from "@/lib/billing/entitlement-service";

import { ShippingCalculationService } from "@/lib/shipping/engine";
import { PaymentSettingsService } from "@/lib/services/payment-settings-service";
import { FulfillmentService } from "@/lib/services/fulfillment-service";
import { STORE_TEMPLATES, DEFAULT_TEMPLATE_ID } from "@/lib/templates/definitions";
import { TemplateEntitlementService } from "@/lib/templates/entitlement";

import { 
  generateOrderNumber, 
  generateRequestNumber, 
  generateQuotationNumber 
} from "@/lib/utils";

import { canonicalizeVerificationPayload } from "@/core/verification/canonical";
import { computeSHA256, quickSyncHash } from "@/core/verification/hasher";
import { MerkleTree } from "@/core/verification/merkle";
import { defaultBlockchainProvider } from "@/core/verification/blockchain-adapter";
import { SyncBridgeService } from "./sync-bridge";
import { checkLocalSessionModeEnabled, submitGuestCommand, submitSellerCommand } from "@/lib/client/order-api";
import { getTrustedServerRevision, rememberServerRevision, shouldApplyServerSnapshot } from "@/lib/client/server-revision";
import { PreviousOperationRecoveredError } from "@/lib/client/operation-recovery";
import {
  buildDraftStorageKey,
  clearSharedCommerceCaches,
  readNamespacedDraft,
  removeNamespacedDraft,
  syncActiveUserCacheBoundary,
  writeNamespacedDraft,
} from "@/lib/client/draft-namespace";
import {
  cancelAddonRenewalOnServer,
  cancelBillingRenewalOnServer,
  confirmBillingOrderOnServer,
  createBillingOrderOnServer,
  fetchActorBillingState,
  invalidateBillingStateCache,
  reactivateBillingRenewalOnServer,
  switchBillingPlanOnServer,
} from "@/lib/client/billing-api";

export {
  buildDraftStorageKey,
  readNamespacedDraft,
  writeNamespacedDraft,
  removeNamespacedDraft,
};

const STORAGE_KEYS = {
  PERSONAL_ACTOR: "commerce_personal_actor",
  ORGANIZATION: "commerce_org",
  ORGANIZATIONS: "commerce_organizations",
  ORGANIZATION_MEMBERS: "commerce_org_members",
  ACTIVE_CONTEXT: "commerce_active_context",
  STORE: "commerce_store",
  STORES: "commerce_stores_list",
  CATEGORIES: "commerce_categories",
  COLLECTIONS: "commerce_collections",
  OFFERS: "commerce_offers",
  PRODUCTS: "commerce_products",
  WAREHOUSES: "commerce_warehouses",
  INVENTORY: "commerce_inventory",
  MOVEMENTS: "commerce_movements",
  REQUESTS: "commerce_requests",
  QUOTATIONS: "commerce_quotations",
  QUOTATION_VERSIONS: "commerce_quote_versions",
  DOCUMENT_HASHES: "commerce_doc_hashes",
  VERIFICATION_RECORDS: "commerce_verif_records",
  MERKLE_BATCHES: "commerce_merkle_batches",
  BLOCKCHAIN_ANCHORS: "commerce_chain_anchors",
  TRANSACTIONS: "commerce_transactions",
  ORDERS: "commerce_orders",
  PARTIES: "commerce_parties",
  LEDGER: "commerce_ledger",
  EXPENSES: "commerce_expenses",
  NOTIFICATIONS: "commerce_notifications",
  SHIPPING_METHODS: "commerce_shipping_methods",
  SHIPPING_ZONES: "commerce_shipping_zones",
  PAYMENT_ACCOUNTS: "commerce_payment_accounts",
  USER: "commerce_user",
  PASSKEYS: "commerce_passkeys",
  SESSION: "commerce_session",
  SUBSCRIPTION: "commerce_subscription",
  SUBSCRIPTIONS: "commerce_subscriptions_list",
  BILLING_ORDERS: "commerce_billing_orders",
  BILLING_INVOICES: "commerce_billing_invoices",
  TEMPLATE_LICENSES: "commerce_template_licenses",
  REVIEWS: "commerce_reviews",
  REVIEW_REPORTS: "commerce_review_reports",
  ACTOR_REVIEW_STATS: "commerce_actor_review_stats",
  GUEST_IDENTITIES: "commerce_guest_identities",
  REVIEW_INVITATIONS: "commerce_review_invitations",
  DELETED_OFFERS: "commerce_deleted_offers",
};

export const SHARED_COMMERCE_STORAGE_KEYS = Object.values(STORAGE_KEYS);

export function isPublicStorefrontBrowserPath(pathname: string): boolean {
  if (!pathname) return false;
  if (
    pathname === "/login" ||
    pathname === "/lookup" ||
    pathname === "/pricing" ||
    pathname.startsWith("/s/") ||
    pathname.startsWith("/o/") ||
    pathname.startsWith("/seller/") ||
    pathname.startsWith("/review/") ||
    pathname.startsWith("/transaction/") ||
    pathname.startsWith("/verify")
  ) {
    return true;
  }
  return (
    /^\/[^/]+\/o\/[^/]+/.test(pathname) ||
    /^\/[^/]+\/checkout\/?$/.test(pathname) ||
    /^\/[^/]+\/order\/[^/]+/.test(pathname)
  );
}

export function clearSharedAuthState() {
  if (typeof window === "undefined") return;
  invalidateSharedFullStateCache();
  invalidateBillingStateCache();
  sharedPollAuthStopped = true;
  const prevUserId = window.localStorage.getItem(ACTIVE_USER_MARKER_KEY);
  clearSharedCommerceCaches(window.localStorage, SHARED_COMMERCE_STORAGE_KEYS);
  clearCartsOnNormalLogout(window.localStorage, prevUserId);
}

function getStored<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : fallback;
  } catch (e) {
    console.error(`Error reading ${key} from storage:`, e);
    return fallback;
  }
}

function dispatchStorageUpdate(key: string): void {
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key } }));
  }, 0);
}

function setStored<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    dispatchStorageUpdate(key);
  } catch (e: any) {
    console.warn(`Storage quota notice on ${key}, clearing cache...`, e);
    try {
      // Clear non-critical verification log cache to free storage quota
      localStorage.removeItem(STORAGE_KEYS.MERKLE_BATCHES);
      localStorage.removeItem(STORAGE_KEYS.BLOCKCHAIN_ANCHORS);
      localStorage.removeItem(STORAGE_KEYS.DOCUMENT_HASHES);
      localStorage.removeItem(STORAGE_KEYS.VERIFICATION_RECORDS);
      localStorage.removeItem(STORAGE_KEYS.LEDGER);
      localStorage.removeItem(STORAGE_KEYS.MOVEMENTS);
      localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);
      localStorage.setItem(key, JSON.stringify(value));
      dispatchStorageUpdate(key);
    } catch (retryErr) {
      console.error(`Critical storage save error for ${key}:`, retryErr);
    }
  }
}

export function createEmptyContextStore(
  actorId: string,
  actorType: "PERSONAL" | "ORGANIZATION" = "ORGANIZATION"
): Store {
  const safeId = !actorId || actorId === "actor_empty" ? "" : `store_${actorId}`;
  return {
    id: safeId,
    owner_actor_id: actorId,
    owner_actor_type: actorType,
    organization_id: actorId,
    store_name: "",
    slug: "",
    description: "",
    phone: "",
    email: "",
    address: "",
    is_active: true,
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

export function doesStoreBelongToContext(
  candidate: Store | null | undefined,
  ctx: Pick<WorkContext, "actor_id" | "context_type" | "organization_id">
): boolean {
  if (!candidate) return false;
  if (ctx.context_type === "ORGANIZATION") {
    const targetOrgId = ctx.organization_id || ctx.actor_id;
    return (
      candidate.organization_id === targetOrgId ||
      (candidate.owner_actor_type === "ORGANIZATION" && candidate.owner_actor_id === targetOrgId)
    );
  }
  if (candidate.owner_actor_type === "ORGANIZATION" && candidate.organization_id !== ctx.actor_id) {
    return false;
  }
  if (
    candidate.owner_actor_id &&
    ctx.actor_id &&
    ctx.actor_id !== "actor_empty" &&
    candidate.owner_actor_id !== ctx.actor_id &&
    candidate.organization_id !== ctx.actor_id
  ) {
    return false;
  }
  return true;
}

export function resolveContextStore(
  ctx: Pick<WorkContext, "actor_id" | "context_type" | "organization_id">,
  activeStore: Store,
  storesByActor?: Record<string, Store>
): Store {
  const targetKey = ctx.context_type === "ORGANIZATION" ? ctx.organization_id || ctx.actor_id : ctx.actor_id;
  const cachedStore = storesByActor?.[targetKey];
  if (cachedStore && doesStoreBelongToContext(cachedStore, ctx)) {
    return cachedStore;
  }
  if (doesStoreBelongToContext(activeStore, ctx)) {
    return activeStore;
  }
  return createEmptyContextStore(targetKey, ctx.context_type);
}

let sharedPullInFlight: Promise<Awaited<ReturnType<typeof SyncBridgeService.pullFullStateFromServer>> | null> | null = null;
let sharedPullCached: { at: number; data: Awaited<ReturnType<typeof SyncBridgeService.pullFullStateFromServer>> | null } | null = null;
let sharedRfqInFlight: Promise<any> | null = null;
let sharedRfqCached: { at: number; data: any } | null = null;
let sharedRevInFlight: Promise<number | null> | null = null;
let sharedRevCached: { at: number; revision: number | null } | null = null;
let sharedAuthMeInFlight: Promise<any> | null = null;
let sharedAuthMeCached: { at: number; data: any } | null = null;
let sharedLocalModeDisabled = false;
let sharedPollAuthStopped = false;
let sharedGuestSessionInFlight: Promise<boolean> | null = null;
let sharedGuestSessionReady: boolean | null = null;

export function invalidateSharedFullStateCache() {
  sharedPullCached = null;
  sharedRfqCached = null;
  sharedRevCached = null;
  sharedAuthMeCached = null;
  sharedPollAuthStopped = false;
  invalidateBillingStateCache();
}

async function fetchRevisionShared(): Promise<number | null> {
  const now = Date.now();
  if (sharedRevCached && now - sharedRevCached.at < 20_000) {
    return sharedRevCached.revision;
  }
  if (sharedRevInFlight) return sharedRevInFlight;
  sharedRevInFlight = fetch("/api/sync/revision", { credentials: "same-origin", cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const rev = data?.success && typeof data.revision === "number" ? data.revision : null;
      sharedRevCached = { at: Date.now(), revision: rev };
      return rev;
    })
    .catch(() => null)
    .finally(() => {
      sharedRevInFlight = null;
    });
  return sharedRevInFlight;
}

async function pullRfqShared(): Promise<any> {
  const now = Date.now();
  if (sharedRfqCached && now - sharedRfqCached.at < 6000) {
    return sharedRfqCached.data;
  }
  if (sharedRfqInFlight) return sharedRfqInFlight;
  sharedRfqInFlight = fetch("/api/rfq/requests", { credentials: "same-origin", cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      sharedRfqCached = { at: Date.now(), data };
      return data;
    })
    .catch(() => null)
    .finally(() => {
      sharedRfqInFlight = null;
    });
  return sharedRfqInFlight;
}

async function fetchAuthMeShared(): Promise<any> {
  const now = Date.now();
  if (sharedAuthMeCached && now - sharedAuthMeCached.at < 10_000) {
    return sharedAuthMeCached.data;
  }
  if (sharedAuthMeInFlight) return sharedAuthMeInFlight;
  sharedAuthMeInFlight = fetch("/api/auth/me", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      sharedAuthMeCached = { at: Date.now(), data };
      return data;
    })
    .catch(() => null)
    .finally(() => {
      sharedAuthMeInFlight = null;
    });
  return sharedAuthMeInFlight;
}

async function pullFullStateShared(): Promise<Awaited<ReturnType<typeof SyncBridgeService.pullFullStateFromServer>> | null> {
  const now = Date.now();
  if (sharedPullCached && now - sharedPullCached.at < 6000) {
    return sharedPullCached.data;
  }
  if (sharedPullInFlight) return sharedPullInFlight;
  sharedPullInFlight = SyncBridgeService.pullFullStateFromServer()
    .then((data) => {
      sharedPullCached = { at: Date.now(), data };
      return data;
    })
    .catch(() => null)
    .finally(() => {
      sharedPullInFlight = null;
    });
  return sharedPullInFlight;
}

async function probeGuestLocalSessionOnce(): Promise<boolean> {
  if (sharedLocalModeDisabled) return false;
  if (sharedGuestSessionReady === true) return true;
  const localEnabled = await checkLocalSessionModeEnabled();
  if (localEnabled === false) {
    sharedLocalModeDisabled = true;
    sharedGuestSessionReady = false;
    return false;
  }
  if (sharedGuestSessionInFlight) return sharedGuestSessionInFlight;
  sharedGuestSessionInFlight = fetch("/api/local/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ role: "guest" }),
  })
    .then((res) => {
      if (res.status === 403) {
        sharedLocalModeDisabled = true;
        sharedGuestSessionReady = false;
        return false;
      }
      sharedGuestSessionReady = res.ok;
      return res.ok;
    })
    .catch(() => false)
    .finally(() => {
      sharedGuestSessionInFlight = null;
    });
  return sharedGuestSessionInFlight;
}

export function useCommerceStore() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [personalActor, setPersonalActorState] = useState<PersonalActor>(INITIAL_PERSONAL_ACTOR);
  const [organization, setOrgState] = useState<Organization>(INITIAL_ORGANIZATION);
  const [organizations, setOrganizationsState] = useState<Organization[]>(INITIAL_ORGANIZATIONS);
  const [organizationMembers, setOrgMembersState] = useState<OrganizationMember[]>(INITIAL_ORGANIZATION_MEMBERS);
  const [currentContext, setCurrentContextState] = useState<WorkContext>({
    actor_id: INITIAL_PERSONAL_ACTOR.id,
    context_type: "PERSONAL",
    display_name: INITIAL_PERSONAL_ACTOR.display_name,
    plan_code: "FREE",
    is_active: true,
  });

  const [store, setStoreState] = useState<Store>(INITIAL_STORE);
  const [categories, setCategoriesState] = useState<Category[]>(INITIAL_CATEGORIES);
  const [collections, setCollectionsState] = useState<Collection[]>(INITIAL_COLLECTIONS);
  const [offers, setOffersState] = useState<Offer[]>(INITIAL_OFFERS);
  const [products, setProductsState] = useState<Product[]>(INITIAL_PRODUCTS);
  const [warehouses, setWarehousesState] = useState<Warehouse[]>(INITIAL_WAREHOUSES);
  const [inventory, setInventoryState] = useState<InventoryItem[]>(INITIAL_INVENTORY);
  const [movements, setMovementsState] = useState<InventoryMovement[]>(INITIAL_MOVEMENTS);
  const [requests, setRequestsState] = useState<RequestRFQ[]>(INITIAL_REQUESTS);
  const [quotations, setQuotationsState] = useState<Quotation[]>(INITIAL_QUOTATIONS);
  const [quotationVersions, setQuoteVersionsState] = useState<QuotationVersion[]>(INITIAL_QUOTATION_VERSIONS);
  const [documentHashes, setDocHashesState] = useState<DocumentHash[]>(INITIAL_DOCUMENT_HASHES);
  const [verificationRecords, setVerifRecordsState] = useState<VerificationRecord[]>(INITIAL_VERIFICATION_RECORDS);
  const [merkleBatches, setMerkleBatchesState] = useState<MerkleBatch[]>(INITIAL_MERKLE_BATCHES);
  const [blockchainAnchors, setChainAnchorsState] = useState<BlockchainAnchor[]>(INITIAL_BLOCKCHAIN_ANCHORS);
  const [transactions, setTransactionsState] = useState<Transaction[]>(INITIAL_TRANSACTIONS);
  const [orders, setOrdersState] = useState<Order[]>(INITIAL_ORDERS);
  const [parties, setPartiesState] = useState<BusinessParty[]>(INITIAL_PARTIES);
  const [ledger, setLedgerState] = useState<LedgerEntry[]>(INITIAL_LEDGER);
  const [expenses, setExpensesState] = useState<Expense[]>(INITIAL_EXPENSES);
  const [notifications, setNotificationsState] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);
  const [shippingMethods, setShippingMethodsState] = useState<ShippingMethod[]>(INITIAL_SHIPPING_METHODS);
  const [shippingZones, setShippingZonesState] = useState<ShippingZone[]>(INITIAL_SHIPPING_ZONES);
  const [paymentAccounts, setPaymentAccountsState] = useState<ActorPaymentAccount[]>(INITIAL_PAYMENT_ACCOUNTS);
  const [currentUser, setCurrentUserState] = useState<UserIdentity | null>(INITIAL_USER_IDENTITY);
  const [currentSession, setCurrentSessionState] = useState<AuthSession | null>(INITIAL_AUTH_SESSION);
  const [passkeys, setPasskeysState] = useState<PasskeyCredential[]>(INITIAL_PASSKEYS);
  const [subscription, setSubscriptionState] = useState<Subscription>(INITIAL_SUBSCRIPTION);
  const [subscriptions, setSubscriptionsState] = useState<Subscription[]>(INITIAL_SUBSCRIPTIONS);
  const [billingOrders, setBillingOrdersState] = useState<BillingOrder[]>(INITIAL_BILLING_ORDERS);
  const [billingInvoices, setBillingInvoicesState] = useState<BillingInvoice[]>(INITIAL_BILLING_INVOICES);
  const [templateLicenses, setTemplateLicensesState] = useState<TemplateLicense[]>(INITIAL_TEMPLATE_LICENSES);
  const [reviews, setReviewsState] = useState<TransactionReview[]>([]);
  const [reviewReports, setReviewReportsState] = useState<ReviewReport[]>([]);
  const [actorReviewStats, setActorReviewStatsState] = useState<Record<string, ActorReviewStats>>({});
  const [guestIdentities, setGuestIdentitiesState] = useState<GuestIdentity[]>([]);
  const [reviewInvitations, setReviewInvitationsState] = useState<ReviewInvitation[]>([]);

  useEffect(() => {
    // PURGE GUARD: Automatically clear stale mock data from previous sessions
    const PURGE_VERSION_KEY = "commerce_data_purge_version";
    const CURRENT_PURGE_VERSION = "2026_08_31_CLEAN_INTERNAL_TEST_V1";
    if (typeof window !== "undefined") {
      const storedPurgeVer = localStorage.getItem(PURGE_VERSION_KEY);
      if (storedPurgeVer !== CURRENT_PURGE_VERSION) {
        Object.values(STORAGE_KEYS).forEach((key) => {
          localStorage.removeItem(key);
        });
        localStorage.setItem(PURGE_VERSION_KEY, CURRENT_PURGE_VERSION);
      }
    }

    const storedUser = getStored<UserIdentity | null>(STORAGE_KEYS.USER, INITIAL_USER_IDENTITY);
    const onPublicPath =
      typeof window !== "undefined" && isPublicStorefrontBrowserPath(window.location.pathname);

    const authPromise: Promise<any> =
      typeof window !== "undefined" && !(onPublicPath && !storedUser)
        ? fetchAuthMeShared()
            .then((data) => {
              if (!data?.success || !data?.user) return data;
              sharedPollAuthStopped = false;
              const switched = syncActiveUserCacheBoundary(
            window.localStorage,
            data.user.id,
            SHARED_COMMERCE_STORAGE_KEYS
          );
          if (switched) {
            invalidateSharedFullStateCache();
            setOrdersState([]);
            setProductsState([]);
            setOffersState([]);
            setPartiesState([]);
            setLedgerState([]);
            setExpensesState([]);
            setNotificationsState([]);
          }
          const resolvedPersonalId = data.user.personal_actor_id || data.user.id;
          const prevPersonal = getStored<PersonalActor>(STORAGE_KEYS.PERSONAL_ACTOR, INITIAL_PERSONAL_ACTOR);
          const nextPersonal: PersonalActor = {
            ...prevPersonal,
            id: resolvedPersonalId,
            user_id: data.user.id,
            display_name: data.user.full_name || prevPersonal.display_name || "Thành viên",
            avatar_url: prevPersonal.avatar_url,
          };
          setPersonalActorState(nextPersonal);
          setStored(STORAGE_KEYS.PERSONAL_ACTOR, nextPersonal);
          if (!storedActiveContext || storedActiveContext.actor_id === "actor_empty") {
            const nextActorId = data.session?.active_actor_id || resolvedPersonalId;
            const nextType = data.session?.active_actor_type === "ORGANIZATION" ? "ORGANIZATION" : "PERSONAL";
            const nextCtx: WorkContext = {
              actor_id: nextActorId,
              context_type: nextType,
              organization_id: nextType === "ORGANIZATION" ? nextActorId : undefined,
              display_name: data.user.full_name || "Cá nhân",
              role: "OWNER",
              plan_code: "FREE",
              is_active: true,
            };
            setCurrentContextState(nextCtx);
            setStored(STORAGE_KEYS.ACTIVE_CONTEXT, nextCtx);
          }
          setCurrentUserState((prev) => {
            const now = new Date().toISOString();
            const nextUser: UserIdentity = {
              user_code: prev?.user_code || data.user.id,
              status: prev?.status || "ACTIVE",
              is_phone_verified: prev?.is_phone_verified ?? true,
              is_email_verified: prev?.is_email_verified ?? false,
              created_at: prev?.created_at || now,
              updated_at: now,
              avatar_url: prev?.avatar_url,
              id: data.user.id,
              full_name: data.user.full_name || prev?.full_name || "Thành viên",
              primary_phone: data.user.phone_normalized || prev?.primary_phone || "",
              primary_email: data.user.primary_email ?? prev?.primary_email,
            };
            setStored(STORAGE_KEYS.USER, nextUser);
            return nextUser;
          });
          const billingActorId =
            storedActiveContext?.actor_id || data.user.personal_actor_id || data.user.id;
          fetchActorBillingState(billingActorId)
            .then((snap) => {
              const resolvedSub: Subscription = snap.subscription || {
                ...INITIAL_SUBSCRIPTION_PERSONAL,
                actor_id: billingActorId,
                actor_name: data.user.full_name || "Cá nhân",
                plan_id: "plan-free",
                plan_code: "FREE",
                status: "ACTIVE",
                billing_period: "MONTHLY",
                items: [],
                updated_at: new Date().toISOString(),
              };
              setSubscriptionState(resolvedSub);
              setStored(STORAGE_KEYS.SUBSCRIPTION, resolvedSub);
              const nextSubs = BillingService.upsertSubscriptionInList(
                getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, INITIAL_SUBSCRIPTIONS),
                resolvedSub
              );
              setSubscriptionsState(nextSubs);
              setStored(STORAGE_KEYS.SUBSCRIPTIONS, nextSubs);
              const curCtx = getStored<WorkContext | null>(STORAGE_KEYS.ACTIVE_CONTEXT, null);
              if (curCtx && curCtx.actor_id === billingActorId) {
                const nextCtx = { ...curCtx, plan_code: resolvedSub.plan_code };
                setCurrentContextState(nextCtx);
                setStored(STORAGE_KEYS.ACTIVE_CONTEXT, nextCtx);
              }
              setBillingOrdersState(snap.orders);
              setBillingInvoicesState(snap.invoices);
              writeNamespacedDraft(
                window.localStorage,
                data.user.id,
                billingActorId,
                "billing_cache",
                snap
              );
            })
            .catch(() => {});
          return data;
        })
        .catch(() => null)
        : Promise.resolve(null);
    const storedPersonal = getStored<PersonalActor>(STORAGE_KEYS.PERSONAL_ACTOR, INITIAL_PERSONAL_ACTOR);
    const storedOrgs = getStored<Organization[]>(STORAGE_KEYS.ORGANIZATIONS, INITIAL_ORGANIZATIONS);
    const storedMembers = getStored<OrganizationMember[]>(STORAGE_KEYS.ORGANIZATION_MEMBERS, INITIAL_ORGANIZATION_MEMBERS);
    const storedSubs = getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, INITIAL_SUBSCRIPTIONS);
    const storedLicenses = getStored<TemplateLicense[]>(STORAGE_KEYS.TEMPLATE_LICENSES, INITIAL_TEMPLATE_LICENSES);
    const storedActiveContext = getStored<WorkContext | null>(STORAGE_KEYS.ACTIVE_CONTEXT, null);

    setCurrentUserState(storedUser);
    setTemplateLicensesState(storedLicenses);

    const effectiveUserName = storedUser?.full_name || storedPersonal.display_name || "Cá nhân";
    const effectivePersonalActor: PersonalActor = {
      ...storedPersonal,
      user_id: storedUser?.id || storedPersonal.user_id,
      display_name: effectiveUserName,
      phone: storedUser?.primary_phone || storedPersonal.phone,
      email: storedUser?.primary_email || storedPersonal.email,
    };

    setPersonalActorState(effectivePersonalActor);
    setOrganizationsState(storedOrgs);
    setOrgMembersState(storedMembers);
    setSubscriptionsState(storedSubs);

    const storedActiveSub = getStored<Subscription | null>(STORAGE_KEYS.SUBSCRIPTION, null);
    let resolvedInitialCtx: WorkContext;
    if (storedActiveContext) {
      if (storedActiveContext.context_type === "PERSONAL") {
        const updatedPersonalCtx: WorkContext = {
          ...storedActiveContext,
          display_name: effectiveUserName,
        };
        resolvedInitialCtx = updatedPersonalCtx;
        setCurrentContextState(updatedPersonalCtx);
        const sub =
          BillingService.resolveLatestActorSubscription(storedPersonal.id, storedActiveSub, storedSubs) ||
          INITIAL_SUBSCRIPTION_PERSONAL;
        setSubscriptionState(sub);
      } else if (storedActiveContext.organization_id) {
        const matchingOrg = storedOrgs.find((o) => o.id === storedActiveContext.organization_id) || storedOrgs[0];
        if (matchingOrg) {
          setOrgState(matchingOrg);
          resolvedInitialCtx = {
            ...storedActiveContext,
            display_name: matchingOrg.short_name || matchingOrg.name,
          };
          setCurrentContextState(resolvedInitialCtx);
        } else {
          resolvedInitialCtx = storedActiveContext;
        }
        const sub = matchingOrg
          ? BillingService.resolveLatestActorSubscription(matchingOrg.id, storedActiveSub, storedSubs)
          : null;
        if (sub) setSubscriptionState(sub);
      } else {
        resolvedInitialCtx = storedActiveContext;
      }
    } else {
      const defaultCtx: WorkContext = {
        actor_id: effectivePersonalActor.id,
        context_type: "PERSONAL",
        display_name: effectiveUserName,
        plan_code: "FREE",
        is_active: true,
      };
      resolvedInitialCtx = defaultCtx;
      setCurrentContextState(defaultCtx);
      setOrgState(getStored(STORAGE_KEYS.ORGANIZATION, INITIAL_ORGANIZATION));
      setSubscriptionState(getStored(STORAGE_KEYS.SUBSCRIPTION, INITIAL_SUBSCRIPTION_PERSONAL));
    }

    const storedStore = getStored(STORAGE_KEYS.STORE, INITIAL_STORE);
    const storedStoresMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
    if (storedStore && !storedStoresMap[effectivePersonalActor.id] && doesStoreBelongToContext(storedStore, { actor_id: effectivePersonalActor.id, context_type: "PERSONAL" })) {
      storedStoresMap[effectivePersonalActor.id] = storedStore;
      setStored(STORAGE_KEYS.STORES, storedStoresMap);
    }
    setStoreState(resolveContextStore(resolvedInitialCtx, storedStore, storedStoresMap));
    setCategoriesState(getStored(STORAGE_KEYS.CATEGORIES, INITIAL_CATEGORIES));
    setCollectionsState(getStored(STORAGE_KEYS.COLLECTIONS, INITIAL_COLLECTIONS));
    const rawOffers = getStored<Offer[]>(STORAGE_KEYS.OFFERS, INITIAL_OFFERS);
    const sanitizedOffers = rawOffers.map((o) => ({
      ...o,
      image_url: o.image_url && o.image_url.includes("images.unsplash.com") ? undefined : o.image_url,
      items: o.items?.map((it) => ({
        ...it,
        image_url: it.image_url && it.image_url.includes("images.unsplash.com") ? undefined : it.image_url,
      })),
    }));
    setOffersState(sanitizedOffers);
    setStored(STORAGE_KEYS.OFFERS, sanitizedOffers);

    const rawProducts = getStored<Product[]>(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS);
    const sanitizedProducts = rawProducts.map((p) => ({
      ...p,
      image_url: p.image_url && p.image_url.includes("images.unsplash.com") ? undefined : p.image_url,
    }));
    setProductsState(sanitizedProducts);
    setStored(STORAGE_KEYS.PRODUCTS, sanitizedProducts);
    setWarehousesState(getStored(STORAGE_KEYS.WAREHOUSES, INITIAL_WAREHOUSES));
    setInventoryState(getStored(STORAGE_KEYS.INVENTORY, INITIAL_INVENTORY));
    setMovementsState(getStored(STORAGE_KEYS.MOVEMENTS, INITIAL_MOVEMENTS));
    setRequestsState(getStored(STORAGE_KEYS.REQUESTS, INITIAL_REQUESTS));
    setQuotationsState(getStored(STORAGE_KEYS.QUOTATIONS, INITIAL_QUOTATIONS));
    setQuoteVersionsState(getStored(STORAGE_KEYS.QUOTATION_VERSIONS, INITIAL_QUOTATION_VERSIONS));
    setDocHashesState(getStored(STORAGE_KEYS.DOCUMENT_HASHES, INITIAL_DOCUMENT_HASHES));
    setVerifRecordsState(getStored(STORAGE_KEYS.VERIFICATION_RECORDS, INITIAL_VERIFICATION_RECORDS));
    setMerkleBatchesState(getStored(STORAGE_KEYS.MERKLE_BATCHES, INITIAL_MERKLE_BATCHES));
    setChainAnchorsState(getStored(STORAGE_KEYS.BLOCKCHAIN_ANCHORS, INITIAL_BLOCKCHAIN_ANCHORS));
    setTransactionsState(getStored(STORAGE_KEYS.TRANSACTIONS, INITIAL_TRANSACTIONS));
    setOrdersState(getStored(STORAGE_KEYS.ORDERS, INITIAL_ORDERS));
    setPartiesState(getStored(STORAGE_KEYS.PARTIES, INITIAL_PARTIES));
    setLedgerState(getStored(STORAGE_KEYS.LEDGER, INITIAL_LEDGER));
    setExpensesState(getStored(STORAGE_KEYS.EXPENSES, INITIAL_EXPENSES));
    setNotificationsState(getStored(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS));
    setShippingMethodsState(getStored(STORAGE_KEYS.SHIPPING_METHODS, INITIAL_SHIPPING_METHODS));
    setShippingZonesState(getStored(STORAGE_KEYS.SHIPPING_ZONES, INITIAL_SHIPPING_ZONES));
    setPaymentAccountsState(getStored(STORAGE_KEYS.PAYMENT_ACCOUNTS, INITIAL_PAYMENT_ACCOUNTS));
    setCurrentSessionState(getStored(STORAGE_KEYS.SESSION, INITIAL_AUTH_SESSION));
    setPasskeysState(getStored(STORAGE_KEYS.PASSKEYS, INITIAL_PASSKEYS));
    setBillingOrdersState([]);
    setBillingInvoicesState([]);
    setReviewsState(getStored(STORAGE_KEYS.REVIEWS, []));
    setReviewReportsState(getStored(STORAGE_KEYS.REVIEW_REPORTS, []));
    setActorReviewStatsState(getStored(STORAGE_KEYS.ACTOR_REVIEW_STATS, {}));
    setGuestIdentitiesState(getStored(STORAGE_KEYS.GUEST_IDENTITIES, []));
    setReviewInvitationsState(getStored(STORAGE_KEYS.REVIEW_INVITATIONS, []));
    setIsLoaded(true);

    const handleStorageUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<{ key?: string }>;
      const updatedKey = customEvent?.detail?.key;

      if (!updatedKey) return;

      switch (updatedKey) {
        case STORAGE_KEYS.OFFERS:
          setOffersState(getStored(STORAGE_KEYS.OFFERS, INITIAL_OFFERS));
          break;
        case STORAGE_KEYS.PRODUCTS:
          setProductsState(getStored(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS));
          break;
        case STORAGE_KEYS.STORE: {
          const latestCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
          const latestStoresMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
          setStoreState(resolveContextStore(latestCtx, getStored(STORAGE_KEYS.STORE, INITIAL_STORE), latestStoresMap));
          break;
        }
        case STORAGE_KEYS.REVIEWS:
          setReviewsState(getStored(STORAGE_KEYS.REVIEWS, []));
          break;
        case STORAGE_KEYS.REVIEW_REPORTS:
          setReviewReportsState(getStored(STORAGE_KEYS.REVIEW_REPORTS, []));
          break;
        case STORAGE_KEYS.USER:
        case STORAGE_KEYS.PERSONAL_ACTOR:
        case STORAGE_KEYS.ORGANIZATION:
        case STORAGE_KEYS.ORGANIZATIONS:
        case STORAGE_KEYS.ORGANIZATION_MEMBERS:
        case STORAGE_KEYS.ACTIVE_CONTEXT: {
          const uLatest = getStored<UserIdentity | null>(STORAGE_KEYS.USER, INITIAL_USER_IDENTITY);
          const pLatest = getStored<PersonalActor>(STORAGE_KEYS.PERSONAL_ACTOR, INITIAL_PERSONAL_ACTOR);
          const oListLatest = getStored<Organization[]>(STORAGE_KEYS.ORGANIZATIONS, INITIAL_ORGANIZATIONS);
          const mListLatest = getStored<OrganizationMember[]>(STORAGE_KEYS.ORGANIZATION_MEMBERS, INITIAL_ORGANIZATION_MEMBERS);
          const sLatest = getStored<Subscription | null>(STORAGE_KEYS.SUBSCRIPTION, null);
          const sListLatest = getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, INITIAL_SUBSCRIPTIONS);
          const ctxLatest = getStored<WorkContext | null>(STORAGE_KEYS.ACTIVE_CONTEXT, null);

          if (updatedKey === STORAGE_KEYS.USER || uLatest) {
            setCurrentUserState(uLatest);
          }

          const actorName = uLatest?.full_name || pLatest.display_name || "Cá nhân";
          const actorObj: PersonalActor = {
            ...pLatest,
            user_id: uLatest?.id || pLatest.user_id,
            display_name: actorName,
          };
          setPersonalActorState(actorObj);
          setOrganizationsState(oListLatest);
          setOrgMembersState(mListLatest);
          setSubscriptionsState(sListLatest);

          if (ctxLatest) {
            if (ctxLatest.context_type === "PERSONAL") {
              setCurrentContextState({ ...ctxLatest, display_name: actorName });
            } else {
              setCurrentContextState(ctxLatest);
            }
            const resolvedSub = BillingService.resolveLatestActorSubscription(ctxLatest.actor_id, sLatest, sListLatest);
            if (resolvedSub) setSubscriptionState(resolvedSub);
            const latestStoresMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
            setStoreState(resolveContextStore(ctxLatest, getStored(STORAGE_KEYS.STORE, INITIAL_STORE), latestStoresMap));
          }
          break;
        }
        case STORAGE_KEYS.PAYMENT_ACCOUNTS:
          setPaymentAccountsState(getStored(STORAGE_KEYS.PAYMENT_ACCOUNTS, INITIAL_PAYMENT_ACCOUNTS));
          break;
        case STORAGE_KEYS.NOTIFICATIONS:
          setNotificationsState(getStored(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS));
          break;
        case STORAGE_KEYS.ORDERS:
          setOrdersState(getStored(STORAGE_KEYS.ORDERS, INITIAL_ORDERS));
          break;
        default:
          break;
      }
    };

    const handleNativeStorage = (e: StorageEvent) => {
      if (!e.key) return;
      if (e.key === STORAGE_KEYS.ORDERS) {
        setOrdersState(getStored(STORAGE_KEYS.ORDERS, INITIAL_ORDERS));
      }
      if (e.key === STORAGE_KEYS.NOTIFICATIONS) {
        setNotificationsState(getStored(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS));
      }
      if (e.key === STORAGE_KEYS.OFFERS) {
        setOffersState(getStored(STORAGE_KEYS.OFFERS, INITIAL_OFFERS));
      }
      if (e.key === STORAGE_KEYS.STORE) {
        setStoreState(getStored(STORAGE_KEYS.STORE, INITIAL_STORE));
      }
    };

    window.addEventListener("commerce_storage_update", handleStorageUpdate);
    window.addEventListener("storage", handleNativeStorage);

    // Initial background sync to Server Database
    const initialOffers = getStored<Offer[]>(STORAGE_KEYS.OFFERS, INITIAL_OFFERS);
    const initialStore = getStored<Store>(STORAGE_KEYS.STORE, INITIAL_STORE);
    const initialAccounts = getStored<ActorPaymentAccount[]>(STORAGE_KEYS.PAYMENT_ACCOUNTS, INITIAL_PAYMENT_ACCOUNTS);
    const initialProducts = getStored<Product[]>(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS);
    const initialOrders = getStored<Order[]>(STORAGE_KEYS.ORDERS, INITIAL_ORDERS);
    const initialUser = getStored<UserIdentity | null>(STORAGE_KEYS.USER, INITIAL_USER_IDENTITY);
    const initialPersonal = getStored<PersonalActor>(STORAGE_KEYS.PERSONAL_ACTOR, INITIAL_PERSONAL_ACTOR);
    const initialOrg = getStored<Organization>(STORAGE_KEYS.ORGANIZATION, INITIAL_ORGANIZATION);

    const isOrgInit = Boolean(initialOrg?.name && initialOrg.name !== "Chưa có tổ chức");
    const initSellerProfile = {
      actor_id: isOrgInit ? initialOrg.id : (initialUser?.id || initialPersonal?.id || "personal"),
      actor_type: isOrgInit ? ("ORGANIZATION" as const) : ("PERSONAL" as const),
      display_name: isOrgInit ? initialOrg.name : (initialUser?.full_name || initialPersonal?.display_name || initialStore?.store_name),
      full_name: initialUser?.full_name || initialPersonal?.display_name,
      org_name: isOrgInit ? initialOrg.name : undefined,
      avatar_url: initialStore?.logo_url || (isOrgInit ? initialOrg.logo_url : (initialUser?.avatar_url || initialPersonal?.avatar_url)),
      phone: initialStore?.phone || initialUser?.primary_phone,
      email: initialStore?.email || initialUser?.primary_email,
    };

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let hasSellerOrdersBaseline = false;
    let lastSellerNotifScopeKey = "";
    const sellerOrderIdsBaseline = new Set<string>();

    const pushRealtimeNotification = (
      notif: Omit<AppNotification, "id" | "organization_id" | "is_read" | "created_at">,
      alertOpts?: { speakText?: string }
    ) => {
      const newNotif: AppNotification = {
        ...notif,
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        organization_id: organization.id,
        is_read: false,
        created_at: new Date().toISOString(),
      };
      setNotificationsState((prev) => {
        const updated = [newNotif, ...prev].slice(0, 50);
        setStored(STORAGE_KEYS.NOTIFICATIONS, updated);
        return updated;
      });
      triggerNotificationAlert(alertOpts);
    };

    // Full-State Sync & Multi-Device Hydration (Desktop <-> Mobile)
    const syncFullStateWithServer = async (isPoll: boolean = false) => {
      if (typeof window !== "undefined") {
        const path = window.location.pathname;
        if (
          path.startsWith("/s/") ||
          path.startsWith("/o/") ||
          /^\/[^/]+\/o\/[^/]+/.test(path)
        ) {
          await authPromise;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
      }
      if (sharedPollAuthStopped) {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        return;
      }
      const authData = await authPromise;
      const isLoggedIn = Boolean(authData?.success && authData?.user);
      if (!isLoggedIn) {
        if (onPublicPath || !(await probeGuestLocalSessionOnce())) {
          sharedPollAuthStopped = true;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
      }
      if (isPoll) {
        const latestRev = await fetchRevisionShared();
        if (typeof latestRev === "number" && latestRev <= getTrustedServerRevision()) {
          return;
        }
        sharedPullCached = null;
        sharedRfqCached = null;
      }
      const serverData = await pullFullStateShared();
      if (!serverData || !serverData.success) {
        if (!isLoggedIn) {
          sharedPollAuthStopped = true;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
      }
      let appliedSellerFullState = false;
      let sellerQuotations: Quotation[] = [];
      try {
        if (serverData && serverData.success && shouldApplyServerSnapshot(localStorage, serverData.revision)) {
          appliedSellerFullState = true;
          // Polling is read-only: server-scoped state replaces stale local caches, including empty arrays.
          const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
          const storesMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
          const resolvedServerActorId = serverData.actor_id;
          if (resolvedServerActorId && resolvedServerActorId !== "actor_empty") {
            if (personalActor.id === "actor_empty") {
              const latestPersonal = getStored<PersonalActor>(STORAGE_KEYS.PERSONAL_ACTOR, personalActor);
              const nextP = { ...latestPersonal, id: resolvedServerActorId };
              setPersonalActorState(nextP);
              setStored(STORAGE_KEYS.PERSONAL_ACTOR, nextP);
            }
            if (!activeCtx.actor_id || activeCtx.actor_id === "actor_empty") {
              const nextCtx: WorkContext = { ...activeCtx, actor_id: resolvedServerActorId };
              setCurrentContextState(nextCtx);
              setStored(STORAGE_KEYS.ACTIVE_CONTEXT, nextCtx);
            }
          }
          if (serverData.store) {
            const personalKey = serverData.actor_id || personalActor.id;
            storesMap[personalKey] = serverData.store;
            setStored(STORAGE_KEYS.STORES, storesMap);
            if (activeCtx.context_type !== "ORGANIZATION" || doesStoreBelongToContext(serverData.store, activeCtx)) {
              setStoreState((prev) => JSON.stringify(prev) === JSON.stringify(serverData.store) ? prev : serverData.store!);
              setStored(STORAGE_KEYS.STORE, serverData.store);
            } else {
              const scopedStore = resolveContextStore(activeCtx, store, storesMap);
              setStoreState((prev) => JSON.stringify(prev) === JSON.stringify(scopedStore) ? prev : scopedStore);
              setStored(STORAGE_KEYS.STORE, scopedStore);
            }
          } else {
            const ownerId = serverData.actor_id || personalActor.id;
            const emptyStore = createEmptyContextStore(ownerId, "PERSONAL");
            storesMap[ownerId] = emptyStore;
            setStored(STORAGE_KEYS.STORES, storesMap);
            if (activeCtx.context_type !== "ORGANIZATION") {
              setStoreState((prev) =>
                prev.id === emptyStore.id && !prev.slug && !prev.store_name ? prev : emptyStore
              );
              setStored(STORAGE_KEYS.STORE, emptyStore);
            }
          }
          const offers = Array.isArray(serverData.offers) ? serverData.offers : [];
          const products = Array.isArray(serverData.products) ? serverData.products : [];
          const orders = Array.isArray(serverData.orders) ? serverData.orders : [];
          const ledger = Array.isArray(serverData.ledger) ? serverData.ledger : [];
          const expenses = Array.isArray(serverData.expenses) ? serverData.expenses : [];
          const paymentAccounts = Array.isArray(serverData.paymentAccounts) ? serverData.paymentAccounts : [];
          const reviews = Array.isArray(serverData.reviews) ? serverData.reviews : [];
          const inventory = Array.isArray(serverData.inventory) ? serverData.inventory : [];
          const movements = Array.isArray(serverData.inventoryMovements) ? serverData.inventoryMovements : [];
          sellerQuotations = Array.isArray(serverData.quotations) ? serverData.quotations : [];
          setOffersState(offers); setStored(STORAGE_KEYS.OFFERS, offers);
          setProductsState(products); setStored(STORAGE_KEYS.PRODUCTS, products);

          // Only notify seller when a brand-new order arrives ("tinh!" + "Bạn có đơn hàng mới")
          const sellerNotifScopeKey = `${serverData.actor_id || ""}:${serverData.store?.id || ""}`;
          if (hasSellerOrdersBaseline && sellerNotifScopeKey === lastSellerNotifScopeKey) {
            for (const o of orders) {
              if (!sellerOrderIdsBaseline.has(o.id)) {
                const formattedTotal = `${new Intl.NumberFormat("vi-VN").format(o.total_amount || 0)}₫`;
                pushRealtimeNotification(
                  {
                    type: "NEW_ORDER",
                    title: "Bạn có đơn hàng mới",
                    message: `Đơn #${o.order_number} từ ${o.customer_name || "Khách hàng"} (${formattedTotal}).`,
                    link: "/sell/orders",
                  },
                  { speakText: "Bạn có đơn hàng mới" }
                );
                sellerOrderIdsBaseline.add(o.id);
              }
            }
          } else {
            sellerOrderIdsBaseline.clear();
            for (const o of orders) {
              sellerOrderIdsBaseline.add(o.id);
            }
            lastSellerNotifScopeKey = sellerNotifScopeKey;
            hasSellerOrdersBaseline = true;
          }

          setOrdersState(orders); setStored(STORAGE_KEYS.ORDERS, orders);
          setLedgerState(ledger); setStored(STORAGE_KEYS.LEDGER, ledger);
          setExpensesState(expenses); setStored(STORAGE_KEYS.EXPENSES, expenses);
          if (Array.isArray(serverData.templateLicenses)) {
            setTemplateLicensesState(serverData.templateLicenses);
            setStored(STORAGE_KEYS.TEMPLATE_LICENSES, serverData.templateLicenses);
          }
          setPaymentAccountsState(paymentAccounts); setStored(STORAGE_KEYS.PAYMENT_ACCOUNTS, paymentAccounts);
          setReviewsState(reviews); setStored(STORAGE_KEYS.REVIEWS, reviews);
          setQuotationsState(sellerQuotations); setStored(STORAGE_KEYS.QUOTATIONS, sellerQuotations);
          setInventoryState(inventory); setStored(STORAGE_KEYS.INVENTORY, inventory);
          setMovementsState(movements); setStored(STORAGE_KEYS.MOVEMENTS, movements);
        }
      } catch (err) {
        console.warn("syncFullStateWithServer warning:", err);
      }

      try {
        const canFetchRfq = Boolean(initialUser || serverData?.success || (await probeGuestLocalSessionOnce()));
        if (canFetchRfq) {
          const rfqData = await pullRfqShared();
          if (rfqData?.success && Array.isArray(rfqData.requests) && shouldApplyServerSnapshot(localStorage, rfqData.revision)) {
            setRequestsState(rfqData.requests);
            setStored(STORAGE_KEYS.REQUESTS, rfqData.requests);
            const buyerQuotations: Quotation[] = Array.isArray(rfqData.quotations) ? rfqData.quotations : [];
            const quotationMap = new Map<string, Quotation>();
            for (const q of [...sellerQuotations, ...buyerQuotations]) {
              if (q && q.id && !quotationMap.has(q.id)) quotationMap.set(q.id, q);
            }
            const mergedQuotations = Array.from(quotationMap.values());
            setQuotationsState(mergedQuotations);
            setStored(STORAGE_KEYS.QUOTATIONS, mergedQuotations);
          }
        }
      } catch { /* RFQ hydration is best-effort; mutations still require server confirmation. */ }
    };

    if (!(onPublicPath && !storedUser)) {
      // Initial Full-State Pull
      void syncFullStateWithServer(false);

      // Lightweight revision check every 8 seconds (only pulls full-state when revision changes)
      pollTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        void syncFullStateWithServer(true);
      }, 8000);
    }

    return () => {
      window.removeEventListener("commerce_storage_update", handleStorageUpdate);
      window.removeEventListener("storage", handleNativeStorage);
      if (pollTimer) clearInterval(pollTimer);
    };
  }, []);

  const switchContext = (actorId: string) => {
    const latestSub = getStored<Subscription | null>(STORAGE_KEYS.SUBSCRIPTION, subscription);
    const latestSubs = getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, subscriptions) || subscriptions;
    const storesMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
    const currentStoredStore = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    if (doesStoreBelongToContext(currentStoredStore, currentContext)) {
      storesMap[currentContext.actor_id] = currentStoredStore;
    }

    if (actorId === personalActor.id) {
      const personalSub =
        BillingService.resolveLatestActorSubscription(personalActor.id, latestSub, latestSubs) ||
        INITIAL_SUBSCRIPTION_PERSONAL;
      const ctx: WorkContext = {
        actor_id: personalActor.id,
        context_type: "PERSONAL",
        display_name: personalActor.display_name,
        plan_code: personalSub.plan_code,
        is_active: true,
      };
      const nextStore = resolveContextStore(ctx, currentStoredStore, storesMap);
      setCurrentContextState(ctx);
      setStoreState(nextStore);
      setSubscriptionState(personalSub);
      setStored(STORAGE_KEYS.STORES, storesMap);
      setStored(STORAGE_KEYS.STORE, nextStore);
      setStored(STORAGE_KEYS.SUBSCRIPTION, personalSub);
      setStored(STORAGE_KEYS.ACTIVE_CONTEXT, ctx);
      return;
    }

    const org = organizations.find((o) => o.id === actorId);
    if (!org) return;
    const member = organizationMembers.find(
      (m) => m.organization_id === org.id && m.user_id === (currentUser?.id || "usr_2k_admin")
    );
    const orgSub = BillingService.resolveLatestActorSubscription(org.id, latestSub, latestSubs) || {
      ...INITIAL_SUBSCRIPTION,
      actor_id: org.id,
      actor_name: org.name,
    };

    const ctx: WorkContext = {
      actor_id: org.id,
      context_type: "ORGANIZATION",
      organization_id: org.id,
      display_name: org.short_name || org.name,
      org_type: org.org_type || "COMPANY",
      role: member?.role || "OWNER",
      plan_code: orgSub.plan_code,
      is_active: true,
    };
    const nextStore = resolveContextStore(ctx, currentStoredStore, storesMap);
    setCurrentContextState(ctx);
    setOrgState(org);
    setStoreState(nextStore);
    setSubscriptionState(orgSub);
    setStored(STORAGE_KEYS.STORES, storesMap);
    setStored(STORAGE_KEYS.STORE, nextStore);
    setStored(STORAGE_KEYS.SUBSCRIPTION, orgSub);
    setStored(STORAGE_KEYS.ACTIVE_CONTEXT, ctx);
  };

  const createOrganization = (data: {
    name: string;
    short_name?: string;
    org_type?: import("@/types").OrganizationType;
    tax_code?: string;
    phone?: string;
    email?: string;
    address?: string;
    logo_url?: string;
  }): Organization => {
    const orgId = `org_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const newOrg: Organization = {
      id: orgId,
      name: data.name,
      short_name: data.short_name?.trim() || undefined,
      slug: (data.short_name || data.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
      org_type: data.org_type || "COMPANY",
      tax_code: data.tax_code,
      phone: data.phone,
      email: data.email,
      address: data.address,
      logo_url: data.logo_url?.trim() || undefined,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const newMember: OrganizationMember = {
      id: `mem_${Date.now()}`,
      organization_id: orgId,
      user_id: currentUser?.id || "usr_2k_admin",
      role: "OWNER",
      status: "ACTIVE",
      joined_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const newOrgSub: Subscription = {
      id: `sub_${orgId}`,
      actor_id: orgId,
      actor_type: "ORGANIZATION",
      actor_name: newOrg.name,
      plan_id: "plan-free",
      plan_code: "FREE",
      status: "ACTIVE",
      billing_period: "MONTHLY",
      current_period_start: new Date().toISOString(),
      current_period_end: new Date(Date.now() + 365 * 86400000).toISOString(),
      cancel_at_period_end: false,
      items: [
        {
          id: `item_${Date.now()}`,
          subscription_id: `sub_${orgId}`,
          item_type: "BASE_PLAN",
          quantity: 1,
          unit_price: 0,
          total_amount: 0,
          effective_from: new Date().toISOString(),
        },
      ],
      activated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const updatedOrgs = [...organizations, newOrg];
    const updatedMembers = [...organizationMembers, newMember];
    const updatedSubs = [...subscriptions, newOrgSub];

    setOrganizationsState(updatedOrgs);
    setStored(STORAGE_KEYS.ORGANIZATIONS, updatedOrgs);

    setOrgMembersState(updatedMembers);
    setStored(STORAGE_KEYS.ORGANIZATION_MEMBERS, updatedMembers);

    setSubscriptionsState(updatedSubs);
    setStored(STORAGE_KEYS.SUBSCRIPTIONS, updatedSubs);

    // Automatically switch context to new org
    const storesMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
    const currentStoredStore = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    if (doesStoreBelongToContext(currentStoredStore, currentContext)) {
      storesMap[currentContext.actor_id] = currentStoredStore;
    }
    const emptyOrgStore = createEmptyContextStore(orgId, "ORGANIZATION");
    storesMap[orgId] = emptyOrgStore;

    const ctx: WorkContext = {
      actor_id: orgId,
      context_type: "ORGANIZATION",
      organization_id: orgId,
      display_name: newOrg.short_name || newOrg.name,
      org_type: newOrg.org_type,
      role: "OWNER",
      plan_code: "FREE",
      is_active: true,
    };
    setCurrentContextState(ctx);
    setOrgState(newOrg);
    setStoreState(emptyOrgStore);
    setSubscriptionState(newOrgSub);
    setStored(STORAGE_KEYS.STORES, storesMap);
    setStored(STORAGE_KEYS.STORE, emptyOrgStore);
    setStored(STORAGE_KEYS.ACTIVE_CONTEXT, ctx);

    return newOrg;
  };

  const transferStoreToOrganization = (storeId: string, targetOrgId: string): boolean => {
    const targetOrg = organizations.find((o) => o.id === targetOrgId);
    if (!targetOrg) return false;

    const updatedStore = {
      ...store,
      organization_id: targetOrgId,
      owner_actor_id: targetOrgId,
      owner_actor_type: "ORGANIZATION" as const,
      updated_at: new Date().toISOString(),
    };
    setStoreState(updatedStore);
    setStored(STORAGE_KEYS.STORE, updatedStore);
    return true;
  };

  const getWorkContexts = (): WorkContext[] => {
    const personalSub =
      (subscription.actor_id === personalActor.id ? subscription : undefined) ||
      subscriptions.find((s) => s.actor_id === personalActor.id) || {
        ...INITIAL_SUBSCRIPTION_PERSONAL,
        actor_id: personalActor.id,
        plan_code: "FREE" as BillingPlanCode,
      };
    const personalContext: WorkContext = {
      actor_id: personalActor.id,
      context_type: "PERSONAL",
      display_name: currentUser?.full_name || personalActor.display_name,
      plan_code: personalSub.plan_code,
      is_active: currentContext.actor_id === personalActor.id,
    };

    const orgContexts: WorkContext[] = organizations.map((org) => {
      const member = organizationMembers.find(
        (m) => m.organization_id === org.id && m.user_id === (currentUser?.id || "usr_2k_admin")
      );
      const orgSub = subscriptions.find((s) => s.actor_id === org.id) || {
        ...INITIAL_SUBSCRIPTION,
        actor_id: org.id,
        actor_name: org.name,
      };

      return {
        actor_id: org.id,
        context_type: "ORGANIZATION",
        organization_id: org.id,
        display_name: org.short_name ? `${org.short_name} - ${org.name}` : org.name,
        org_type: org.org_type || "COMPANY",
        role: member?.role || "MEMBER",
        plan_code: orgSub.plan_code,
        is_active: currentContext.actor_id === org.id,
      };
    });

    return [personalContext, ...orgContexts];
  };

  const updateOrganization = (newOrg: Partial<Organization>) => {
    const updated = { ...organization, ...newOrg, updated_at: new Date().toISOString() };
    setOrgState(updated);
    setStored(STORAGE_KEYS.ORGANIZATION, updated);

    const updatedOrgs = organizations.map((o) => (o.id === organization.id ? updated : o));
    setOrganizationsState(updatedOrgs);
    setStored(STORAGE_KEYS.ORGANIZATIONS, updatedOrgs);

    if (currentContext.actor_id === organization.id) {
      const updatedCtx: WorkContext = {
        ...currentContext,
        display_name: updated.short_name || updated.name,
        org_type: updated.org_type || currentContext.org_type,
      };
      setCurrentContextState(updatedCtx);
      setStored(STORAGE_KEYS.ACTIVE_CONTEXT, updatedCtx);
    }
  };

  const getActiveSellerProfile = () => {
    const isOrg = currentContext.context_type === "ORGANIZATION" || (organization.name && organization.name !== "Chưa có tổ chức");
    return {
      actor_id: currentContext.actor_id,
      actor_type: isOrg ? ("ORGANIZATION" as const) : ("PERSONAL" as const),
      display_name: isOrg ? organization.name : (currentUser?.full_name || personalActor.display_name || store.store_name),
      full_name: currentUser?.full_name || personalActor.display_name,
      org_name: organization.name && organization.name !== "Chưa có tổ chức" ? organization.name : undefined,
      avatar_url: store.logo_url || (isOrg ? organization.logo_url : (currentUser?.avatar_url || personalActor.avatar_url)),
      phone: store.phone || currentUser?.primary_phone,
      email: store.email || currentUser?.primary_email,
    };
  };

  const updateStore = async (newStore: Partial<Store>): Promise<Store> => {
    const storesMap = getStored<Record<string, Store>>(STORAGE_KEYS.STORES, {});
    const rawCurrent = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    const current = resolveContextStore(currentContext, rawCurrent, storesMap);
    const effectiveActorId =
      currentContext.actor_id && currentContext.actor_id !== "actor_empty"
        ? currentContext.actor_id
        : currentUser?.id || "";
    const candidateId = newStore.id || current.id || (effectiveActorId ? `store_${effectiveActorId}` : "");
    const storeId = candidateId === "store_actor_empty" ? (effectiveActorId ? `store_${effectiveActorId}` : "") : candidateId;
    const updated: Store = {
      ...current,
      ...newStore,
      id: storeId,
      owner_actor_id:
        newStore.owner_actor_id && newStore.owner_actor_id !== "actor_empty"
          ? newStore.owner_actor_id
          : current.owner_actor_id && current.owner_actor_id !== "actor_empty"
            ? current.owner_actor_id
            : effectiveActorId || currentContext.actor_id,
      owner_actor_type: newStore.owner_actor_type || current.owner_actor_type || currentContext.context_type,
      organization_id: currentContext.context_type === "ORGANIZATION" ? currentContext.actor_id : newStore.organization_id || current.organization_id,
      updated_at: new Date().toISOString(),
    };

    const ff = newStore.advanced_fulfillment_settings || newStore.fulfillment_settings;
    if (ff && !newStore.shipping_settings) {
      updated.shipping_settings = {
        ...(current.shipping_settings || { shipping_enabled: true }),
        shipping_enabled: ff.enabled_methods?.includes("DELIVERY") ?? ff.enable_fixed_fee !== false,
        default_fixed_fee: ff.fixed_fee ?? current.shipping_settings?.default_fixed_fee,
        free_shipping_threshold: ff.free_shipping_threshold ?? current.shipping_settings?.free_shipping_threshold,
        enable_store_pickup: ff.enabled_methods?.includes("STORE_PICKUP") ?? current.shipping_settings?.enable_store_pickup,
        enable_quote_later: ff.enabled_methods?.includes("SHIPPING_QUOTE_LATER") ?? current.shipping_settings?.enable_quote_later,
      };
    }

    if (newStore.logo_url === undefined && current.logo_url) updated.logo_url = current.logo_url;
    if (newStore.logo_asset_id === undefined && current.logo_asset_id) updated.logo_asset_id = current.logo_asset_id;
    if (newStore.cover_image_url === undefined && current.cover_image_url) updated.cover_image_url = current.cover_image_url;
    if (newStore.cover_asset_id === undefined && current.cover_asset_id) updated.cover_asset_id = current.cover_asset_id;
    if (updated.logo_url?.startsWith("blob:")) updated.logo_url = current.logo_url || "";
    if (updated.cover_image_url?.startsWith("blob:")) updated.cover_image_url = current.cover_image_url || "";

    const savedStore = await SyncBridgeService.saveStoreToServer(updated, undefined, getActiveSellerProfile());
    storesMap[currentContext.actor_id] = savedStore;
    setStoreState(savedStore);
    setStored(STORAGE_KEYS.STORES, storesMap);
    setStored(STORAGE_KEYS.STORE, savedStore);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key: STORAGE_KEYS.STORE } }));
    }
    return savedStore;
  };

  // Helper to record verification proof
  const recordVerificationEvent = (params: {
    transactionId?: string;
    entityType: string;
    entityId: string;
    entityVersion?: number;
    eventType: string;
    payload: Record<string, unknown>;
  }) => {
    const canonicalStr = canonicalizeVerificationPayload(params.payload);
    const canonicalHash = quickSyncHash(canonicalStr);

    const record: VerificationRecord = {
      id: `vr-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      organization_id: organization.id,
      transaction_id: params.transactionId,
      entity_type: params.entityType,
      entity_id: params.entityId,
      entity_version: params.entityVersion || 1,
      event_id: `evt-${Date.now()}`,
      event_type: params.eventType,
      canonical_payload_hash: canonicalHash,
      hash_algorithm: "SHA-256",
      verification_status: "BATCHED",
      created_at: new Date().toISOString(),
    };

    const updated = [record, ...verificationRecords];
    setVerifRecordsState(updated);
    setStored(STORAGE_KEYS.VERIFICATION_RECORDS, updated);
    return record;
  };

  const addNotification = (notif: Omit<AppNotification, "id" | "organization_id" | "is_read" | "created_at">) => {
    const newNotif: AppNotification = {
      ...notif,
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      organization_id: organization.id,
      is_read: false,
      created_at: new Date().toISOString(),
    };
    setNotificationsState((prev) => {
      const updated = [newNotif, ...prev].slice(0, 50);
      setStored(STORAGE_KEYS.NOTIFICATIONS, updated);
      return updated;
    });
  };

  const markNotificationRead = (id: string) => {
    setNotificationsState((prev) => {
      const updated = prev.map((n) => (n.id === id ? { ...n, is_read: true } : n));
      setStored(STORAGE_KEYS.NOTIFICATIONS, updated);
      return updated;
    });
  };

  const upsertPartyFromOrder = (order: Order) => {
    const existing = parties.find((p) => p.phone === order.customer_phone);
    if (existing) {
      const updated = parties.map((p) =>
        p.id === existing.id
          ? {
              ...p,
              total_orders: p.total_orders + 1,
              total_spent: p.total_spent + order.total_amount,
              last_interacted_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }
          : p
      );
      setPartiesState(updated);
      setStored(STORAGE_KEYS.PARTIES, updated);
    } else {
      const newParty: BusinessParty = {
        id: `party-${Date.now()}`,
        organization_id: organization.id,
        type: "CUSTOMER",
        name: order.customer_name,
        phone: order.customer_phone,
        email: order.customer_email,
        total_orders: 1,
        total_spent: order.total_amount,
        total_quotations: 0,
        last_interacted_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const updated = [newParty, ...parties];
      setPartiesState(updated);
      setStored(STORAGE_KEYS.PARTIES, updated);
    }
  };

  function generateVietQRUrl(
    amount: number,
    orderRef: string,
    customBankSettings?: { bank_bin?: string; bank_account_no?: string; bank_account_name?: string }
  ): string {
    const bankBin = customBankSettings?.bank_bin || store.payment_settings?.bank_bin || "970422";
    const accountNo = customBankSettings?.bank_account_no || store.payment_settings?.bank_account_no || "";
    const accountName = encodeURIComponent(
      customBankSettings?.bank_account_name || store.payment_settings?.bank_account_name || ""
    );
    const cleanRef = orderRef.replace(/[^a-zA-Z0-9]/g, "");
    if (!accountNo) return "";
    return `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?amount=${amount}&addInfo=${cleanRef}&accountName=${accountName}`;
  }

  // OFFER ACTIONS
  const createOffer = async (newOffer: Omit<Offer, "id" | "created_at" | "updated_at">) => {
    const payload = { ...newOffer, store_slug: newOffer.store_slug || store.slug || "auto" };
    const operation = await submitSellerCommand<Offer>("offer-upsert", newOffer.store_id || store.id, "/api/sync/offers", { offer: payload });
    const offer = operation.value;
    const updated = [offer, ...offers.filter((row) => row.id !== offer.id)];
    setOffersState(updated);
    setStored(STORAGE_KEYS.OFFERS, updated);

    addNotification({
      type: "OFFER_CREATED",
      title: "Đã tạo Offer mới",
      message: `Offer "${offer.name}" đã được phát hành sẵn sàng chia sẻ.`,
      link: `/sell/offers`,
    });

    return offer;
  };

  const updateOffer = async (id: string, updates: Partial<Offer>) => {
    const existing = offers.find((offer) => offer.id === id);
    if (!existing) throw new Error("OFFER_NOT_FOUND");
    const operation = await submitSellerCommand<Offer>("offer-upsert", id, "/api/sync/offers", { offer: { ...existing, ...updates, id } });
    const saved = operation.value;
    const updated = offers.map((offer) => offer.id === id ? saved : offer);
    setOffersState(updated);
    setStored(STORAGE_KEYS.OFFERS, updated);
    return saved;
  };

  const deleteOffer = (id: string) => {
    const target = offers.find((o) => o.id === id || o.slug === id);
    const updated = offers.filter((o) => o.id !== id && o.slug !== id);
    setOffersState(updated);
    setStored(STORAGE_KEYS.OFFERS, updated);

    // Record deleted ID / slug so background sync never restores it
    const deletedList = getStored<string[]>(STORAGE_KEYS.DELETED_OFFERS, []) || [];
    const newDeleted = Array.from(new Set([...deletedList, id, target?.id || "", target?.slug || ""])).filter(Boolean);
    setStored(STORAGE_KEYS.DELETED_OFFERS, newDeleted);

    SyncBridgeService.deleteOfferFromServer(id);
    if (target?.slug && target.slug !== id) {
      SyncBridgeService.deleteOfferFromServer(target.slug);
    }
    SyncBridgeService.pushFullStateToServer({
      store,
      offers: updated,
      products,
      orders,
      paymentAccounts,
      sellerProfile: getActiveSellerProfile(),
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key: STORAGE_KEYS.OFFERS } }));
    }
  };

  // PRODUCT LIBRARY ACTIONS
  const addProduct = async (newProd: Omit<Product, "id" | "created_at" | "updated_at">) => {
    const variants = (newProd.variants || []).map((variant) => ({ name: variant.name, price: variant.price, compare_at_price: variant.compare_at_price, cost_price: variant.cost_price, sku: variant.sku, attributes: variant.attributes }));
    const operation = await submitSellerCommand<Product>("product-upsert", newProd.store_id || store.id, "/api/inventory/products", { ...newProd, store_id: newProd.store_id || store.id, variants });
    const product = operation.value;
    const updated = [product, ...products.filter((row) => row.id !== product.id)];
    setProductsState(updated);
    setStored(STORAGE_KEYS.PRODUCTS, updated);
    return product;
  };

  const updateProduct = async (id: string, updates: Partial<Product>) => {
    const existing = products.find((product) => product.id === id);
    if (!existing) throw new Error("PRODUCT_NOT_FOUND");
    const variants = updates.variants?.map((variant) => ({ product_variant_id: variant.id, name: variant.name, price: variant.price, compare_at_price: variant.compare_at_price, cost_price: variant.cost_price, sku: variant.sku, attributes: variant.attributes }));
    const operation = await submitSellerCommand<Product>("product-upsert", id, "/api/inventory/products", { ...existing, ...updates, product_id: id, store_id: existing.store_id || store.id, variants });
    const saved = operation.value;
    const currentProducts = getStored<Product[]>(STORAGE_KEYS.PRODUCTS, products) || products;
    const updated = currentProducts.map((product) => product.id === id ? saved : product);
    setProductsState(updated);
    setStored(STORAGE_KEYS.PRODUCTS, updated);
    return saved;
  };

  const deleteProduct = (id: string) => {
    const updated = products.filter((p) => p.id !== id);
    setProductsState(updated);
    setStored(STORAGE_KEYS.PRODUCTS, updated);
    void SyncBridgeService.deleteProductFromServer(id);
  };

  // PRODUCT AVAILABILITY & VISIBILITY ACTIONS
  const updateProductStatus = async (productId: string, newStatus: import("@/types").ProductStatus) => {
    const saved = await updateProduct(productId, { product_status: newStatus });
    const currentProducts = getStored<Product[]>(STORAGE_KEYS.PRODUCTS, products) || products;
    const updatedProducts = currentProducts.map((p) => (p.id === productId ? saved : p));
    setProductsState(updatedProducts);
    setStored(STORAGE_KEYS.PRODUCTS, updatedProducts);

    // Sync corresponding Offer if offer ID matches
    const updatedOffers = offers.map((o) =>
      o.id === productId || o.slug.includes(productId) ? { ...o, product_status: newStatus, updated_at: new Date().toISOString() } : o
    );
    setOffersState(updatedOffers);
    setStored(STORAGE_KEYS.OFFERS, updatedOffers);

    addNotification({
      type: "SYSTEM_SECURITY",
      title: "Cập nhật trạng thái sản phẩm",
      message: `Sản phẩm đã chuyển sang trạng thái "${newStatus}".`,
      link: "/inventory",
    });
  };

  const updateManualAvailability = (productId: string, newAvail: import("@/types").AvailabilityStatus) => {
    const updatedProducts = products.map((p) =>
      p.id === productId ? { ...p, availability_status: newAvail, is_available: newAvail !== "OUT_OF_STOCK", updated_at: new Date().toISOString() } : p
    );
    setProductsState(updatedProducts);
    setStored(STORAGE_KEYS.PRODUCTS, updatedProducts);

    const updatedOffers = offers.map((o) =>
      o.id === productId ? { ...o, availability_status: newAvail, is_available: newAvail !== "OUT_OF_STOCK", updated_at: new Date().toISOString() } : o
    );
    setOffersState(updatedOffers);
    setStored(STORAGE_KEYS.OFFERS, updatedOffers);
  };

  const restockProduct = async (productId: string, addQuantity: number, productVariantId?: string) => {
    if (addQuantity <= 0) return;
    const targetProduct = products.find((product) => product.id === productId);
    if (!targetProduct) throw new Error("PRODUCT_NOT_FOUND");
    const operation = await submitSellerCommand<any>("restock", `${productId}:${productVariantId || "DEFAULT"}`, "/api/inventory/restock", { product_id: productId, product_variant_id: productVariantId, quantity: addQuantity });
    const result = operation.value;
    const updatedProducts = (getStored<Product[]>(STORAGE_KEYS.PRODUCTS, products) || products).map((product) => {
      if (product.id !== productId) return product;
      const variants = product.variants?.map((variant) => variant.id === productVariantId ? { ...variant, on_hand_quantity: result.on_hand_quantity, reserved_quantity: result.reserved_quantity, available_quantity: result.available_quantity } : variant);
      const available = Number(result.product_available_quantity ?? result.available_quantity);
      const threshold = product.low_stock_threshold || 5;
      const availability: import("@/types").AvailabilityStatus = available > threshold ? "IN_STOCK" : available > 0 ? "LOW_STOCK" : "OUT_OF_STOCK";
      return { ...product, variants, on_hand_quantity: result.product_on_hand_quantity ?? result.on_hand_quantity, reserved_quantity: result.product_reserved_quantity ?? result.reserved_quantity, available_quantity: available, availability_status: availability, is_available: available > 0, updated_at: new Date().toISOString() };
    });
    setProductsState(updatedProducts);
    setStored(STORAGE_KEYS.PRODUCTS, updatedProducts);
    const updatedOffers = offers.map((offer) => offer.product_id === productId ? { ...offer, available_quantity: result.product_available_quantity ?? result.available_quantity, availability_status: ((result.product_available_quantity ?? result.available_quantity) > 0 ? "IN_STOCK" : "OUT_OF_STOCK") as import("@/types").AvailabilityStatus, updated_at: new Date().toISOString() } : offer);
    setOffersState(updatedOffers);
    setStored(STORAGE_KEYS.OFFERS, updatedOffers);
    addNotification({ type: "SYSTEM_SECURITY", title: "Nhập kho thành công", message: `Đã ghi nhận nhập thêm ${addQuantity} vào sản phẩm "${targetProduct.name}" trên máy chủ.`, link: "/inventory" });
  };

  const updateStoreVisibilitySettings = async (
    newSettings: Partial<import("@/types").StoreProductVisibilitySettings>
  ): Promise<Store> => {
    const current = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    return await updateStore({
      product_visibility_settings: {
        ...(current.product_visibility_settings || { show_out_of_stock_products: true }),
        ...newSettings,
      },
    });
  };

  const updateStorePublicSettings = async (
    publicSettings: import("@/types").StorePublicSettings,
    policySettings?: import("@/types").StorePolicySettings
  ): Promise<Store> => {
    return await updateStore({
      public_settings: publicSettings,
      ...(policySettings ? { policy_settings: policySettings } : {}),
    });
  };

  // PAYMENT ACCOUNT & STORE SETTINGS ACTIONS
  const applyDefaultAccountToStore = (baseStore: Store, defaultAcc: ActorPaymentAccount | undefined): Store => {
    const baseAdv = baseStore.advanced_payment_settings || PaymentSettingsService.getStorePaymentSettings(baseStore);
    if (defaultAcc) {
      return {
        ...baseStore,
        payment_settings: {
          ...baseStore.payment_settings,
          bank_bin: defaultAcc.bank_bin,
          bank_name: defaultAcc.bank_short_name || defaultAcc.bank_name,
          bank_account_no: defaultAcc.account_number,
          bank_account_name: defaultAcc.account_name,
          enable_bank_transfer: true,
          enable_cod: baseStore.payment_settings?.enable_cod ?? true,
        },
        advanced_payment_settings: {
          ...baseAdv,
          default_payment_account_id: defaultAcc.id,
        },
        updated_at: new Date().toISOString(),
      };
    }
    const nextPaymentSettings = { ...(baseStore.payment_settings || {}) };
    delete nextPaymentSettings.bank_bin;
    delete nextPaymentSettings.bank_name;
    delete nextPaymentSettings.bank_account_no;
    delete nextPaymentSettings.bank_account_name;
    return {
      ...baseStore,
      payment_settings: nextPaymentSettings as Store["payment_settings"],
      advanced_payment_settings: {
        ...baseAdv,
        default_payment_account_id: undefined,
      },
      updated_at: new Date().toISOString(),
    };
  };

  const persistPaymentAccountsChange = async (nextAccounts: ActorPaymentAccount[], nextStore: Store): Promise<Store> => {
    let targetStore = nextStore;
    let targetAccounts = nextAccounts;
    if (!targetStore.id || targetStore.id === "store_actor_empty" || !targetStore.slug) {
      const fresh = await SyncBridgeService.pullFullStateFromServer().catch(() => null);
      if (fresh?.success && !fresh.store) {
        throw new Error(
          "Bạn chưa tạo cửa hàng. Vui lòng nhập Tên cửa hàng & Đường dẫn ở Tab 1 (Thông Tin Cửa Hàng) và lưu trước khi thêm tài khoản nhận tiền."
        );
      }
      if (fresh?.success && fresh.store) {
        const resolvedActorId =
          fresh.store.owner_actor_id || fresh.store.organization_id || fresh.actor_id || "";
        targetAccounts = targetAccounts.map((acc) => ({
          ...acc,
          actor_id: acc.actor_id || resolvedActorId,
        }));
        const defAcc = targetAccounts.find((a) => a.is_default) || targetAccounts[0];
        targetStore = applyDefaultAccountToStore(fresh.store, defAcc);
      }
    }

    const savedStore = await SyncBridgeService.saveStoreToServer(
      targetStore,
      targetAccounts,
      getActiveSellerProfile(),
      { replacePaymentAccounts: true }
    );
    sharedPullCached = null;
    setPaymentAccountsState(targetAccounts);
    setStored(STORAGE_KEYS.PAYMENT_ACCOUNTS, targetAccounts);
    setStoreState(savedStore);
    setStored(STORAGE_KEYS.STORE, savedStore);
    return savedStore;
  };

  const addPaymentAccount = async (
    newAcc: Omit<ActorPaymentAccount, "id" | "created_at" | "updated_at">
  ): Promise<ActorPaymentAccount> => {
    let latestAccounts = getStored<ActorPaymentAccount[]>(STORAGE_KEYS.PAYMENT_ACCOUNTS, paymentAccounts) || paymentAccounts;
    let latestStore = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    if (!latestStore.id || latestStore.id === "store_actor_empty" || !latestStore.slug) {
      const fresh = await SyncBridgeService.pullFullStateFromServer().catch(() => null);
      if (fresh?.success && !fresh.store) {
        throw new Error(
          "Bạn chưa tạo cửa hàng. Vui lòng nhập Tên cửa hàng & Đường dẫn ở Tab 1 (Thông Tin Cửa Hàng) và lưu trước khi thêm tài khoản nhận tiền."
        );
      }
      if (fresh?.success && fresh.store) {
        latestStore = fresh.store;
        if (Array.isArray(fresh.paymentAccounts) && latestAccounts.length === 0) {
          latestAccounts = fresh.paymentAccounts;
        }
      }
    }
    const resolvedActorId =
      newAcc.actor_id ||
      latestStore.owner_actor_id ||
      latestStore.organization_id ||
      (currentContext.actor_id && currentContext.actor_id !== "actor_empty" ? currentContext.actor_id : "");
    const accId = `acc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const isDefault = latestAccounts.length === 0 || Boolean(newAcc.is_default);
    const current = isDefault ? latestAccounts.map((a) => ({ ...a, is_default: false })) : [...latestAccounts];
    const now = new Date().toISOString();
    const account: ActorPaymentAccount = {
      ...newAcc,
      actor_id: resolvedActorId,
      id: accId,
      is_default: isDefault,
      verification_status: "UNVERIFIED",
      created_at: now,
      updated_at: now,
    };
    const updated = [account, ...current];
    const nextStore = isDefault
      ? applyDefaultAccountToStore(latestStore, account)
      : { ...latestStore, updated_at: now };
    await persistPaymentAccountsChange(updated, nextStore);
    return account;
  };

  const resolveLatestAccountsAndStore = () => {
    const storedAccounts = getStored<ActorPaymentAccount[]>(STORAGE_KEYS.PAYMENT_ACCOUNTS, paymentAccounts);
    const latestAccounts =
      Array.isArray(storedAccounts) && storedAccounts.length > 0 ? storedAccounts : paymentAccounts;
    const storedStore = getStored<Store>(STORAGE_KEYS.STORE, store);
    const latestStore =
      storedStore && storedStore.id && storedStore.id !== "store_actor_empty"
        ? storedStore
        : store;
    return { latestAccounts, latestStore };
  };

  const updatePaymentAccount = async (id: string, updates: Partial<ActorPaymentAccount>): Promise<void> => {
    const { latestAccounts: rawAccounts, latestStore } = resolveLatestAccountsAndStore();
    const latestAccounts = rawAccounts.some((a) => a.id === id) ? rawAccounts : paymentAccounts;
    const now = new Date().toISOString();
    const settingDefault = updates.is_default === true;
    const updated = latestAccounts.map((a) => {
      if (a.id === id) {
        return { ...a, ...updates, is_default: settingDefault ? true : (updates.is_default ?? a.is_default), updated_at: now };
      }
      return settingDefault ? { ...a, is_default: false, updated_at: now } : a;
    });
    const updatedAccount = updated.find((a) => a.id === id);
    const nextStore =
      updatedAccount && (updatedAccount.is_default || updated.length === 1)
        ? applyDefaultAccountToStore(latestStore, updatedAccount)
        : { ...latestStore, updated_at: now };
    await persistPaymentAccountsChange(updated, nextStore);
  };

  const deletePaymentAccount = async (id: string): Promise<void> => {
    const { latestAccounts: rawAccounts, latestStore } = resolveLatestAccountsAndStore();
    const latestAccounts = rawAccounts.some((a) => a.id === id) ? rawAccounts : paymentAccounts;
    const updated = latestAccounts.filter((a) => a.id !== id).map((a) => ({ ...a }));
    if (updated.length > 0 && !updated.some((a) => a.is_default)) {
      updated[0].is_default = true;
    }
    const newDefault = updated.find((a) => a.is_default);
    const nextStore = applyDefaultAccountToStore(latestStore, newDefault);
    await persistPaymentAccountsChange(updated, nextStore);
  };

  const setDefaultPaymentAccount = async (id: string): Promise<void> => {
    const { latestAccounts: rawAccounts, latestStore } = resolveLatestAccountsAndStore();
    const latestAccounts = rawAccounts.some((a) => a.id === id) ? rawAccounts : paymentAccounts;
    const now = new Date().toISOString();
    const updated = latestAccounts.map((a) => ({
      ...a,
      is_default: a.id === id,
      updated_at: now,
    }));
    const selected = updated.find((a) => a.id === id);
    const nextStore = applyDefaultAccountToStore(latestStore, selected);
    await persistPaymentAccountsChange(updated, nextStore);
  };

  const updateStorePaymentSettings = async (settings: StorePaymentSettings): Promise<Store> => {
    return await updateStore({ advanced_payment_settings: settings });
  };

  const updateStoreFulfillmentSettings = async (settings: StoreFulfillmentSettings): Promise<Store> => {
    return await updateStore({
      advanced_fulfillment_settings: settings,
      fulfillment_settings: settings,
    });
  };

  // REQUEST & RFQ ACTIONS
  const createRequest = async (newReq: Omit<RequestRFQ, "id" | "request_number" | "created_at" | "updated_at">) => {
    const operation = await submitGuestCommand<RequestRFQ>("rfq-request-create", "buyer", "/api/rfq/requests", { request: newReq });
    const req = operation.value;
    const reqId = req.id;
    const updated = [req, ...requests];
    setRequestsState(updated);
    setStored(STORAGE_KEYS.REQUESTS, updated);

    // Record document hash if attachment present
    if (newReq.attachments && newReq.attachments.length > 0) {
      const docHash: DocumentHash = {
        id: `dochash-${Date.now()}`,
        organization_id: organization.id,
        entity_type: "REQUEST",
        entity_id: reqId,
        file_name: newReq.attachments[0].file_name,
        file_version: 1,
        file_hash: quickSyncHash(newReq.attachments[0].file_name),
        file_size: newReq.attachments[0].file_size || 1500000,
        storage_path: newReq.attachments[0].file_url,
        uploaded_at: new Date().toISOString(),
      };
      const updatedDocs = [docHash, ...documentHashes];
      setDocHashesState(updatedDocs);
      setStored(STORAGE_KEYS.DOCUMENT_HASHES, updatedDocs);
    }

    // Cryptographic verification record
    recordVerificationEvent({
      entityType: "request",
      entityId: reqId,
      eventType: "REQUEST_PUBLISHED",
      payload: {
        request_number: req.request_number,
        title: req.title,
        budget: req.target_budget,
        deadline: req.quotation_deadline,
        items_count: req.items?.length || 1,
      },
    });

    addNotification({
      type: "REQUEST_CREATED",
      title: "Đã đăng Yêu cầu Mua hàng (RFQ)",
      message: `Yêu cầu "${req.title}" đã mở và được tạo chứng thực mã hóa.`,
      link: `/buy/requests`,
    });

    return req;
  };

  const deleteRequest = (requestId: string) => {
    const updated = requests.filter((r) => r.id !== requestId);
    setRequestsState(updated);
    setStored(STORAGE_KEYS.REQUESTS, updated);

    addNotification({
      type: "SYSTEM_SECURITY",
      title: "Đã xóa Yêu cầu Mua hàng",
      message: "Yêu cầu mua hàng đã được xóa khỏi hệ thống.",
      link: "/buy/requests",
    });
  };

  // QUOTATION ACTIONS
  const submitQuotation = async (newQuote: Omit<Quotation, "id" | "quotation_number" | "created_at" | "updated_at" | "submitted_at" | "version">) => {
    const operation = await submitSellerCommand<Quotation>("rfq-quotation-submit", newQuote.store_id || store.id, "/api/rfq/quotations", { quotation: newQuote });
    const quote = operation.value;
    const updatedQuotes = [quote, ...quotations.filter((row) => row.id !== quote.id)];
    setQuotationsState(updatedQuotes);
    setStored(STORAGE_KEYS.QUOTATIONS, updatedQuotes);
    const updatedRequests = requests.map((request) => request.id === quote.request_id ? { ...request, status: "QUOTING" as const, quotations_count: (request.quotations_count || 0) + 1, updated_at: new Date().toISOString() } : request);
    setRequestsState(updatedRequests);
    setStored(STORAGE_KEYS.REQUESTS, updatedRequests);
    addNotification({ type: "NEW_QUOTATION", title: `Nhận Báo giá mới cho ${quote.request_title || "Yêu cầu"}`, message: `${quote.guest_company_name || quote.guest_seller_name || "Nhà cung cấp"} vừa gửi báo giá ${new Intl.NumberFormat("vi-VN").format(quote.total)}đ.`, link: "/buy/requests" });
    return quote;
  };
  const markQuotationViewed = (quoteId: string) => {
    const updated = quotations.map((q) =>
      q.id === quoteId && q.status === "SUBMITTED"
        ? { ...q, status: "VIEWED" as const, viewed_at: new Date().toISOString() }
        : q
    );
    setQuotationsState(updated);
    setStored(STORAGE_KEYS.QUOTATIONS, updated);
  };

  const acceptQuotation = async (quoteId: string) => {
    const targetQuote = quotations.find((quote) => quote.id === quoteId);
    if (!targetQuote) throw new Error("QUOTATION_NOT_FOUND");
    let order: Order;
    let recovered = false;
    try {
      const operation = await submitGuestCommand<Order>("rfq-accept", quoteId, "/api/rfq/quotations/accept", { quotation_id: quoteId });
      order = operation.value;
      recovered = operation.replayed;
    } catch (error) {
      if (!(error instanceof PreviousOperationRecoveredError)) throw error;
      const savedOrder = (error.result as { order?: Order } | undefined)?.order;
      if (!savedOrder?.order_number) throw error;
      order = savedOrder;
      recovered = true;
    }
    if (recovered) {
      const response = await fetch(`/api/orders/lookup?order_number=${encodeURIComponent(order.order_number)}`, { credentials: "same-origin", cache: "no-store" });
      const current = await response.json().catch(() => null);
      if (!response.ok || current?.order?.id !== order.id) throw new Error(current?.code || "RECOVERED_RFQ_ORDER_LOOKUP_FAILED");
      order = current.order as Order;
    }
    const now = new Date().toISOString();
    const updatedQuotes = quotations.map((quote) => quote.id === quoteId ? { ...quote, status: "ACCEPTED" as const, updated_at: now } : quote.request_id === targetQuote.request_id ? { ...quote, status: "REJECTED" as const, updated_at: now } : quote);
    setQuotationsState(updatedQuotes);
    setStored(STORAGE_KEYS.QUOTATIONS, updatedQuotes);
    const updatedRequests = requests.map((request) => request.id === targetQuote.request_id ? { ...request, status: "SELECTED" as const, updated_at: now } : request);
    setRequestsState(updatedRequests);
    setStored(STORAGE_KEYS.REQUESTS, updatedRequests);
    const updatedOrders = [order, ...orders.filter((existing) => existing.id !== order.id)];
    setOrdersState(updatedOrders);
    setStored(STORAGE_KEYS.ORDERS, updatedOrders);
    addNotification({ type: "QUOTATION_ACCEPTED", title: `Báo giá ${targetQuote.quotation_number} đã được chấp nhận`, message: recovered ? `Đã khôi phục yêu cầu trước và đọc lại đơn ${order.order_number}; không gửi thao tác mới.` : `Đơn ${order.order_number} được tạo ở trạng thái Mới; người bán cần xác nhận xử lý riêng.`, link: "/sell/orders" });
    return { order, recovered };
  };
  const claimGuestQuotations = (claimToken: string) => {
    const updated = quotations.map((q) =>
      q.guest_claim_token === claimToken
        ? {
            ...q,
            seller_organization_id: organization.id,
            guest_claim_token: undefined,
            updated_at: new Date().toISOString(),
          }
        : q
    );
    setQuotationsState(updated);
    setStored(STORAGE_KEYS.QUOTATIONS, updated);
  };

  // ORDER & CHECKOUT
  const createOrder = () => { throw new Error("SERVER_ORDER_CREATION_REQUIRED"); };

  const updateShippingSettings = async (newSettings: Partial<NonNullable<Store["shipping_settings"]>>): Promise<Store> => {
    const current = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    return await updateStore({
      shipping_settings: {
        ...(current.shipping_settings || { shipping_enabled: true }),
        ...newSettings,
      },
    });
  };

  const addShippingMethod = (methodData: Omit<ShippingMethod, "id" | "created_at" | "updated_at">) => {
    const newMethod: ShippingMethod = {
      ...methodData,
      id: `sm-${Date.now()}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const updated = [...shippingMethods, newMethod];
    setShippingMethodsState(updated);
    setStored(STORAGE_KEYS.SHIPPING_METHODS, updated);
    return newMethod;
  };

  const updateShippingMethod = (id: string, updates: Partial<ShippingMethod>) => {
    const updated = shippingMethods.map((m) =>
      m.id === id ? { ...m, ...updates, updated_at: new Date().toISOString() } : m
    );
    setShippingMethodsState(updated);
    setStored(STORAGE_KEYS.SHIPPING_METHODS, updated);
  };

  const deleteShippingMethod = (id: string) => {
    const updated = shippingMethods.filter((m) => m.id !== id);
    setShippingMethodsState(updated);
    setStored(STORAGE_KEYS.SHIPPING_METHODS, updated);
  };

  const addShippingZone = (zoneData: Omit<ShippingZone, "id" | "created_at" | "updated_at">) => {
    const newZone: ShippingZone = {
      ...zoneData,
      id: `zone-${Date.now()}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const updated = [...shippingZones, newZone];
    setShippingZonesState(updated);
    setStored(STORAGE_KEYS.SHIPPING_ZONES, updated);
    return newZone;
  };

  const updateShippingZone = (id: string, updates: Partial<ShippingZone>) => {
    const updated = shippingZones.map((z) =>
      z.id === id ? { ...z, ...updates, updated_at: new Date().toISOString() } : z
    );
    setShippingZonesState(updated);
    setStored(STORAGE_KEYS.SHIPPING_ZONES, updated);
  };

  const deleteShippingZone = (id: string) => {
    const updated = shippingZones.filter((z) => z.id !== id);
    setShippingZonesState(updated);
    setStored(STORAGE_KEYS.SHIPPING_ZONES, updated);
  };

  const updateOrderShippingQuote = async (orderId: string, quoteFee: number, quoteNotes?: string): Promise<Order> => {
    const currentOrders = getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders;
    const current = currentOrders.find((order) => order.id === orderId);
    if (!current) throw new Error("ORDER_NOT_FOUND");
    const operation = await submitSellerCommand<Order>(
      "order-shipping-quote",
      orderId,
      `/api/orders/${encodeURIComponent(orderId)}/shipping-quote`,
      { shipping_fee: quoteFee, quote_notes: quoteNotes, expected_version: current.version || 1 }
    );
    const updatedOrders = (getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders).map((order) =>
      order.id === orderId ? operation.value : order
    );
    setOrdersState(updatedOrders);
    setStored(STORAGE_KEYS.ORDERS, updatedOrders);
    return operation.value;
  };

  const confirmPayment = async (
    orderId: string,
    providerTxId?: string,
    isSimulation: boolean = true,
    actorRole: "guest" | "seller" = "seller",
    orderOverride?: Order
  ): Promise<{ success: boolean; error?: string; order?: Order }> => {
    const targetOrder = orderOverride || orders.find((o) => o.id === orderId);
    if (!targetOrder) return { success: false, error: "Không tìm thấy đơn hàng" };
    const txRef = `test-pay:${orderId}`;
    try {
      const paymentPayload = {
        order_id: targetOrder.id, amount: targetOrder.total_amount,
        payment_method: targetOrder.payment?.payment_method || "VIETQR",
        provider_reference: txRef, is_simulation: true,
      };
      const result = actorRole === "guest"
        ? await submitGuestCommand<Order>("test-pay", orderId, "/api/orders/confirm-payment", paymentPayload)
        : await submitSellerCommand<Order>("test-pay", orderId, "/api/orders/confirm-payment", paymentPayload);
      const savedOrder = result.raw.order as Order;
      const currentOrders = getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders;
      const existsInOrders = currentOrders.some((order) => order.id === orderId);
      const updatedOrders = existsInOrders
        ? currentOrders.map((order) => (order.id === orderId ? { ...order, ...savedOrder } : order))
        : [savedOrder, ...currentOrders];
      setOrdersState(updatedOrders);
      setStored(STORAGE_KEYS.ORDERS, updatedOrders);
      if (result.raw.ledger_entry) {
        const currentLedger = getStored<LedgerEntry[]>(STORAGE_KEYS.LEDGER, ledger) || ledger;
        const nextLedger = [result.raw.ledger_entry as LedgerEntry, ...currentLedger.filter((entry) => entry.id !== result.raw.ledger_entry.id)];
        setLedgerState(nextLedger);
        setStored(STORAGE_KEYS.LEDGER, nextLedger);
      }
      return { success: true, order: savedOrder };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "SERVER_COMMAND_RESULT_UNKNOWN" };
    }
  };

  const updateOrderStatus = async (orderId: string, status: Order["order_status"]): Promise<Order> => {
    const current = (getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders).find((order) => order.id === orderId);
    if (!current) throw new Error("ORDER_NOT_FOUND");
    const operation = await submitSellerCommand<Order>("order-transition", orderId, `/api/orders/${encodeURIComponent(orderId)}/transition`, { target_status: status, expected_version: current.version || 1 });
    const updatedOrders = (getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders).map((order) => order.id === orderId ? operation.value : order);
    setOrdersState(updatedOrders);
    setStored(STORAGE_KEYS.ORDERS, updatedOrders);
    sharedPullCached = null;
    if (status === "CANCELLED" || status === "COMPLETED") {
      try {
        const fresh = await SyncBridgeService.pullFullStateFromServer();
        if (fresh?.success && shouldApplyServerSnapshot(localStorage, fresh.revision)) {
          const nextOffers = Array.isArray(fresh.offers) ? fresh.offers : [];
          const nextProducts = Array.isArray(fresh.products) ? fresh.products : [];
          const nextInventory = Array.isArray(fresh.inventory) ? fresh.inventory : [];
          const nextMovements = Array.isArray(fresh.inventoryMovements) ? fresh.inventoryMovements : [];
          setOffersState(nextOffers); setStored(STORAGE_KEYS.OFFERS, nextOffers);
          setProductsState(nextProducts); setStored(STORAGE_KEYS.PRODUCTS, nextProducts);
          setInventoryState(nextInventory); setStored(STORAGE_KEYS.INVENTORY, nextInventory);
          setMovementsState(nextMovements); setStored(STORAGE_KEYS.MOVEMENTS, nextMovements);
        }
      } catch {
        // Polling loop will converge stock state if immediate pull fails.
      }
    }
    return operation.value;
  };

  const acceptServerOrder = (order: Order) => {
    const current = getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || orders;
    const next = [order, ...current.filter((candidate) => candidate.id !== order.id && candidate.order_number !== order.order_number)];
    setOrdersState(next);
    setStored(STORAGE_KEYS.ORDERS, next);
    window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key: STORAGE_KEYS.ORDERS } }));
  };

  // BLOCKCHAIN MERKLE ANCHOR WORKER SIMULATION
  const anchorPendingBatch = async () => {
    const unanchored = verificationRecords.filter((vr) => vr.verification_status !== "ANCHORED");
    if (unanchored.length === 0) return null;

    const hashes = unanchored.map((r) => r.canonical_payload_hash);
    const tree = new MerkleTree(hashes);
    const merkleRoot = tree.getRoot();

    const batchId = `batch-${Date.now()}`;
    const anchorRes = await defaultBlockchainProvider.anchorMerkleRoot(batchId, merkleRoot);

    const newAnchor: BlockchainAnchor = {
      id: `anchor-${Date.now()}`,
      provider: defaultBlockchainProvider.providerName,
      network: defaultBlockchainProvider.networkName,
      chain_id: defaultBlockchainProvider.chainId,
      batch_id: batchId,
      merkle_root: merkleRoot,
      transaction_hash: anchorRes.transactionHash,
      block_number: anchorRes.blockNumber,
      contract_address: anchorRes.contractAddress,
      status: "CONFIRMED",
      retry_count: 0,
      submitted_at: anchorRes.submittedAt,
      confirmed_at: anchorRes.confirmedAt,
      created_at: new Date().toISOString(),
    };
    const updatedAnchors = [newAnchor, ...blockchainAnchors];
    setChainAnchorsState(updatedAnchors);
    setStored(STORAGE_KEYS.BLOCKCHAIN_ANCHORS, updatedAnchors);

    const newBatch: MerkleBatch = {
      id: batchId,
      batch_number: merkleBatches.length + 102,
      record_count: unanchored.length,
      merkle_root: merkleRoot,
      status: "ANCHORED",
      created_at: new Date().toISOString(),
      anchored_at: new Date().toISOString(),
      blockchain_anchor_id: newAnchor.id,
    };
    const updatedBatches = [newBatch, ...merkleBatches];
    setMerkleBatchesState(updatedBatches);
    setStored(STORAGE_KEYS.MERKLE_BATCHES, updatedBatches);

    // Update records to ANCHORED
    const updatedRecords = verificationRecords.map((r) => {
      const idx = unanchored.findIndex((u) => u.id === r.id);
      if (idx > -1) {
        return {
          ...r,
          verification_status: "ANCHORED" as const,
          merkle_batch_id: batchId,
          merkle_leaf_index: idx,
          blockchain_anchor_id: newAnchor.id,
        };
      }
      return r;
    });
    setVerifRecordsState(updatedRecords);
    setStored(STORAGE_KEYS.VERIFICATION_RECORDS, updatedRecords);

    return newAnchor;
  };

  const createExpense = async (newExp: Omit<Expense, "id" | "created_at">): Promise<Expense> => {
    const scopeKey = "seller";
    let operation;
    try {
      operation = await submitSellerCommand<Expense>("expense-create", scopeKey, "/api/finance/expenses", {
        category: newExp.category,
        amount: Math.trunc(Number(newExp.amount)),
        paid_at: newExp.paid_at,
        description: newExp.description,
        receipt_url: newExp.receipt_url,
      });
    } catch (error) {
      if (error instanceof PreviousOperationRecoveredError) {
        const recoveredRaw = error.result as { expense?: Expense; ledger_entry?: LedgerEntry } | undefined;
        if (recoveredRaw?.expense) {
          const currentExpenses = getStored<Expense[]>(STORAGE_KEYS.EXPENSES, expenses) || expenses;
          const nextExpenses = [recoveredRaw.expense, ...currentExpenses.filter((e) => e.id !== recoveredRaw.expense!.id)];
          setExpensesState(nextExpenses);
          setStored(STORAGE_KEYS.EXPENSES, nextExpenses);
        }
        if (recoveredRaw?.ledger_entry) {
          const currentLedger = getStored<LedgerEntry[]>(STORAGE_KEYS.LEDGER, ledger) || ledger;
          const nextLedger = [recoveredRaw.ledger_entry, ...currentLedger.filter((entry) => entry.id !== recoveredRaw.ledger_entry!.id)];
          setLedgerState(nextLedger);
          setStored(STORAGE_KEYS.LEDGER, nextLedger);
        }
      }
      throw error;
    }
    const savedExpense = operation.raw.expense || operation.value;
    const currentExpenses = getStored<Expense[]>(STORAGE_KEYS.EXPENSES, expenses) || expenses;
    const nextExpenses = [savedExpense, ...currentExpenses.filter((e) => e.id !== savedExpense.id)];
    setExpensesState(nextExpenses);
    setStored(STORAGE_KEYS.EXPENSES, nextExpenses);
    if (operation.raw.ledger_entry) {
      const currentLedger = getStored<LedgerEntry[]>(STORAGE_KEYS.LEDGER, ledger) || ledger;
      const nextLedger = [operation.raw.ledger_entry as LedgerEntry, ...currentLedger.filter((entry) => entry.id !== operation.raw.ledger_entry.id)];
      setLedgerState(nextLedger);
      setStored(STORAGE_KEYS.LEDGER, nextLedger);
    }
    return savedExpense;
  };

  // =========================================================================
  // AUTH & IDENTITY ACTIONS (PHONE OTP, PASSKEY, STEP-UP, SESSIONS)
  // =========================================================================
  const loginWithPhone = (rawPhone: string, fullName?: string) => {
    const normalized = PhoneNormalizationService.normalize(rawPhone);
    let user = currentUser;
    if (!user || user.primary_phone !== normalized) {
      user = {
        id: `usr_${Date.now().toString(36)}`,
        user_code: `usr_${Math.floor(100000 + Math.random() * 900000)}`,
        full_name: fullName || "Người Dùng Mới",
        primary_phone: normalized,
        status: "ACTIVE",
        is_phone_verified: true,
        is_email_verified: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    } else if (fullName && fullName.trim()) {
      user = { ...user, full_name: fullName.trim(), updated_at: new Date().toISOString() };
    }

    const session: AuthSession = {
      id: `sess_${Date.now()}`,
      user_id: user.id,
      user,
      device_name: typeof navigator !== "undefined" ? navigator.userAgent.substring(0, 30) : "Thiết bị hiện tại",
      session_token: `tok_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      last_active_at: new Date().toISOString(),
      step_up_authenticated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    };

    setCurrentUserState(user);
    setCurrentSessionState(session);
    setStored(STORAGE_KEYS.USER, user);
    setStored(STORAGE_KEYS.SESSION, session);

    // Auto-create / Synchronize Personal Actor
    const personalActorId = `actor_${user.id}`;
    const newPersonalActor: PersonalActor = {
      id: personalActorId,
      user_id: user.id,
      display_name: `${user.full_name} (Cá nhân)`,
      phone: user.primary_phone,
      email: user.primary_email,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setPersonalActorState(newPersonalActor);
    setStored(STORAGE_KEYS.PERSONAL_ACTOR, newPersonalActor);

    // Ensure Personal Subscription (FREE) exists
    let existingSub = subscriptions.find((s) => s.actor_id === personalActorId);
    if (!existingSub) {
      existingSub = {
        id: `sub_personal_${user.id}`,
        actor_id: personalActorId,
        actor_type: "PERSONAL",
        actor_name: newPersonalActor.display_name,
        plan_id: "plan-free",
        plan_code: "FREE",
        status: "ACTIVE",
        billing_period: "MONTHLY",
        current_period_start: new Date().toISOString(),
        current_period_end: new Date(Date.now() + 365 * 86400000).toISOString(),
        cancel_at_period_end: false,
        items: [
          {
            id: `item_personal_base_${Date.now()}`,
            subscription_id: `sub_personal_${user.id}`,
            item_type: "BASE_PLAN",
            quantity: 1,
            unit_price: 0,
            total_amount: 0,
            effective_from: new Date().toISOString(),
          },
        ],
        activated_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const updatedSubs = [...subscriptions.filter((s) => s.actor_id !== personalActorId), existingSub];
      setSubscriptionsState(updatedSubs);
      setStored(STORAGE_KEYS.SUBSCRIPTIONS, updatedSubs);
    }

    const personalCtx: WorkContext = {
      actor_id: personalActorId,
      context_type: "PERSONAL",
      display_name: user.full_name,
      plan_code: existingSub.plan_code || "FREE",
      is_active: true,
    };
    setCurrentContextState(personalCtx);
    setSubscriptionState(existingSub);
    setStored(STORAGE_KEYS.ACTIVE_CONTEXT, personalCtx);

    return { user, session };
  };

  const loginWithPasskey = (credentialId: string) => {
    const matched = passkeys.find((p) => p.credential_id === credentialId);
    let user = currentUser;
    if (!user) {
      user = {
        id: matched?.user_id || `usr_${Date.now().toString(36)}`,
        user_code: `usr_${Math.floor(100000 + Math.random() * 900000)}`,
        full_name: "Người Dùng Passkey",
        primary_phone: "+84988000000",
        status: "ACTIVE",
        is_phone_verified: true,
        is_email_verified: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    }
    const updatedPasskeys = passkeys.map((p) =>
      p.credential_id === credentialId
        ? { ...p, counter: p.counter + 1, last_used_at: new Date().toISOString() }
        : p
    );
    setPasskeysState(updatedPasskeys);
    setStored(STORAGE_KEYS.PASSKEYS, updatedPasskeys);

    const session: AuthSession = {
      id: `sess_${Date.now()}`,
      user_id: user.id,
      user,
      device_name: matched?.device_name || "Thiết bị Passkey",
      session_token: `tok_passkey_${Date.now()}`,
      last_active_at: new Date().toISOString(),
      step_up_authenticated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    };
    setCurrentUserState(user);
    setCurrentSessionState(session);
    setStored(STORAGE_KEYS.USER, user);
    setStored(STORAGE_KEYS.SESSION, session);
    return { user, session };
  };

  const addPasskey = (passkey: PasskeyCredential) => {
    const updated = [passkey, ...passkeys.filter((p) => p.credential_id !== passkey.credential_id)];
    setPasskeysState(updated);
    setStored(STORAGE_KEYS.PASSKEYS, updated);
  };

  const removePasskey = (passkeyId: string) => {
    const updated = passkeys.filter((p) => p.id !== passkeyId);
    setPasskeysState(updated);
    setStored(STORAGE_KEYS.PASSKEYS, updated);
  };

  const renamePasskey = (passkeyId: string, newName: string) => {
    const updated = passkeys.map((p) =>
      p.id === passkeyId ? { ...p, device_name: newName.trim() } : p
    );
    setPasskeysState(updated);
    setStored(STORAGE_KEYS.PASSKEYS, updated);
  };

  const updatePrimaryPhone = (newPhone: string) => {
    if (!currentUser) return;
    const normalized = PhoneNormalizationService.normalize(newPhone);
    const updated: UserIdentity = {
      ...currentUser,
      primary_phone: normalized,
      is_phone_verified: true,
      updated_at: new Date().toISOString(),
    };
    setCurrentUserState(updated);
    setStored(STORAGE_KEYS.USER, updated);
  };

  const updateUserProfile = (profile: Partial<UserIdentity>) => {
    if (!currentUser) return;
    const updated: UserIdentity = {
      ...currentUser,
      ...profile,
      updated_at: new Date().toISOString(),
    };
    setCurrentUserState(updated);
    setStored(STORAGE_KEYS.USER, updated);

    // Update Personal Actor
    const updatedPersonalActor: PersonalActor = {
      ...personalActor,
      display_name: profile.full_name ? `${profile.full_name} (Cá nhân)` : personalActor.display_name,
      avatar_url: profile.avatar_url !== undefined ? profile.avatar_url : personalActor.avatar_url,
      user_id: updated.id,
      phone: updated.primary_phone,
      email: updated.primary_email,
      updated_at: new Date().toISOString(),
    };
    setPersonalActorState(updatedPersonalActor);
    setStored(STORAGE_KEYS.PERSONAL_ACTOR, updatedPersonalActor);

    // If active context is PERSONAL, update active context display_name
    if (currentContext.context_type === "PERSONAL" && profile.full_name) {
      const updatedCtx: WorkContext = {
        ...currentContext,
        display_name: profile.full_name,
      };
      setCurrentContextState(updatedCtx);
      setStored(STORAGE_KEYS.ACTIVE_CONTEXT, updatedCtx);
    }
  };

  const performStepUpAuth = (method: AuthMethodType = "PASSKEY") => {
    if (!currentSession) return false;
    const now = new Date().toISOString();
    const updatedSession = { ...currentSession, step_up_authenticated_at: now };
    setCurrentSessionState(updatedSession);
    setStored(STORAGE_KEYS.SESSION, updatedSession);
    return true;
  };

  const isStepUpValid = (maxAgeMinutes: number = 15): boolean => {
    if (!currentSession || !currentSession.step_up_authenticated_at) return false;
    const lastStepUp = new Date(currentSession.step_up_authenticated_at).getTime();
    const now = Date.now();
    return now - lastStepUp <= maxAgeMinutes * 60 * 1000;
  };

  const logout = () => {
    setCurrentUserState(null);
    setCurrentSessionState(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem(STORAGE_KEYS.USER);
      localStorage.removeItem(STORAGE_KEYS.SESSION);
    }
  };

  const logoutAllSessions = () => {
    logout();
  };

  // ==========================================
  // BILLING & SUBSCRIPTION ACTIONS
  // ==========================================

  const createBillingOrder = (params: {
    actorId?: string;
    actorType?: "PERSONAL" | "ORGANIZATION";
    actorName?: string;
    orderType: BillingOrderType;
    planCode?: BillingPlanCode;
    billingPeriod?: BillingPeriod;
    addonSelections?: { addonCode: string; quantity: number }[];
    promoCode?: string;
  }): BillingOrder => {
    const targetActorId = params.actorId || currentContext.actor_id || organization.id;
    const draftOrder = BillingService.createBillingOrder({
      actorId: targetActorId,
      actorType: params.actorType || (currentContext.context_type === "PERSONAL" ? "PERSONAL" : "ORGANIZATION"),
      actorName: params.actorName || currentContext.display_name || organization.name,
      orderType: params.orderType,
      planCode: params.planCode,
      billingPeriod: params.billingPeriod || "MONTHLY",
      addonSelections: params.addonSelections,
      promoCode: params.promoCode,
    });
    const pendingPlaceholder: BillingOrder = {
      ...draftOrder,
      status: "PENDING",
    };

    const updatedOrders = [pendingPlaceholder, ...billingOrders];
    setBillingOrdersState(updatedOrders);

    createBillingOrderOnServer({
      actorId: targetActorId,
      orderType: params.orderType,
      planCode: params.planCode,
      billingPeriod: params.billingPeriod || "MONTHLY",
      addonCode: params.addonSelections?.[0]?.addonCode,
      addonSelections: params.addonSelections,
      promoCode: params.promoCode,
    })
      .then((serverOrder) => {
        setBillingOrdersState((prev) => {
          const next = [serverOrder, ...prev.filter((o) => o.id !== pendingPlaceholder.id && o.id !== serverOrder.id)];
          if (typeof window !== "undefined" && currentUser?.id) {
            writeNamespacedDraft(window.localStorage, currentUser.id, targetActorId, "billing_orders", next);
          }
          return next;
        });
      })
      .catch(() => {
        // Server rejected or unavailable; remove unconfirmed placeholder
        setBillingOrdersState((prev) => prev.filter((o) => o.id !== pendingPlaceholder.id));
      });

    return pendingPlaceholder;
  };

  const confirmBillingOrder = (orderId: string): Promise<{ ok: boolean; error?: string }> => {
    const targetOrder = billingOrders.find((o) => o.id === orderId);
    const targetActorId = targetOrder?.actor_id || currentContext.actor_id || organization.id;

    // Server-authoritative confirmation: regular users receive 403 FORBIDDEN_BILLING_WRITE
    // and local subscription/orders/invoices remain completely unchanged.
    return confirmBillingOrderOnServer(targetActorId, orderId)
      .then(({ order: updatedOrder, invoice, subscription: serverSub }) => {
        setBillingOrdersState((prev) => {
          const next = prev.map((o) => (o.id === orderId ? updatedOrder : o));
          if (!next.some((o) => o.id === updatedOrder.id)) next.unshift(updatedOrder);
          return next;
        });
        setBillingInvoicesState((prev) =>
          prev.some((inv) => inv.id === invoice.id || inv.billing_order_id === orderId)
            ? prev
            : [invoice, ...prev]
        );
        if (serverSub) {
          persistActorSubscription(serverSub);
        }
        const newNotif: AppNotification = {
          id: `notif-bill-${Date.now()}`,
          organization_id: organization.id,
          title: "Gói Dịch Vụ Đã Kích Hoạt",
          message: `Thanh toán ${updatedOrder.order_number} thành công! Gói ${serverSub?.plan_code || ""} đã được kích hoạt.`,
          type: "ORDER",
          is_read: false,
          created_at: new Date().toISOString(),
        };
        setNotificationsState((prev) => [newNotif, ...prev]);
        return { ok: true };
      })
      .catch((err) => {
        // Do NOT mutate subscription/orders/invoices locally on 403/error
        return { ok: false, error: err instanceof Error ? err.message : "Chờ PLATFORM_ADMIN xác nhận thanh toán." };
      });
  };

  const persistActorSubscription = (updatedSub: Subscription, latestSubsInput?: Subscription[]) => {
    const latestSubs =
      latestSubsInput || getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, subscriptions) || subscriptions;
    const updatedSubs = BillingService.upsertSubscriptionInList(latestSubs, updatedSub);
    setSubscriptionsState(updatedSubs);
    setStored(STORAGE_KEYS.SUBSCRIPTIONS, updatedSubs);

    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    if (updatedSub.actor_id === activeCtx.actor_id) {
      setSubscriptionState(updatedSub);
      setStored(STORAGE_KEYS.SUBSCRIPTION, updatedSub);
      const updatedCtx = { ...activeCtx, plan_code: updatedSub.plan_code };
      setCurrentContextState(updatedCtx);
      setStored(STORAGE_KEYS.ACTIVE_CONTEXT, updatedCtx);
    }
  };

  const mutateActiveActorSubscription = (transform: (sub: Subscription) => Subscription) => {
    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    const latestSub = getStored<Subscription>(STORAGE_KEYS.SUBSCRIPTION, subscription) || subscription;
    const latestSubs = getStored<Subscription[]>(STORAGE_KEYS.SUBSCRIPTIONS, subscriptions) || subscriptions;
    const { updatedSubscription } = BillingService.mutateActorSubscription(
      activeCtx.actor_id,
      latestSub,
      latestSubs,
      transform
    );
    persistActorSubscription(updatedSubscription, latestSubs);
  };

  const cancelSubscription = async () => {
    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    await cancelBillingRenewalOnServer(activeCtx.actor_id);
    mutateActiveActorSubscription((sub) => BillingService.cancelSubscription(sub));
  };

  const schedulePlanDowngrade = async (targetPlanCode: BillingPlanCode, billingPeriod: BillingPeriod = "MONTHLY") => {
    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    await switchBillingPlanOnServer(activeCtx.actor_id, targetPlanCode, billingPeriod);
    mutateActiveActorSubscription((sub) => BillingService.scheduleDowngrade(sub, targetPlanCode));
  };

  const reactivateSubscription = async () => {
    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    await reactivateBillingRenewalOnServer(activeCtx.actor_id);
    mutateActiveActorSubscription((sub) => BillingService.reactivateSubscription(sub));
  };

  const cancelAddonRenewal = async (addonCode: string) => {
    const activeCtx = getStored<WorkContext>(STORAGE_KEYS.ACTIVE_CONTEXT, currentContext) || currentContext;
    await cancelAddonRenewalOnServer(activeCtx.actor_id, addonCode);
    mutateActiveActorSubscription((sub) => BillingService.setAddonAutoRenew(sub, addonCode, false));
  };

  // ==========================================
  // STORE TEMPLATES & LICENSES ACTIONS
  // ==========================================
  const purchaseTemplateLicense = async (params: {
    templateId: string;
    price?: number;
  }): Promise<TemplateLicense> => {
    const targetTemplate = STORE_TEMPLATES.find((t) => t.id === params.templateId || t.code === params.templateId) || STORE_TEMPLATES[0];
    const res = await fetch("/api/templates/purchase", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateId: targetTemplate.id }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success || !result?.license) {
      throw new Error(result?.code || result?.error || "TEMPLATE_PURCHASE_FAILED");
    }
    rememberServerRevision(localStorage, result.revision);
    const savedLicense = result.license as TemplateLicense;
    const current = getStored<TemplateLicense[]>(STORAGE_KEYS.TEMPLATE_LICENSES, templateLicenses) || templateLicenses;
    const updated = [savedLicense, ...current.filter((l) => l.id !== savedLicense.id && !(l.actor_id === savedLicense.actor_id && l.template_id === savedLicense.template_id))];
    setTemplateLicensesState(updated);
    setStored(STORAGE_KEYS.TEMPLATE_LICENSES, updated);

    addNotification({
      title: "Mở khóa Mẫu Giao Diện thành công",
      message: `Bạn đã sở hữu vĩnh viễn mẫu giao diện "${targetTemplate.name}". Hãy áp dụng ngay cho cửa hàng!`,
      type: "SUCCESS",
      link: "/store?tab=TEMPLATES",
    });

    return savedLicense;
  };

  const applyStoreTemplate = async (templateId: string): Promise<boolean> => {
    const targetTemplate = STORE_TEMPLATES.find((t) => t.id === templateId || t.code === templateId) || STORE_TEMPLATES[0];
    const current = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    const res = await fetch("/api/templates/apply", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storeId: current.id || current.slug || "store_default",
        templateId: targetTemplate.id,
      }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success || !result?.store) {
      if (result?.code === "UNAUTHORIZED_TEMPLATE_PURCHASE_REQUIRED") {
        addNotification({
          title: "Chưa mở khóa bản quyền",
          message: `Mẫu giao diện "${targetTemplate.name}" là mẫu Cao Cấp. Vui lòng thanh toán bản quyền để áp dụng.`,
          type: "WARNING",
        });
        return false;
      }
      throw new Error(result?.code || result?.error || "TEMPLATE_APPLY_FAILED");
    }
    rememberServerRevision(localStorage, result.revision);
    const savedStore = result.store as Store;
    setStoreState(savedStore);
    setStored(STORAGE_KEYS.STORE, savedStore);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("commerce_storage_update", { detail: { key: STORAGE_KEYS.STORE } }));
    }

    addNotification({
      title: "Áp dụng Mẫu Giao Diện thành công",
      message: `Cửa hàng đã được chuyển sang mẫu "${targetTemplate.name}". Dữ liệu sản phẩm và đơn hàng được giữ nguyên vẹn 100%.`,
      type: "SUCCESS",
      link: savedStore.slug ? `/${savedStore.slug}` : "/auto",
    });

    return true;
  };

  const updateStoreCustomization = async (customization: Partial<StoreCustomizationSettings>): Promise<Store> => {
    const current = getStored<Store>(STORAGE_KEYS.STORE, store) || store;
    return await updateStore({
      customization: {
        ...(current.customization || {}),
        ...customization,
      },
    });
  };

  // ==========================================
  // VERIFIED TRANSACTION REVIEWS & REPUTATION
  // ==========================================
  const submitReview = async (reviewData: {
    transaction_id: string;
    order_id?: string;
    order_number?: string;
    reviewer_actor_id: string;
    reviewer_actor_type?: "PERSONAL" | "ORGANIZATION";
    reviewer_name?: string;
    reviewer_avatar?: string;
    reviewee_actor_id: string;
    reviewee_actor_type?: "PERSONAL" | "ORGANIZATION";
    reviewee_name?: string;
    reviewer_role: ReviewRole;
    overall_rating: number;
    accuracy_rating?: number;
    timeliness_rating?: number;
    communication_rating?: number;
    quality_rating?: number;
    payment_rating?: number;
    clarity_rating?: number;
    cooperation_rating?: number;
    comment?: string;
    transaction_completed_at?: string;
  }) => {
    const review = TransactionReviewService.buildReviewPayload({
      transactionId: reviewData.transaction_id,
      orderId: reviewData.order_id,
      orderNumber: reviewData.order_number,
      reviewerActorId: reviewData.reviewer_actor_id,
      reviewerActorType: reviewData.reviewer_actor_type || "PERSONAL",
      reviewerName: reviewData.reviewer_name,
      reviewerAvatar: reviewData.reviewer_avatar,
      revieweeActorId: reviewData.reviewee_actor_id,
      revieweeActorType: reviewData.reviewee_actor_type || "PERSONAL",
      revieweeName: reviewData.reviewee_name,
      reviewerRole: reviewData.reviewer_role,
      overallRating: reviewData.overall_rating,
      accuracyRating: reviewData.accuracy_rating,
      timelinessRating: reviewData.timeliness_rating,
      communicationRating: reviewData.communication_rating,
      qualityRating: reviewData.quality_rating,
      paymentRating: reviewData.payment_rating,
      clarityRating: reviewData.clarity_rating,
      cooperationRating: reviewData.cooperation_rating,
      comment: reviewData.comment,
      performedByUserId: currentUser?.id || "usr_default",
      transactionCompletedAt: reviewData.transaction_completed_at,
    });

    const currentReviews = getStored<TransactionReview[]>(STORAGE_KEYS.REVIEWS, reviews) || [];
    const updated = [review, ...currentReviews.filter((r) => r.id !== review.id)];

    // Sync to server database before committing to local state/storage
    const serverRes = await SyncBridgeService.submitReviewToServer(review);
    if (!serverRes.success) {
      throw new Error("Không thể lưu đánh giá lên máy chủ.");
    }

    const baseReviews = serverRes.review
      ? [serverRes.review, ...currentReviews.filter((r) => r.id !== serverRes.review!.id)]
      : updated;

    // Run Double-Blind reveal check
    const { updatedReviews } = ReviewRevealService.processDoubleBlindReveal(baseReviews);

    setReviewsState(updatedReviews);
    setStored(STORAGE_KEYS.REVIEWS, updatedReviews);

    addNotification({
      type: "ORDER_STATUS_CHANGED" as any,
      title: "Đã gửi đánh giá giao dịch",
      message: `Đánh giá cho đối tác ${reviewData.reviewee_name || ""} đã được ghi nhận.`,
      link: `/transactions`,
    });

    return serverRes.review || review;
  };

  const updateReview = async (reviewId: string, updates: { overall_rating?: number; comment?: string }) => {
    const currentReviews = getStored<TransactionReview[]>(STORAGE_KEYS.REVIEWS, reviews) || [];
    const target = currentReviews.find((r) => r.id === reviewId);
    if (!target) return null;

    if (!ReviewEligibilityService.isEditable(target)) {
      throw new Error("Thời gian chỉnh sửa 24 giờ của đánh giá đã kết thúc.");
    }

    const updatedReview: TransactionReview = {
      ...target,
      overall_rating: updates.overall_rating ? TransactionReviewService.validateRating(updates.overall_rating, true)! : target.overall_rating,
      comment: updates.comment !== undefined ? TransactionReviewService.sanitizeComment(updates.comment) : target.comment,
      updated_at: new Date().toISOString(),
    };

    const updated = currentReviews.map((r) => (r.id === reviewId ? updatedReview : r));
    setReviewsState(updated);
    setStored(STORAGE_KEYS.REVIEWS, updated);

    SyncBridgeService.submitReviewToServer(updatedReview);
    return updatedReview;
  };

  const respondToReview = async (reviewId: string, comment: string) => {
    const responsePayload: ReviewResponse = {
      id: `res-${Date.now()}`,
      review_id: reviewId,
      responder_actor_id: currentContext.actor_id,
      responder_name: currentContext.context_type === "ORGANIZATION" ? organization.name : (currentUser?.full_name || personalActor.display_name || store.store_name),
      comment: TransactionReviewService.sanitizeComment(comment) || comment,
      performed_by_user_id: currentUser?.id || "usr_default",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const currentReviews = getStored<TransactionReview[]>(STORAGE_KEYS.REVIEWS, reviews) || [];
    const updated = currentReviews.map((r) => (r.id === reviewId ? { ...r, response: responsePayload, updated_at: new Date().toISOString() } : r));
    setReviewsState(updated);
    setStored(STORAGE_KEYS.REVIEWS, updated);

    SyncBridgeService.respondToReviewOnServer(reviewId, responsePayload);
    return responsePayload;
  };

  const reportReview = async (reviewId: string, reason: import("@/types").ReviewReportReason, description?: string) => {
    const report: ReviewReport = {
      id: `rep-${Date.now()}`,
      review_id: reviewId,
      reporter_actor_id: currentContext.actor_id,
      reporter_user_id: currentUser?.id || "usr_default",
      reason,
      description,
      status: "PENDING",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const currentReports = getStored<ReviewReport[]>(STORAGE_KEYS.REVIEW_REPORTS, reviewReports) || [];
    const updated = [report, ...currentReports];
    setReviewReportsState(updated);
    setStored(STORAGE_KEYS.REVIEW_REPORTS, updated);

    SyncBridgeService.reportReviewToServer(report);
    return report;
  };

  const createGuestReview = async (reviewData: {
    transaction_id: string;
    order_id?: string;
    order_number?: string;
    guest_identity_id: string;
    reviewer_name?: string;
    reviewee_actor_id: string;
    reviewee_name?: string;
    overall_rating: number;
    accuracy_rating?: number;
    timeliness_rating?: number;
    communication_rating?: number;
    quality_rating?: number;
    comment?: string;
    invitation_token?: string;
    transaction_completed_at?: string;
  }) => {
    const review = TransactionReviewService.buildReviewPayload({
      transactionId: reviewData.transaction_id,
      orderId: reviewData.order_id,
      orderNumber: reviewData.order_number,
      reviewerGuestIdentityId: reviewData.guest_identity_id,
      reviewerPartyType: "GUEST",
      reviewerName: reviewData.reviewer_name || "Khách hàng đã xác minh",
      revieweeActorId: reviewData.reviewee_actor_id,
      revieweeName: reviewData.reviewee_name || "Nhà bán hàng",
      reviewerRole: "BUYER",
      overallRating: reviewData.overall_rating,
      accuracyRating: reviewData.accuracy_rating,
      timelinessRating: reviewData.timeliness_rating,
      communicationRating: reviewData.communication_rating,
      qualityRating: reviewData.quality_rating,
      comment: reviewData.comment,
      performedByUserId: null,
      verificationMethod: "PHONE_OTP",
      transactionCompletedAt: reviewData.transaction_completed_at,
    });

    const currentReviews = getStored<TransactionReview[]>(STORAGE_KEYS.REVIEWS, reviews) || [];
    const updatedReviews = [review, ...currentReviews];
    setReviewsState(updatedReviews);
    setStored(STORAGE_KEYS.REVIEWS, updatedReviews);

    // If token passed, mark invitation as USED
    if (reviewData.invitation_token) {
      const currentInvs = getStored<ReviewInvitation[]>(STORAGE_KEYS.REVIEW_INVITATIONS, reviewInvitations) || [];
      const updatedInvs = currentInvs.map((inv) =>
        inv.secure_token_hash === reviewData.invitation_token
          ? { ...inv, status: "USED" as const, used_at: new Date().toISOString() }
          : inv
      );
      setReviewInvitationsState(updatedInvs);
      setStored(STORAGE_KEYS.REVIEW_INVITATIONS, updatedInvs);
    }

    SyncBridgeService.submitReviewToServer({
      ...review,
      invitation_token: reviewData.invitation_token,
    } as any);

    return review;
  };

  const claimGuestHistory = async (actorId: string, verifiedPhone: string) => {
    const currentGuests = getStored<GuestIdentity[]>(STORAGE_KEYS.GUEST_IDENTITIES, guestIdentities) || [];
    const currentOrders = getStored<Order[]>(STORAGE_KEYS.ORDERS, orders) || [];
    const currentTxs = getStored<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, transactions) || [];

    const result = GuestClaimService.applyClaim({
      actorId,
      verifiedPhone,
      guestIdentities: currentGuests,
      orders: currentOrders,
      transactions: currentTxs,
    });

    setGuestIdentitiesState(result.updatedGuestIdentities);
    setStored(STORAGE_KEYS.GUEST_IDENTITIES, result.updatedGuestIdentities);

    setOrdersState(result.updatedOrders);
    setStored(STORAGE_KEYS.ORDERS, result.updatedOrders);

    setTransactionsState(result.updatedTransactions);
    setStored(STORAGE_KEYS.TRANSACTIONS, result.updatedTransactions);

    try {
      await fetch("/api/guest/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorId, phone: verifiedPhone }),
      });
    } catch (e) {
      console.error("Error claiming guest history on server:", e);
    }

    addNotification({
      type: "ORDER_STATUS_CHANGED",
      title: "Đã liên kết lịch sử giao dịch",
      message: `Đã liên kết thành công ${result.claimedCount} đơn hàng/giao dịch trước đây vào tài khoản của bạn.`,
      link: `/transactions`,
    });

    return result;
  };

  const financials = computeFinancialMetrics(orders, expenses);

  const effectiveStore = resolveContextStore(currentContext, store);

  return {
    isLoaded,
    personalActor,
    organization,
    organizations,
    organizationMembers,
    currentContext,
    store: effectiveStore,
    categories,
    collections,
    offers,
    products,
    warehouses,
    inventory,
    movements,
    requests,
    quotations,
    quotationVersions,
    documentHashes,
    verificationRecords,
    merkleBatches,
    blockchainAnchors,
    transactions,
    orders,
    parties,
    ledger,
    expenses,
    notifications,
    shippingMethods,
    shippingZones,
    paymentAccounts,
    currentUser,
    currentSession,
    passkeys,
    subscription,
    subscriptions,
    billingOrders,
    billingInvoices,
    templateLicenses,
    reviews,
    reviewReports,
    actorReviewStats,
    guestIdentities,
    reviewInvitations,
    // Review Actions
    submitReview,
    updateReview,
    respondToReview,
    reportReview,
    createGuestReview,
    claimGuestHistory,
    // Template Actions
    purchaseTemplateLicense,
    applyStoreTemplate,
    updateStoreCustomization,
    // Context & Org Actions
    switchContext,
    createOrganization,
    transferStoreToOrganization,
    getWorkContexts,
    // Actions
    updateOrganization,
    updateStore,
    addPaymentAccount,
    updatePaymentAccount,
    deletePaymentAccount,
    setDefaultPaymentAccount,
    updateStorePaymentSettings,
    updateStoreFulfillmentSettings,
    updateShippingSettings,
    addShippingMethod,
    updateShippingMethod,
    deleteShippingMethod,
    addShippingZone,
    updateShippingZone,
    deleteShippingZone,
    updateOrderShippingQuote,
    createOffer,
    updateOffer,
    deleteOffer,
    addProduct,
    updateProduct,
    deleteProduct,
    updateProductStatus,
    updateManualAvailability,
    restockProduct,
    updateStoreVisibilitySettings,
    updateStorePublicSettings,
    createRequest,
    deleteRequest,
    submitQuotation,
    markQuotationViewed,
    acceptQuotation,
    claimGuestQuotations,
    createOrder,
    acceptServerOrder,
    confirmPayment,
    updateOrderStatus,
    createExpense,
    markNotificationRead,
    generateVietQRUrl,
    anchorPendingBatch,
    recordVerificationEvent,
    loginWithPhone,
    loginWithPasskey,
    addPasskey,
    removePasskey,
    renamePasskey,
    updatePrimaryPhone,
    updateUserProfile,
    performStepUpAuth,
    isStepUpValid,
    logout,
    logoutAllSessions,
    // Billing Actions
    createBillingOrder,
    confirmBillingOrder,
    cancelSubscription,
    schedulePlanDowngrade,
    reactivateSubscription,
    cancelAddonRenewal,
    // Financials
    financials,
  };
}
