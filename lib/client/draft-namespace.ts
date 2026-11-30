export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key?(index: number): string | null;
  length?: number;
}

export const ACTIVE_USER_MARKER_KEY = "hinex_active_user_id";

export function buildDraftStorageKey(
  userId: string,
  actorId: string,
  formKey: string
): string {
  const safeUser = (userId || "").trim();
  const safeActor = (actorId || "").trim();
  const safeForm = (formKey || "").trim();
  if (!safeUser || !safeActor || !safeForm) {
    throw new Error("INVALID_DRAFT_NAMESPACE");
  }
  return `hinex_draft:${safeUser}:${safeActor}:${safeForm}`;
}

export function readNamespacedDraft<T>(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  actorId: string | null | undefined,
  formKey: string
): T | null {
  if (!storage || !userId || !actorId) return null;
  try {
    const raw = storage.getItem(buildDraftStorageKey(userId, actorId, formKey));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeNamespacedDraft<T>(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  actorId: string | null | undefined,
  formKey: string,
  value: T
): boolean {
  if (!storage || !userId || !actorId) return false;
  try {
    storage.setItem(
      buildDraftStorageKey(userId, actorId, formKey),
      JSON.stringify(value)
    );
    return true;
  } catch {
    return false;
  }
}

export function removeNamespacedDraft(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  actorId: string | null | undefined,
  formKey: string
): void {
  if (!storage || !userId || !actorId) return;
  try {
    storage.removeItem(buildDraftStorageKey(userId, actorId, formKey));
  } catch {
    // ignore storage errors
  }
}

/**
 * Clears all shared (non-namespaced) commerce cache keys when logging out
 * or switching from user A to user B on the same browser, while preserving
 * `hinex_draft:<user_id>:<actor_id>:<form_key>` entries scoped to each user.
 */
export function clearSharedCommerceCaches(
  storage: StorageLike | null | undefined,
  sharedKeys: string[]
): void {
  if (!storage) return;
  for (const key of sharedKeys) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
  }
  try {
    storage.removeItem(ACTIVE_USER_MARKER_KEY);
  } catch {
    // ignore
  }
}

/**
 * Detects an account switch on the same browser and clears shared caches
 * if the authenticated user changed from A to B.
 */
export function syncActiveUserCacheBoundary(
  storage: StorageLike | null | undefined,
  authenticatedUserId: string | null | undefined,
  sharedKeys: string[]
): boolean {
  if (!storage) return false;
  const previousUserId = storage.getItem(ACTIVE_USER_MARKER_KEY);
  if (!authenticatedUserId) {
    return false;
  }
  if (previousUserId && previousUserId !== authenticatedUserId) {
    clearSharedCommerceCaches(storage, sharedKeys);
    storage.setItem(ACTIVE_USER_MARKER_KEY, authenticatedUserId);
    return true;
  }
  storage.setItem(ACTIVE_USER_MARKER_KEY, authenticatedUserId);
  return false;
}
