import test from "node:test";
import assert from "node:assert/strict";
import { syncStoreWithPaymentAccounts } from "../../lib/server/store-sync-commands.ts";
import { CommandError } from "../../lib/server/order-commands.ts";
import type { ActorPaymentAccount, Store } from "../../types/index.ts";

function makeActor(id: string) {
  return { actor_id: id, role: "seller" as const, scope_id: `seller:${id}` };
}

function makeDb() {
  const store: Store = {
    id: "store_1",
    organization_id: "org_1",
    owner_actor_id: "seller_1",
    store_name: "Store 1",
    slug: "store-1",
    is_active: true,
    payment_settings: {
      bank_bin: "970422",
      bank_name: "MB",
      bank_account_no: "111111",
      bank_account_name: "ACC A",
      enable_bank_transfer: true,
      enable_cod: true,
    },
    advanced_payment_settings: {
      enabled_methods: ["VIETQR", "COD"],
      default_payment_account_id: "acc_A",
      allow_buyer_choose_payment: true,
      require_payment_proof: false,
    },
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
  const accA: ActorPaymentAccount = {
    id: "acc_A",
    actor_id: "org_1",
    actor_type: "ORGANIZATION",
    bank_bin: "970422",
    bank_name: "MBBank",
    bank_short_name: "MB",
    account_number: "111111",
    account_name: "ACC A",
    is_default: true,
    verification_status: "UNVERIFIED",
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
  const accB: ActorPaymentAccount = {
    id: "acc_B",
    actor_id: "org_1",
    actor_type: "ORGANIZATION",
    bank_bin: "970415",
    bank_name: "VietinBank",
    bank_short_name: "CTG",
    account_number: "222222",
    account_name: "ACC B",
    is_default: false,
    verification_status: "UNVERIFIED",
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
  const foreignAcc: ActorPaymentAccount = {
    id: "acc_foreign",
    actor_id: "org_2",
    actor_type: "ORGANIZATION",
    bank_bin: "970436",
    bank_name: "VCB",
    bank_short_name: "VCB",
    account_number: "999999",
    account_name: "OTHER ORG",
    is_default: true,
    verification_status: "UNVERIFIED",
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
  return {
    stores: [store],
    paymentAccounts: [accA, accB, foreignAcc],
    sellerProfiles: {},
    template_licenses: [],
  };
}

test("syncStoreWithPaymentAccounts preserves paymentAccounts when omitted and rejects empty [] without replace_payment_accounts=true", () => {
  const db = makeDb();
  const seller = makeActor("seller_1");

  const omittedRes = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_1", store_name: "Renamed Store" },
  });
  assert.equal(omittedRes.store.store_name, "Renamed Store");
  assert.equal(db.paymentAccounts.length, 3, "omitting paymentAccounts must preserve server accounts");

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, seller, {
        store: { id: "store_1" },
        paymentAccounts: [],
      }),
    (err: any) => err instanceof CommandError && err.code === "PAYMENT_ACCOUNTS_EXPLICIT_CLEAR_REQUIRED" && err.status === 400
  );
  assert.equal(db.paymentAccounts.length, 3);
});

test("syncStoreWithPaymentAccounts promotes remaining B when A is deleted, clears store defaults on explicit [], and leaves foreign actor untouched", () => {
  const db = makeDb();
  const seller = makeActor("seller_1");

  // Reject foreign account injection
  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, seller, {
        store: { id: "store_1" },
        paymentAccounts: [
          {
            ...db.paymentAccounts[2],
            actor_id: "org_2",
          },
        ],
        replace_payment_accounts: true,
      }),
    (err: any) => err instanceof CommandError && err.code === "PAYMENT_ACCOUNT_FORBIDDEN" && err.status === 403
  );

  // Delete acc_A, leaving only acc_B (not yet marked default) -> acc_B becomes default & store points to acc_B
  const afterDeleteA = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_1" },
    paymentAccounts: [{ ...db.paymentAccounts[1], is_default: false }],
    replace_payment_accounts: true,
  });
  assert.equal(afterDeleteA.paymentAccounts.length, 1);
  assert.equal(afterDeleteA.paymentAccounts[0].id, "acc_B");
  assert.equal(afterDeleteA.paymentAccounts[0].is_default, true);
  assert.equal(afterDeleteA.store.advanced_payment_settings?.default_payment_account_id, "acc_B");
  assert.equal(afterDeleteA.store.payment_settings?.bank_account_no, "222222");
  assert.ok(db.paymentAccounts.some((a) => a.id === "acc_foreign"), "foreign actor account must remain untouched");

  // Explicit clear all with replace_payment_accounts: true
  const afterClear = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_1" },
    paymentAccounts: [],
    replace_payment_accounts: true,
  });
  assert.equal(afterClear.paymentAccounts.length, 0);
  assert.equal(afterClear.store.advanced_payment_settings?.default_payment_account_id, undefined);
  assert.equal(afterClear.store.payment_settings?.bank_account_no, undefined);
  assert.equal(db.paymentAccounts.length, 1);
  assert.equal(db.paymentAccounts[0].id, "acc_foreign");
});

test("syncStoreWithPaymentAccounts rejects invalid account numbers and duplicate bank+account pairs", () => {
  const db = makeDb();
  const seller = makeActor("seller_1");

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, seller, {
        store: { id: "store_1" },
        paymentAccounts: [
          {
            ...db.paymentAccounts[0],
            account_number: "test lỗi",
          },
        ],
      }),
    (err: any) => err instanceof CommandError && err.code === "INVALID_PAYMENT_ACCOUNT_NUMBER" && err.status === 400
  );

  assert.throws(
    () =>
      syncStoreWithPaymentAccounts(db as any, seller, {
        store: { id: "store_1" },
        paymentAccounts: [
          db.paymentAccounts[0],
          {
            ...db.paymentAccounts[0],
            id: "acc_A_dup",
          },
        ],
      }),
    (err: any) => err instanceof CommandError && err.code === "DUPLICATE_PAYMENT_ACCOUNT" && err.status === 409
  );
});

test("syncStoreWithPaymentAccounts allows deleting or editing when legacy invalid or duplicate rows pre-exist", () => {
  const db = makeDb();
  const seller = makeActor("seller_1");
  db.paymentAccounts.push(
    {
      ...db.paymentAccounts[0],
      id: "acc_legacy_bad",
      account_number: "a",
      account_name: "A",
      is_default: false,
    },
    {
      ...db.paymentAccounts[0],
      id: "acc_legacy_dup",
      is_default: false,
    }
  );

  // Deleting acc_legacy_dup succeeds even while acc_legacy_bad ("a") is still untouched
  const afterDeleteDup = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_1" },
    paymentAccounts: db.paymentAccounts.filter((a) => a.actor_id === "org_1" && a.id !== "acc_legacy_dup"),
    replace_payment_accounts: true,
  });
  assert.equal(afterDeleteDup.paymentAccounts.length, 3);
  assert.equal(afterDeleteDup.paymentAccounts.some((a) => a.id === "acc_legacy_dup"), false);

  // Editing acc_legacy_bad ("a" -> valid number) succeeds
  const editedBad = afterDeleteDup.paymentAccounts.map((a) =>
    a.id === "acc_legacy_bad" ? { ...a, account_number: "9988776655", account_name: "NGUYEN VAN B" } : a
  );
  const afterEdit = syncStoreWithPaymentAccounts(db as any, seller, {
    store: { id: "store_1" },
    paymentAccounts: editedBad,
    replace_payment_accounts: true,
  });
  const updatedBad = afterEdit.paymentAccounts.find((a) => a.id === "acc_legacy_bad");
  assert.equal(updatedBad?.account_number, "9988776655");
  assert.equal(updatedBad?.account_name, "NGUYEN VAN B");
});
