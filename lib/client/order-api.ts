import type { Order, PaymentMethodType, FulfillmentMethodType } from "../../types/index.ts";
import { getOrCreateOperation, readPendingOperation, resolveOperation, stablePayload } from "./durable-operation.ts";
import { rememberServerRevision } from "./server-revision.ts";
import { getOperationOrRecover } from "./operation-recovery.ts";

export type SubmitOfferOrderInput = {
  store_id: string;
  items: Array<{ offer_id: string; offer_item_id?: string; variant_id?: string; quantity: number }>;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  fulfillment_method_type: FulfillmentMethodType;
  shipping_method_id?: string;
  payment_method: PaymentMethodType;
  shipping_address?: { full_address: string; province?: string; district?: string; ward?: string; latitude?: number; longitude?: number; map_url?: string };
  customer_notes?: string;
};

let localModeUnavailable = false;
let localModeSupported: boolean | null = null;
let localModeCheckInFlight: Promise<boolean | null> | null = null;

export function resetClientActorSessionCacheForTests() {
  localModeUnavailable = false;
  localModeSupported = null;
  localModeCheckInFlight = null;
}

/**
 * Checks runtime server health to determine whether legacy local QA session endpoints are enabled.
 * Returns `null` if the health endpoint is unavailable or lacks `local_mode_enabled`, preserving fallback behavior.
 */
export async function checkLocalSessionModeEnabled(): Promise<boolean | null> {
  if (localModeUnavailable) return false;
  if (localModeSupported !== null) return localModeSupported;
  if (localModeCheckInFlight) return localModeCheckInFlight;

  localModeCheckInFlight = fetch("/api/health", {
    credentials: "same-origin",
    cache: "no-store",
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { local_mode_enabled?: unknown } | null;
      if (typeof data?.local_mode_enabled === "boolean") {
        localModeSupported = data.local_mode_enabled;
        if (!data.local_mode_enabled) {
          localModeUnavailable = true;
        }
        return data.local_mode_enabled;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      localModeCheckInFlight = null;
    });

  return localModeCheckInFlight;
}

export async function ensureClientActorSession(role: "guest" | "seller"): Promise<void> {
  if (role === "seller") {
    const meRes = await fetch("/api/auth/me", {
      credentials: "same-origin",
      cache: "no-store",
    }).catch(() => null);
    if (meRes?.ok) {
      const meData = await meRes.json().catch(() => null);
      if (meData?.user) return;
    }
    if (localModeUnavailable) {
      throw new Error("AUTH_SESSION_REQUIRED");
    }
    const localEnabled = await checkLocalSessionModeEnabled();
    if (localEnabled === false) {
      localModeUnavailable = true;
      throw new Error("AUTH_SESSION_REQUIRED");
    }
    const localRes = await fetch("/api/local/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ role: "seller" }),
    });
    if (localRes.ok) return;
    if (localRes.status === 403) {
      localModeUnavailable = true;
      throw new Error("AUTH_SESSION_REQUIRED");
    }
    throw new Error("LOCAL_SELLER_SESSION_REQUIRED");
  }

  if (localModeUnavailable) return;
  const localEnabled = await checkLocalSessionModeEnabled();
  if (localEnabled === false) {
    localModeUnavailable = true;
    return;
  }
  const localRes = await fetch("/api/local/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ role: "guest" }),
  });
  if (localRes.ok) return;
  if (localRes.status === 403) {
    localModeUnavailable = true;
    return;
  }
  throw new Error("LOCAL_GUEST_SESSION_REQUIRED");
}

export async function submitOfferOrder(input: SubmitOfferOrderInput & { expected_pricing?: unknown }, userId?: string | null): Promise<Order> {
  if (typeof window === "undefined") throw new Error("ORDER_SUBMIT_BROWSER_REQUIRED");
  const opScope = userId ? `${userId}:${input.store_id}` : input.store_id;
  const operation = getOrCreateOperation(localStorage, "order-create", opScope, input, () => crypto.randomUUID());
  let response: Response;
  try { response = await fetch("/api/orders/create", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...input, client_operation_id: operation.operation_id }) }); }
  catch (error) { throw error; }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.order) {
    if (response.status > 0 && response.status < 500 && response.status !== 408 && response.status !== 401 && !["IN_PROGRESS", "STORAGE_OR_SERVER_ERROR"].includes(result?.code)) resolveOperation(localStorage, operation, "REJECTED");
    const err = new Error(result?.error || result?.code || "ORDER_CREATE_RESULT_UNKNOWN") as Error & { code?: string; details?: unknown };
    err.code = result?.code || (response.status === 401 ? "AUTH_SESSION_REQUIRED" : undefined);
    err.details = result?.details;
    throw err;
  }
  rememberServerRevision(localStorage, result.revision);
  resolveOperation(localStorage, operation, "COMMITTED");
  return result.order as Order;
}

export async function recoverPendingOfferOrder(storeId: string, currentPayload?: unknown, userId?: string | null): Promise<{ order: Order; matchesCurrent: boolean } | null> {
  if (typeof window === "undefined") throw new Error("ORDER_SUBMIT_BROWSER_REQUIRED");
  const opScope = userId ? `${userId}:${storeId}` : storeId;
  const pending = readPendingOperation(localStorage, "order-create", opScope);
  if (!pending) return null;
  const response = await fetch("/api/orders/create", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...(pending.payload_snapshot as any), client_operation_id: pending.operation_id }) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.order) {
    if (response.status > 0 && response.status < 500 && response.status !== 408 && response.status !== 401 && !["IN_PROGRESS", "STORAGE_OR_SERVER_ERROR"].includes(result?.code)) resolveOperation(localStorage, pending, "REJECTED");
    const err = new Error(result?.error || result?.code || "ORDER_CREATE_RESULT_UNKNOWN") as Error & { code?: string; details?: unknown };
    err.code = result?.code || (response.status === 401 ? "AUTH_SESSION_REQUIRED" : undefined);
    err.details = result?.details;
    throw err;
  }
  rememberServerRevision(localStorage, result.revision);
  resolveOperation(localStorage, pending, "COMMITTED");
  return { order: result.order as Order, matchesCurrent: currentPayload !== undefined && stablePayload(currentPayload) === stablePayload(pending.payload_snapshot) };
}

export type OperationResult<T> = { value: T; replayed: boolean; raw: any };

export async function submitGuestCommand<T>(action: string, scope: string, path: string, payload: unknown): Promise<OperationResult<T>> {
  if (typeof window === "undefined") throw new Error("ORDER_SUBMIT_BROWSER_REQUIRED");
  await ensureClientActorSession("guest");
  const operation = await getOperationOrRecover(localStorage, action, scope, path, payload);
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...payload as any, client_operation_id: operation.operation_id }) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !(result?.order || result?.request || result?.quotation)) {
    if (response.status > 0 && response.status < 500 && response.status !== 408 && !["IN_PROGRESS", "STORAGE_OR_SERVER_ERROR"].includes(result?.code)) resolveOperation(localStorage, operation, "REJECTED");
    throw new Error(result?.code || "SERVER_COMMAND_RESULT_UNKNOWN");
  }
  rememberServerRevision(localStorage, result.revision);
  resolveOperation(localStorage, operation, "COMMITTED");
  return { value: (result.order || result.request || result.quotation) as T, replayed: operation.reused, raw: result };
}
export async function submitSellerCommand<T>(action: string, scope: string, path: string, payload: unknown): Promise<OperationResult<T>> {
  if (typeof window === "undefined") throw new Error("ORDER_SUBMIT_BROWSER_REQUIRED");
  await ensureClientActorSession("seller");
  const operation = await getOperationOrRecover(localStorage, action, scope, path, payload);
  let response: Response;
  try { response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...payload as any, client_operation_id: operation.operation_id }) }); }
  catch (error) { throw error; }
  const result = await response.json().catch(() => null);
  if (!response.ok || !(result?.order || result?.result || result?.ledger_entry || result?.product || result?.offer || result?.quotation || result?.expense)) {
    if (response.status > 0 && response.status < 500 && response.status !== 408 && !["IN_PROGRESS", "STORAGE_OR_SERVER_ERROR"].includes(result?.code)) resolveOperation(localStorage, operation, "REJECTED");
    throw new Error(result?.code || "SERVER_COMMAND_RESULT_UNKNOWN");
  }
  rememberServerRevision(localStorage, result.revision);
  resolveOperation(localStorage, operation, "COMMITTED");
  return { value: (result.order || result.result || result.product || result.offer || result.quotation || result.expense || result) as T, replayed: operation.reused, raw: result };
}

export function orderIntentKey(payload: unknown) { return stablePayload(payload); }
