import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  assertPostgresConfigured,
  createOfferOrderPg,
  PostgresDriverError,
} from "../../lib/server/pg-db-adapter.ts";
import { createOfferOrder } from "../../lib/server/order-commands.ts";
import {
  BillingApiError,
  confirmBillingOrderOnServer,
  createBillingOrderOnServer,
  fetchActorBillingState,
} from "../../lib/client/billing-api.ts";

test("dot1-point1: HINEX_STORAGE_DRIVER=postgres fails closed when DATABASE_URL is missing and never touches server-db.json", async () => {
  const dbPath = path.join(process.cwd(), "data", "server-db.json");
  const beforeBytes = fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : null;
  const beforeHash = beforeBytes
    ? crypto.createHash("sha256").update(beforeBytes).digest("hex")
    : null;

  const prevDriver = process.env.HINEX_STORAGE_DRIVER;
  const prevUrl = process.env.DATABASE_URL;
  process.env.HINEX_STORAGE_DRIVER = "postgres";
  delete process.env.DATABASE_URL;

  try {
    const dbSource = fs.readFileSync(path.join(process.cwd(), "lib", "server", "db.ts"), "utf8");
    assert.match(dbSource, /POSTGRES_ASYNC_REQUIRED/);
    assert.match(dbSource, /isPostgresDriverEnabled\(\)/);

    assert.throws(
      () => assertPostgresConfigured(),
      (err: unknown) => err instanceof PostgresDriverError && err.code === "POSTGRES_NOT_CONFIGURED"
    );
    await assert.rejects(
      () =>
        createOfferOrderPg(
          ((d: unknown) => d) as never,
          (db, act, payload) => createOfferOrder(db as never, act as never, payload),
          { ok: true, actor_id: "guest_1", role: "guest", scope_id: "guest:1" },
          {}
        ),
      (err: unknown) => err instanceof PostgresDriverError && err.code === "POSTGRES_NOT_CONFIGURED"
    );
  } finally {
    if (prevDriver === undefined) delete process.env.HINEX_STORAGE_DRIVER;
    else process.env.HINEX_STORAGE_DRIVER = prevDriver;
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
  }

  if (beforeHash) {
    const afterHash = crypto.createHash("sha256").update(fs.readFileSync(dbPath)).digest("hex");
    assert.equal(afterHash, beforeHash, "server-db.json must remain bit-for-bit untouched");
  }
});

test("dot1-point2: store.ts wires Billing UI to /api/billing and never self-grants PAID or imports legacy localStorage billing", () => {
  const storeSource = fs.readFileSync(
    path.join(process.cwd(), "lib", "db", "store.ts"),
    "utf8"
  );
  assert.match(storeSource, /fetchActorBillingState/);
  assert.match(storeSource, /createBillingOrderOnServer/);
  assert.match(storeSource, /confirmBillingOrderOnServer/);
  assert.doesNotMatch(
    storeSource,
    /setBillingOrdersState\(getStored\(STORAGE_KEYS\.BILLING_ORDERS/
  );
  assert.doesNotMatch(
    storeSource,
    /setBillingInvoicesState\(getStored\(STORAGE_KEYS\.BILLING_INVOICES/
  );
});

test("dot1-point2: client billing-api calls /api/billing and propagates 403 FORBIDDEN_BILLING_WRITE for regular users", async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });

    if (method === "GET" && url.startsWith("/api/billing?actor_id=actor_user_1")) {
      return new Response(
        JSON.stringify({
          success: true,
          actor_id: "actor_user_1",
          subscription: { id: "sub_1", actor_id: "actor_user_1", plan_code: "FREE", status: "ACTIVE" },
          orders: [],
          invoices: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (method === "POST" && url === "/api/billing" && body?.action === "CONFIRM_PAID") {
      return new Response(
        JSON.stringify({
          success: false,
          code: "FORBIDDEN_BILLING_WRITE",
          error: "Chỉ PLATFORM_ADMIN mới được xác nhận PAID.",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    if (method === "POST" && url === "/api/billing") {
      return new Response(
        JSON.stringify({
          success: true,
          order: {
            id: "bo_1",
            actor_id: body?.actor_id,
            plan_code: body?.plan_code,
            payment_status: "PENDING",
            total_amount: 499000,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ success: false }), { status: 404 });
  };

  const snap = await fetchActorBillingState("actor_user_1", mockFetch);
  assert.equal(snap.actor_id, "actor_user_1");
  assert.equal(snap.subscription?.plan_code, "FREE");

  const created = await createBillingOrderOnServer(
    {
      actorId: "actor_user_1",
      orderType: "BASE_PLAN",
      planCode: "PRO",
      billingPeriod: "MONTHLY",
    },
    mockFetch
  );
  assert.equal(created.payment_status, "PENDING");
  assert.equal(calls[1].body?.payment_status, undefined);

  await assert.rejects(
    () => confirmBillingOrderOnServer("actor_user_1", "bo_1", mockFetch),
    (err: unknown) =>
      err instanceof BillingApiError &&
      err.status === 403 &&
      err.code === "FORBIDDEN_BILLING_WRITE"
  );
});
