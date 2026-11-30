# Implementation plan — Hinex F02/F03/F10 V2.5

## Current checkpoint (Round 4) — 2026-11-18, hoàn thiện khóa đồng bộ `savingRef` + `<fieldset disabled={isSaving}>` tại `store-settings/page.tsx`

- **Round 4 fixes:**
  - `app/(dashboard)/store-settings/page.tsx`: Added `savingRef = useRef(false)` re-entrancy guard in `handleSaveAll` (released in `finally`) and input change handlers (`onChangeCapture`, `handleStoreNameChange`, `togglePaymentMethod`, `toggleFulfillmentMethod`); wrapped tabs and submit bar in `<fieldset disabled={isSaving} className="space-y-6 disabled:opacity-75">`; added `disabled={isSaving}` and `disabled:opacity-60 disabled:cursor-not-allowed` on submit button.
  - `tests/browser/operation-recovery-flow.py`: Extended Scenario 5 with 5A unlock assertions after HTTP 500 and 5B slow-response (`hold_store_save`) assertions verifying `"ĐANG LƯU..."`, disabled `save_btn` + `fee_input`, double-submit rejection (`len(held_store_routes) == 1`), unlock + `"ĐÃ LƯU THÀNH CÔNG"` after release, and persistence of `45000` across reload.
- **Verification (Round 4):**
  - `npm run test:local`: **68/68 PASS** (`docs/evidence/batch1-unit-tests-20261118.log`)
  - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`docs/evidence/batch1-tsc-20261118.log`)
  - `npm run build`: **PASS (58/58 routes)** (`docs/evidence/batch1-build-20261118.log`)
  - `node tests/integration/local-api-smoke.mjs`: **PASS** (`docs/evidence/batch1-api-smoke-20261118.log`)
  - Browser tests: `physical-order-flow.py` **PASS** (`docs/evidence/batch1-browser-physical-20261118.log`); `rfq-physical-ui-flow.py` **PASS** (`docs/evidence/batch1-browser-rfq-physical-20261118.log`); `operation-recovery-flow.py` (5 scenarios incl. 5A/5B) **PASS** (`docs/evidence/batch1-browser-operation-recovery-20261118.log`).
- **Backup & Process:** Latest fixture backup at `data/fixture-backups/server-db-20261118-133634.json`. Server Hinex on `127.0.0.1:3000` stopped (`PORT_3000_LISTEN_COUNT=0`).

## Current checkpoint (Round 3) — 2026-11-18, sửa triệt để Expense Recovery & Store Settings fail-loud

- **Round 3 fixes:**
  1. **Expense Recovery (`lib/client/operation-recovery.ts`, `lib/db/store.ts`, `app/(dashboard)/finance/page.tsx`):** Added `result?.expense` to `hasResult`; stabilized `createExpense` scopeKey to `"seller"`; handled `PreviousOperationRecoveredError` in `createExpense` by hydrating `expenses` + `ledger` from `error.result` before rethrowing (preventing silent duplicate expense creation); displayed `role="alert"` error in modal, preserved modal inputs on error, and disabled submit button while `expSubmitting`.
  2. **Store Settings fail-loud & dirty-form preservation (`lib/db/sync-bridge.ts`, `lib/db/store.ts`, `app/(dashboard)/store-settings/page.tsx`, `app/(dashboard)/my-store/page.tsx`, `app/(dashboard)/sell/offers/page.tsx`):** Added `SyncBridgeService.saveStoreToServer` throwing on non-OK/unsuccessful responses; made `updateStore`, `updateShippingSettings`, `updateStoreFulfillmentSettings`, and `updateStorePaymentSettings` `async` awaiting server confirmation before updating state/localStorage (and syncing `shipping_settings` from `fulfillment_settings`); prevented polling from overwriting dirty form state in `store-settings/page.tsx` (`isDirty`, `isSaving`, `saveError` with `role="alert"`).
- **Verification (Round 3):**
  - `npm run test:local`: **68/68 PASS** (`docs/evidence/batch1-unit-tests-20261118.log`)
  - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`docs/evidence/batch1-tsc-20261118.log`)
  - `npm run build`: **PASS (58/58 routes)** (`docs/evidence/batch1-build-20261118.log`)
  - `node tests/integration/local-api-smoke.mjs`: **PASS** (`docs/evidence/batch1-api-smoke-20261118.log`)
  - Browser tests: `physical-order-flow.py` **PASS** (`docs/evidence/batch1-browser-physical-20261118.log`); `rfq-physical-ui-flow.py` **PASS** (`docs/evidence/batch1-browser-rfq-physical-20261118.log`); `operation-recovery-flow.py` (including Expense Recovery & Store Shipping Settings 500->retry 45000) **PASS** (`docs/evidence/batch1-browser-operation-recovery-20261118.log`).
- **Backup & Process:** Fixture backed up at `data/fixture-backups/server-db-20261118-130853.json`. Server Hinex on `127.0.0.1:3000` stopped (`PORT_3000_LISTEN_COUNT=0`).

## Current checkpoint — 2026-11-18, Đợt 1 (5 hạng mục sửa logic cốt lõi) hoàn tất

- **Implemented locally (Test-First Red -> Green):**
  1. **Financial metrics & reconciliation:** Added pure `lib/finance/financial-metrics.ts` (`computeFinancialMetrics`), wired into `lib/db/store.ts`. Cancelled paid orders preserve `totalCashReceived`, never reduce/negate `totalReceivable`, and surface `reconciliationAmount` / `reconciliationOrdersCount`. Unit test: `tests/unit/financial-metrics.test.mts`.
  2. **QUOTE_LATER shipping quote, RFQ READY shipping & Freeship sync (F09):** Unified `OFFER_TYPES` (`PRODUCT`, `SERVICE`, `DIGITAL_PRODUCT`) and `DIGITAL_PRODUCT` fulfillment handling; added `quoteOrderShipping` in `lib/server/order-commands.ts` + `POST /api/orders/[orderId]/shipping-quote` (0đ allowed, idempotent, version-checked, locked after PAID/DELIVERING/COMPLETED/CANCELLED); blocked payment & `DELIVERING`/`COMPLETED` while `shipping_status === "QUOTING"`; updated `acceptRfqQuotation` in `lib/server/rfq-commands.ts` to set `shipping_status: "READY"` and `DELIVERY`/`FIXED`|`FREE` snapshots; wired `updateOrderShippingQuote` & `updateShippingSettings` in `lib/db/store.ts` and `app/(dashboard)/sell/orders/page.tsx`; unified `isFreeShippingThresholdEnabled` across `lib/services/fulfillment-service.ts` and `lib/shipping/engine.ts`, and fixed `subtotal` arg in `createOrderFulfillmentSnapshot`. Unit tests: `tests/unit/shipping-quote.test.mts`, `tests/unit/freeship-rules.test.mts`.
  3. **ProductStatus & unavailable blocking (F07):** Added `isPurchasableProductStatus` in `lib/server/order-engine.ts`; extended `app/api/inventory/products/route.ts` to validate `product_status` (default `ACTIVE` on create, preserve `existing.product_status` on update when omitted); wired `updateProductStatus` in `lib/db/store.ts`; blocked `DRAFT`/`DISCONTINUED`/`HIDDEN`/`ARCHIVED` with 409 `PRODUCT_UNAVAILABLE` in `reserveTrackedLines`, `createOfferOrder`, `submitRfqQuotation`, and `acceptRfqQuotation`. Unit test: `tests/unit/product-status.test.mts`.
  4. **Authoritative Guest Storefront Projection:** Upgraded `withAuthoritativeOfferAvailability` in `lib/server/offer-mapping.ts` (fail-closed on missing/inactive store, inactive offer, invalid type, unpurchasable product, mismatched tracking, broken/empty variants; per-item & per-variant projection); applied in `app/api/storefront/offer/route.ts` (removed fake active store fallback) and `app/api/sync/full-state/route.ts`; updated `components/storefront/offer-page-client.tsx` (always fetch `/api/storefront/offer`, prefer `serverOffer || localOffer`, removed `masterProd` name lookup & `|| 99`/`IN_STOCK` fallback, per-variant UI lock & qty clamping). Unit test: `tests/unit/offer-availability-projection.test.mts`.
  5. **Atomic Expenses & Ledger:** Added `expenses?: Expense[]` to `ServerDatabase` (`lib/server/db.ts`); added `createExpenseCommand` in `lib/server/order-commands.ts` + `POST /api/finance/expenses` (seller-scoped, positive integer amount, idempotent, atomic `expenses` + `EXPENSE_LOGGED` DEBIT `ledger`); wired `lib/client/order-api.ts`, `app/api/sync/full-state/route.ts`, `lib/db/sync-bridge.ts`, `lib/db/store.ts`, and `app/(dashboard)/finance/page.tsx`. Unit test: `tests/unit/expense-commands.test.mts`.
- **Verification run (2026-11-18):**
  - `npm run test:local`: **67/67 PASS** (`docs/evidence/batch1-unit-tests-20261118.log`)
  - `npx tsc --noEmit --pretty false`: **PASS** (`docs/evidence/batch1-tsc-20261118.log`)
  - `npm run build`: **PASS** (`docs/evidence/batch1-build-20261118.log`)
  - `node tests/integration/local-api-smoke.mjs` (on `127.0.0.1:3000` with backed-up & reset `data/api-test/server-db.json`): **PASS** (`docs/evidence/batch1-api-smoke-20261118.log`)
  - Browser regression: `tests/browser/physical-order-flow.py` **PASS** (`docs/evidence/batch1-browser-physical-20261118.log`); `tests/browser/operation-recovery-flow.py` **PASS** (`docs/evidence/batch1-browser-operation-recovery-20261118.log`). `tests/browser/rfq-physical-ui-flow.py` **PASS** (`docs/evidence/batch1-browser-rfq-physical-20261118.log`).
- **Process:** Hinex Next dev server stopped cleanly after tests; 0 listeners on `127.0.0.1:3000`. Drive `ma-nguon` untouched.


## Current checkpoint — 2026-11-17, local verification complete

> This section supersedes the older “Remaining implementation sequence” and unfinished checkpoints below. Earlier entries are preserved as history.

- **Implemented locally:** authenticated atomic order, inventory, payment and RFQ commands; canonical product/Offer mapping; read-only authoritative polling with inventory movement projection and revision ordering; durable operation replay; RFQ physical/service mapping; seller `NEW→CONFIRMED→PREPARING`; delivery/pickup/cancel/Test Pay behavior. Source snapshot on Drive was not modified.
- **Verification run:** `npm run test:local` = 43/43 (`docs/evidence/unit-tests-20261117-final-recovery.log`); `npx tsc --noEmit --pretty false` pass (`docs/evidence/typecheck-20261117-final-recovery.log`); `npm run build` pass (`docs/evidence/build-20261117-final-recovery.log`); `node tests/integration/local-api-smoke.mjs` pass (`docs/evidence/api-smoke-20261117-final.log`); Chrome browser physical flow pass (`docs/evidence/browser-physical-flow-20261117.log`); browser physical RFQ mapping flow pass (`docs/evidence/browser-rfq-physical-ui-20261117.log`); timeout/reload recovery for transition, restock and RFQ acceptance pass (`docs/evidence/browser-operation-recovery-20261117-final.log`).
- **Browser assertions:** delivery reserves `[5,1,4]`, changes at DELIVERING to `[4,0,4]`, completion does not deduct again; pre-handover pickup cancel releases reservation only; late local Test Pay retains CANCELLED and creates one reconciliation ledger entry; pickup handover completes without carrier workflow and deducts once; RFQ physical accept creates NEW and increases seller reserved only. Inventory UI initially rendered cached `[5,1,4]`, then converged to server `[4,0,4]` within 0.96s. Captured browser console warnings/errors: `[]`.
- **Snapshot evidence:** `docs/evidence/source-verification-20261117.md`: 244 baseline files compared; Drive source mismatches 0; local changes/new files are listed there. Root independently hash-checked the 244 baseline paths. This confirms snapshot preservation, not runtime/production identity.
- **Root review:** root read final unit/build/browser/docs evidence, independently hash-checked source baseline, and reported no new finding. This does not claim a full line-by-line audit of the entire diff.
- **Still unverified/out of scope:** migration/legacy JSON behavior and production runtime/deployment. The requested browser timeout/reload recovery cases are verified.
- **Process:** Hinex Next dev server stopped after browser checks; fixture DB at `data/api-test/server-db.json` remains synthetic. The separate `::`:3000 listener is Remotion, not Hinex. Never point this workspace at QA, production or Drive data.
- **Authority:** user authorized local implementation and local tests under V2.5. No push, merge, deploy, production/QA writes or legacy migration is authorized. Root reviews diff/evidence next.

**Local workspace:** `E:\Ai\code\hinex-local`. **Source snapshot:** `G:\My Drive\VIDEO-WORKSPACE\05-DU-AN-WEB-VA-CODE\hinex-2026-11-09\ma-nguon`. Source has no `.git`; 244 copied files hash-compare with 0 mismatch. `.env*`, `data/server-db*.json*`, uploads, deps/cache are excluded. The local `data/server-db.json` is freshly synthesized with `org_local_test`, `store_local_test`, `product_local_*`; `.env.local` is generated locally and must never be copied to reports.

## Progress

### Historical checkpoint — superseded by current checkpoint above

- Integrated server order/restock/payment commands, local auth, canonical product/offer paths, sync write guards, and RFQ request/quotation/accept flows. RFQ acceptance creates `NEW`; tracked seller reservation is conditional and services do not mutate stock. Seller confirms separately.
- Generic seller/guest client commands replay the saved payload and same key when changed intent meets a pending operation; the later browser recovery evidence is in the current section above.
- The 38/38/service-only RFQ browser results below are historical; the current evidence includes 43 unit tests and physical + recovery UI flows.
- Earlier remaining-items and next-owner lines are history. Migration/legacy JSON behavior and production runtime remain out of current local test scope.

- `npm ci` completed using Node v24.21.0/npm 11.19.0; audit reports 12 vulnerabilities (7 moderate, 4 high, 1 critical), no automatic fixes applied. Read installed Next 16 Route Handler guide at `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` per `AGENTS.md`.
- Pure inventory engine: `lib/server/order-engine.ts`; unit tests `tests/unit/order-engine.test.mts` currently 7/7 pass: whole-order reserve, canonical variant, shortage quantity, missing mapping/counters, invariant checks, duplicate aggregation, client classification ignored.
- Atomic JSON helper: `lib/server/atomic-json-store.ts`; tests `tests/unit/atomic-json-store.test.mts` currently 2/2 pass: worker-thread concurrent writers and injected pre-commit failure rollback. Helper is not yet integrated into `ServerDbManager`; its tests do not prove API behavior.
- Current command layer: `lib/server/order-commands.ts` implements create, transition, restock and payment on a supplied database draft. `tests/unit/order-commands.test.mts`, `order-transitions.test.mts`, and `restock-payment.test.mts` cover all-or-nothing reserve, seller state path, DELIVERY/PICKUP handover deduction timing, cancel release/block, stable retries, late payment after cancel and provider-reference dedupe. `npm run test:local` last ran 25/25 pass; full output is in `docs/evidence/unit-tests-*.log`.
- Local-only fixture boundary: `.env.local` points `HINEX_LOCAL_DATA_FILE` to this workspace `data/server-db.json`; file contains `local_fixture_id=hinex-f02-f03-f10-v25`. `ServerDbManager` rejects local-mode reads/writes if mode/path/marker are wrong. Never copy `.env.local` or fixture into Drive source, production, or QA.
- `ServerDbManager.runTransaction` now calls `AtomicJsonStore.transact` with a fresh locked draft; `getDb` reads without initializing a missing DB. Existing legacy writers are not yet all migrated/guarded; CAS conflicts throw. Do not treat route/API writes as integrated until callers are inspected.

## Remaining implementation sequence

1. Add local authenticated API routes for create/transition/restock/payment and test full request-to-persistence contracts.
2. Migrate every consequential writer under transaction or fail-closed sync guard; preserve fresh read and server authority; legacy transitions must not bypass state/version rules.
3. Complete RFQ request/quote persistence + product/variant/service mapping UI and acceptance-to-NEW reservation behavior.
4. Update checkout/RFQ/order/inventory/Test Pay clients to durable operation IDs and retry same key+payload; retire unsafe old write routes.
5. Add API regression for concurrency, shortage, timeout/replay, disk failure, stale sync, RFQ, pickup/cancel/delivery, late payment/Test Pay; then typecheck/build/lint as applicable.

Only local fixture and loopback app may be tested. No production data, QA IDs, migration, commit, push, or deploy.

## Checkpoint 17/11/2026 — auth GET + canonical offer boundary

- Same-origin authenticated safe reads allow absent Origin while unsafe methods require it; `Sec-Fetch-Site: cross-site` remains blocked. Regression in `tests/unit/local-auth.test.mts`.
- Offer sync POST applies an explicit editable-field allowlist; server ignores client stock counters, rejects changed canonical product/variant mapping, validates seller ownership, and public GET projects quantity/status from canonical product state. Tests: `tests/unit/offer-mapping.test.mts`.
- Obsolete client `createOrder` local mutation body removed; checkout calls server create route.
- Windows exclusive-lock race was exposed by worker test (EPERM during lock delete/open race) and fixed by retrying EPERM contention. Full unit suite: 32/32; typecheck pass. Logs: `docs/evidence/unit-tests-20261117-offer-auth-lock.log`, `docs/evidence/typecheck-20261117-auth-offers.log`.
- Still incomplete: canonical product CRUD/Offer link UI, RFQ persistence and accept-to-NEW reservation path, post-change API smoke, browser actual flow, production readiness. Root has reviewed design requirements but not this final diff.
