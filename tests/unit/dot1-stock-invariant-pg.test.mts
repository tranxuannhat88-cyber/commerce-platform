import assert from "node:assert/strict";
import test from "node:test";
import {
  loadServerDbFromPg,
  PgConcurrencyError,
  PostgresDriverError,
  runPgDbTransaction,
  validateMovementStockInvariant,
  validateProductStockInvariant,
  type SqlTxClient,
} from "../../lib/server/pg-db-adapter.ts";

test("validateProductStockInvariant rejects negative counters, reserved > on_hand, and available mismatch", () => {
  assert.throws(
    () => validateProductStockInvariant({ id: "p1", on_hand_quantity: -1, reserved_quantity: 0 }),
    (err: unknown) =>
      err instanceof PgConcurrencyError &&
      err instanceof PostgresDriverError &&
      err.code === "INVALID_STOCK_INVARIANT" &&
      err.status === 409
  );

  assert.throws(
    () => validateProductStockInvariant({ id: "p2", on_hand_quantity: 5, reserved_quantity: -2 }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  assert.throws(
    () => validateProductStockInvariant({ id: "p3", on_hand_quantity: 2, reserved_quantity: 3 }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  assert.throws(
    () =>
      validateProductStockInvariant({
        id: "p4",
        on_hand_quantity: 5,
        reserved_quantity: 1,
        available_quantity: 3,
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
});

test("validateProductStockInvariant validates variants and product-variant sum consistency", () => {
  assert.throws(
    () =>
      validateProductStockInvariant({
        id: "pv1",
        on_hand_quantity: 2,
        reserved_quantity: 1,
        variants: [{ id: "v1", on_hand_quantity: 1, reserved_quantity: 2 }],
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  assert.throws(
    () =>
      validateProductStockInvariant({
        id: "pv2",
        on_hand_quantity: 10,
        reserved_quantity: 0,
        variants: [
          { id: "v1", on_hand_quantity: 3, reserved_quantity: 0 },
          { id: "v2", on_hand_quantity: 2, reserved_quantity: 0 },
        ],
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  const ok = validateProductStockInvariant({
    id: "pv_ok",
    on_hand_quantity: 5,
    reserved_quantity: 1,
    available_quantity: 4,
    variants: [
      { id: "v1", on_hand_quantity: 3, reserved_quantity: 1, available_quantity: 2 },
      { id: "v2", on_hand_quantity: 2, reserved_quantity: 0, available_quantity: 2 },
    ],
  });
  assert.deepEqual(ok, { onHand: 5, reserved: 1, available: 4 });
});

test("validateProductStockInvariant allows untracked service defaults but rejects explicit invalid numbers", () => {
  const svc = validateProductStockInvariant({ id: "svc1", inventory_tracking: false });
  assert.deepEqual(svc, { onHand: 0, reserved: 0, available: 0 });

  assert.throws(
    () =>
      validateProductStockInvariant({
        id: "svc_bad1",
        inventory_tracking: false,
        on_hand_quantity: -1,
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  assert.throws(
    () =>
      validateProductStockInvariant({
        id: "svc_bad2",
        inventory_tracking: false,
        on_hand_quantity: 0,
        reserved_quantity: 1,
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
});

test("validateMovementStockInvariant rejects negative available_after / on_hand_after / reserved_after", () => {
  assert.throws(
    () => validateMovementStockInvariant({ id: "mv1", quantity: 1, available_after: -1 }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
  assert.throws(
    () =>
      validateMovementStockInvariant({
        id: "mv2",
        quantity: 1,
        on_hand_after: 2,
        reserved_after: 3,
        available_after: 0,
      }),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
});

test("loadServerDbFromPg rejects corrupted DB product row instead of clamping", async () => {
  const fakeClient: SqlTxClient = {
    async query(sql: string) {
      if (sql.includes("FROM products")) {
        return {
          rows: [
            {
              id: "p_corrupt",
              store_id: "s1",
              organization_id: "org1",
              name: "Corrupt",
              price: 1000,
              inventory_tracking: true,
              stock_on_hand: 2,
              stock_reserved: 5,
              stock_available: -3,
              variants: [],
            } as unknown as Record<string, unknown>,
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  await assert.rejects(
    () => loadServerDbFromPg(fakeClient, (partial) => partial as never),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
});

test("runPgDbTransaction executes SQL ROLLBACK on INVALID_STOCK_INVARIANT", async () => {
  const queries: string[] = [];
  const fakeClient = {
    async query(sql: string) {
      queries.push(sql.split(/\s+/).slice(0, 3).join(" "));
      if (sql.includes("FROM hinex_server_meta")) {
        return { rows: [{ revision: 1, payload: {} }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const fakePool = {
    async connect() {
      return fakeClient;
    },
  } as unknown as import("pg").Pool;

  await assert.rejects(
    () =>
      runPgDbTransaction(
        (partial) => ({ stores: [], products: [], offers: [], orders: [], ...partial }) as never,
        (db) => {
          db.products.push({
            id: "p_bad_tx",
            store_id: "s1",
            organization_id: "org1",
            name: "Bad",
            price: 1000,
            on_hand_quantity: -5,
            reserved_quantity: 0,
            available_quantity: -5,
          } as never);
          return true;
        },
        fakePool
      ),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );

  assert.ok(queries.some((q) => q.startsWith("BEGIN")));
  assert.ok(queries.some((q) => q.startsWith("ROLLBACK")));
  assert.equal(queries.some((q) => q.startsWith("COMMIT")), false);
});

test("persistServerDbDiffToPg skips unchanged rows when before snapshot is provided and still validates changed rows", async () => {
  const { persistServerDbDiffToPg } = await import("../../lib/server/pg-db-adapter.ts");

  const executedSql: Array<{ table: string; id: unknown }> = [];
  const fakeClient: SqlTxClient = {
    async query(sql: string, values?: unknown[]) {
      const m = sql.match(/INSERT INTO (\w+)/i);
      if (m) executedSql.push({ table: m[1], id: values?.[0] });
      return { rows: [], rowCount: 1 };
    },
  };

  const baseDb = {
    stores: [{ id: "s1", owner_actor_id: "a1", store_name: "S1", slug: "s1" }],
    products: [
      { id: "p1", store_id: "s1", organization_id: "a1", name: "P1", price: 100, on_hand_quantity: 5, reserved_quantity: 0, available_quantity: 5 },
      { id: "p2", store_id: "s1", organization_id: "a1", name: "P2", price: 200, on_hand_quantity: 3, reserved_quantity: 0, available_quantity: 3 },
    ],
    offers: [{ id: "o1", store_id: "s1", store_slug: "s1", organization_id: "a1", offer_type: "PRODUCT", name: "O1", slug: "o1", price: 100 }],
    orders: [],
    paymentAccounts: [],
    ledger: [],
    expenses: [],
    inventoryMovements: [],
    requests: [],
    idempotency_records: {},
    revision: 1,
  };

  const before = structuredClone(baseDb);
  const after = structuredClone(baseDb);
  // Only add 1 new product p3
  after.products.push({
    id: "p3",
    store_id: "s1",
    organization_id: "a1",
    name: "P3",
    price: 300,
    on_hand_quantity: 2,
    reserved_quantity: 0,
    available_quantity: 2,
  });
  after.revision = 2;

  await persistServerDbDiffToPg(fakeClient, after as never, before as never);
  assert.deepEqual(
    executedSql.filter((x) => x.table !== "hinex_server_meta"),
    [{ table: "products", id: "p3" }]
  );

  // Modified product with negative stock must still reject
  const badAfter = structuredClone(baseDb);
  badAfter.products[1].on_hand_quantity = -1;
  await assert.rejects(
    () => persistServerDbDiffToPg(fakeClient, badAfter as never, before as never),
    (err: unknown) => err instanceof PgConcurrencyError && err.code === "INVALID_STOCK_INVARIANT"
  );
});
