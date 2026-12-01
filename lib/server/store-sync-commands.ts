import type { ActorPaymentAccount, Store } from "@/types";
import { CommandError, validateStoreTemplateAssignment } from "./order-commands.ts";
import { PaymentSettingsService } from "../services/payment-settings-service.ts";
import { slugify } from "../utils.ts";

type Actor = { actor_id: string; role: "guest" | "seller"; scope_id: string };

type SyncDb = {
  stores: Store[];
  paymentAccounts: ActorPaymentAccount[];
  offers?: Array<{ store_id?: string; store_slug?: string }>;
  sellerProfiles?: Record<string, any>;
  template_licenses?: any[];
};

function isStoreActorAccount(account: { actor_id?: string }, existing: Store): boolean {
  return (
    Boolean(account.actor_id) &&
    (account.actor_id === existing.owner_actor_id || account.actor_id === existing.organization_id)
  );
}

/**
 * Pure transactional command for POST /api/sync/store:
 * - Preserves db.paymentAccounts when body.paymentAccounts is undefined.
 * - Rejects foreign accounts (403) and unflagged empty [] clears (400).
 * - Replaces only the store actor's paymentAccounts and syncs default_payment_account_id + payment_settings atomically.
 */
export function syncStoreWithPaymentAccounts(
  db: SyncDb,
  actor: Actor,
  body: {
    store: Partial<Store> & { id: string };
    paymentAccounts?: ActorPaymentAccount[];
    replace_payment_accounts?: boolean;
    sellerProfile?: Record<string, any>;
  }
) {
  const { store, paymentAccounts, replace_payment_accounts, sellerProfile } = body;
  const now = new Date().toISOString();
  const isOrganizationStore = store.owner_actor_type === "ORGANIZATION";
  const requestedOrgId =
    isOrganizationStore && typeof store.organization_id === "string" && store.organization_id.trim()
      ? store.organization_id.trim()
      : "";
  const targetScopeIndex = isOrganizationStore && requestedOrgId
    ? db.stores.findIndex(
        (row) =>
          row.owner_actor_type === "ORGANIZATION" &&
          row.organization_id === requestedOrgId
      )
    : db.stores.findIndex(
        (row) =>
          row.owner_actor_type !== "ORGANIZATION" &&
          (row.owner_actor_id === actor.actor_id || row.organization_id === actor.actor_id)
      );
  const targetScopeHasStore = targetScopeIndex >= 0;
  const incomingId = String(store.id || "").trim();
  const isFallbackClientId =
    !incomingId ||
    incomingId === "store_actor_empty" ||
    incomingId === `store_${actor.actor_id}` ||
    Boolean(isOrganizationStore && requestedOrgId && incomingId === `store_${requestedOrgId}`);
  const sanitizedIncomingId =
    incomingId === "store_actor_empty" && !targetScopeHasStore ? "" : incomingId;
  let index = sanitizedIncomingId
    ? db.stores.findIndex((row) => row.id === sanitizedIncomingId)
    : -1;
  if (index < 0 && targetScopeHasStore && isFallbackClientId) {
    index = targetScopeIndex;
  }
  let existing: Store;

  if (index < 0) {
    if (targetScopeHasStore) {
      throw new CommandError("STORE_NOT_FOUND", "Không tìm thấy cửa hàng tương ứng trong tài khoản này.", 404);
    }

    const trimmedName = String(store.store_name || "").trim();
    if (!trimmedName) {
      throw new CommandError("INVALID_STORE_NAME", "Tên cửa hàng không được để trống.", 400);
    }
    const normalizedSlug = slugify(String(store.slug ?? ""));
    if (!normalizedSlug) {
      throw new CommandError("INVALID_STORE_SLUG", "Đường dẫn trang cửa hàng (/s/...) không được để trống.", 400);
    }
    const slugConflict = db.stores.some((row) => (row.slug || "").toLowerCase() === normalizedSlug);
    if (slugConflict) {
      throw new CommandError(
        "STORE_SLUG_CONFLICT",
        `Đường dẫn trang cửa hàng (/s/${normalizedSlug}) đã được sử dụng. Vui lòng nhập đường dẫn khác.`,
        409
      );
    }

    const newStoreId =
      sanitizedIncomingId && sanitizedIncomingId.trim()
        ? sanitizedIncomingId.trim()
        : isOrganizationStore && requestedOrgId
          ? `store_${requestedOrgId}`
          : `store_${actor.actor_id}`;
    existing = {
      id: newStoreId,
      owner_actor_id: actor.actor_id,
      owner_actor_type: isOrganizationStore ? "ORGANIZATION" : "PERSONAL",
      organization_id: isOrganizationStore && requestedOrgId ? requestedOrgId : actor.actor_id,
      store_name: trimmedName,
      slug: normalizedSlug,
      is_active: true,
      verification_status: "UNVERIFIED",
      created_at: now,
      updated_at: now,
    };
    if (typeof store.active_template_id === "string" && store.active_template_id) {
      validateStoreTemplateAssignment(db as any, actor, existing, store.active_template_id);
    }
    db.stores.push(existing);
    index = db.stores.length - 1;
  } else {
    existing = db.stores[index];
    if (existing.owner_actor_id !== actor.actor_id && existing.organization_id !== actor.actor_id) {
      throw new CommandError("STORE_FORBIDDEN", "Bạn không có quyền chỉnh sửa cửa hàng này.", 403);
    }
    if (store.store_name !== undefined && !String(store.store_name).trim()) {
      throw new CommandError("INVALID_STORE_NAME", "Tên cửa hàng không được để trống.", 400);
    }
    if (typeof store.active_template_id === "string" && store.active_template_id) {
      validateStoreTemplateAssignment(db as any, actor, existing, store.active_template_id);
    }
  }

  let resolvedSlug = existing.slug;
  if (store.slug !== undefined) {
    const normalizedSlug = slugify(String(store.slug));
    if (!normalizedSlug) {
      throw new CommandError("INVALID_STORE_SLUG", "Đường dẫn trang cửa hàng (/s/...) không được để trống.", 400);
    }
    const hasLockedSlug = Boolean(existing.slug && existing.slug.trim() && existing.slug.trim().toLowerCase() !== "auto");
    if (hasLockedSlug && normalizedSlug !== existing.slug.toLowerCase()) {
      throw new CommandError(
        "STORE_SLUG_LOCKED",
        "Đường dẫn trang cửa hàng đã được cố định sau khi tạo và không thể thay đổi.",
        400
      );
    }
    const slugConflict = db.stores.some(
      (row) => row.id !== existing.id && (row.slug || "").toLowerCase() === normalizedSlug
    );
    if (slugConflict) {
      throw new CommandError(
        "STORE_SLUG_CONFLICT",
        `Đường dẫn trang cửa hàng (/s/${normalizedSlug}) đã được sử dụng. Vui lòng nhập đường dẫn khác.`,
        409
      );
    }
    resolvedSlug = hasLockedSlug ? existing.slug : normalizedSlug;
  }

  let savedStore: Store = {
    ...existing,
    ...store,
    id: existing.id,
    store_name: store.store_name !== undefined ? String(store.store_name).trim() : existing.store_name,
    slug: resolvedSlug,
    owner_actor_id: existing.owner_actor_id,
    organization_id: existing.organization_id,
    customization:
      store.customization !== undefined
        ? { ...(existing.customization || {}), ...store.customization }
        : existing.customization,
    created_at: existing.created_at,
    updated_at: now,
  };

  if (paymentAccounts !== undefined) {
    if (!Array.isArray(paymentAccounts)) {
      throw new CommandError("INVALID_PAYMENT_ACCOUNTS", "paymentAccounts must be an array.", 400);
    }
    for (const account of paymentAccounts) {
      if (!isStoreActorAccount(account, existing)) {
        throw new CommandError("PAYMENT_ACCOUNT_FORBIDDEN", "Payment account is outside this seller scope.", 403);
      }
    }
    if (paymentAccounts.length === 0 && replace_payment_accounts !== true) {
      throw new CommandError(
        "PAYMENT_ACCOUNTS_EXPLICIT_CLEAR_REQUIRED",
        "Explicit replace_payment_accounts flag is required to clear all payment accounts.",
        400
      );
    }

    const existingById = new Map(
      db.paymentAccounts
        .filter((row) => isStoreActorAccount(row, existing))
        .map((row) => [row.id, row])
    );

    const normalizedSubmitted: Array<{ account: ActorPaymentAccount; checkDuplicate: boolean }> =
      paymentAccounts.map((account) => {
        const prev = existingById.get(account.id);
        const cleanNumber = String(account.account_number || "").trim();
        const cleanBankBin = String(account.bank_bin || "").trim();
        const cleanHolder = String(account.account_name || "").trim().toUpperCase();

        const isNew = !prev;
        const numberChanged = !prev || String(prev.account_number || "").trim() !== cleanNumber;
        const bankChanged = !prev || String(prev.bank_bin || "").trim() !== cleanBankBin;
        const nameChanged = !prev || String(prev.account_name || "").trim().toUpperCase() !== cleanHolder;

        if (isNew || numberChanged) {
          if (!/^\d{4,24}$/.test(cleanNumber)) {
            throw new CommandError(
              "INVALID_PAYMENT_ACCOUNT_NUMBER",
              "Số tài khoản ngân hàng chỉ được chứa 4–24 chữ số (không chứa chữ hoặc dấu cách).",
              400
            );
          }
        }
        if (isNew || nameChanged) {
          if (cleanHolder.length < 2) {
            throw new CommandError(
              "INVALID_PAYMENT_ACCOUNT_NAME",
              "Tên chủ tài khoản không hợp lệ (tối thiểu 2 ký tự).",
              400
            );
          }
        }

        return {
          account: {
            ...account,
            bank_bin: cleanBankBin,
            account_number: cleanNumber,
            account_name: cleanHolder,
          },
          checkDuplicate: isNew || numberChanged || bankChanged,
        };
      });

    const allSubmittedKeys = new Map<string, number>();
    for (const item of normalizedSubmitted) {
      const key = `${item.account.bank_bin}:${item.account.account_number}`;
      allSubmittedKeys.set(key, (allSubmittedKeys.get(key) ?? 0) + 1);
    }
    for (const item of normalizedSubmitted) {
      if (!item.checkDuplicate) continue;
      const key = `${item.account.bank_bin}:${item.account.account_number}`;
      if ((allSubmittedKeys.get(key) ?? 0) > 1) {
        throw new CommandError(
          "DUPLICATE_PAYMENT_ACCOUNT",
          "Tài khoản ngân hàng này đã tồn tại trong danh sách.",
          409
        );
      }
    }
    const validatedAccounts: ActorPaymentAccount[] = normalizedSubmitted.map((item) => item.account);

    // Ensure at most one default account; promote first if non-empty and none is default
    let foundDefault = false;
    const normalizedActorAccounts: ActorPaymentAccount[] = validatedAccounts.map((account) => {
      const isDef = Boolean(account.is_default) && !foundDefault;
      if (isDef) foundDefault = true;
      return { ...account, is_default: isDef };
    });
    if (normalizedActorAccounts.length > 0 && !foundDefault) {
      normalizedActorAccounts[0] = { ...normalizedActorAccounts[0], is_default: true };
    }

    const otherActorAccounts = db.paymentAccounts.filter((row) => !isStoreActorAccount(row, existing));
    db.paymentAccounts = [...otherActorAccounts, ...normalizedActorAccounts];

    const defaultAccount = normalizedActorAccounts.find((a) => a.is_default);
    if (defaultAccount) {
      savedStore = {
        ...savedStore,
        payment_settings: {
          ...(savedStore.payment_settings || {}),
          bank_bin: defaultAccount.bank_bin,
          bank_name: defaultAccount.bank_short_name || defaultAccount.bank_name,
          bank_account_no: defaultAccount.account_number,
          bank_account_name: defaultAccount.account_name,
          enable_bank_transfer: savedStore.payment_settings?.enable_bank_transfer ?? true,
          enable_cod: savedStore.payment_settings?.enable_cod ?? true,
        },
        advanced_payment_settings: {
          ...(savedStore.advanced_payment_settings || PaymentSettingsService.getStorePaymentSettings(savedStore)),
          default_payment_account_id: defaultAccount.id,
        },
      };
    } else {
      const nextPaymentSettings = { ...(savedStore.payment_settings || {}) };
      delete nextPaymentSettings.bank_bin;
      delete nextPaymentSettings.bank_name;
      delete nextPaymentSettings.bank_account_no;
      delete nextPaymentSettings.bank_account_name;
      const nextAdv = savedStore.advanced_payment_settings
        ? { ...savedStore.advanced_payment_settings, default_payment_account_id: undefined }
        : undefined;
      savedStore = {
        ...savedStore,
        payment_settings: nextPaymentSettings as Store["payment_settings"],
        advanced_payment_settings: nextAdv,
      };
    }
  }

  db.stores[index] = savedStore;

  if (savedStore.slug && savedStore.slug !== existing.slug && Array.isArray(db.offers)) {
    for (const offer of db.offers) {
      if (offer && offer.store_id === existing.id) {
        offer.store_slug = savedStore.slug;
      }
    }
  }

  if (sellerProfile) {
    db.sellerProfiles ||= {};
    db.sellerProfiles[existing.id] = {
      ...db.sellerProfiles[existing.id],
      ...sellerProfile,
      actor_id: actor.actor_id,
    };
  }

  return {
    store: savedStore,
    paymentAccounts: db.paymentAccounts.filter((row) => isStoreActorAccount(row, existing)),
    sellerProfile: db.sellerProfiles?.[existing.id],
  };
}
