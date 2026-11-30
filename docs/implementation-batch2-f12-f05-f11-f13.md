# Hinex Local — Triển khai Đợt 2 (F12, F05, F11, F13)

- **Ngày:** 2026-11-18
- **Workspace:** `E:\Ai\code\hinex-local`
- **Mốc nền tảng:** Kế thừa trực tiếp **Đợt 1 — Round 4** đã nghiệm thu (**68/68** unit tests, `docs/implementation-f02-f03-f10-v25.md`).
- **Quy trình:** Test-First (Red -> Green), xác minh bằng unit tests, TypeScript check, Next.js build, HTTP API smoke và Playwright browser regression.

---

## Bảng tiêu chí nghiệm thu Đợt 2

| Hạng mục | Tiêu chí nghiệm thu chính | Kết quả |
| --- | --- | --- |
| **F12** | Mutation thuần bất biến cho variants/gallery/attachments; sinh ID ngoài `setState` updater tránh nhân đôi StrictMode; bấm `+ Thêm phiên bản` 1 lần chỉ thêm 1 dòng. | Đạt (`3/3` unit + browser) |
| **F05** | `updateStoreVisibilitySettings` & `updateStorePublicSettings` chạy `async` qua `await updateStore(...)`, fail-loud (`role="alert"`), giữ bản nháp qua polling, khóa `<fieldset disabled={isSaving}>` khi mạng chậm, F5 giữ nguyên. | Đạt (HTTP + browser) |
| **F11** | Server enforce template entitlement (`validateStoreTemplateAssignment`, `applyTemplateToStoreCommand`, `purchaseSimulatedTemplateLicenseCommand` — mô phỏng local); `/api/sync/full-state` trả `templateLicenses`; lưu hợp nhất `/my-store` giữ mẫu + `#FF0000` + `visible_sections` qua 500/slow/F5 và khi áp lại cùng template. | Đạt (`2/2` unit + HTTP + browser) |
| **F13** | `BillingService.processPaymentWebhook` giữ nguyên base plan/period/cancel/downgrade khi `ADDON_PURCHASE`; ca `A -> B -> replay A` giữ đủ cả A & B, không trùng invoice, giữ nguyên `paid_at`/`issued_at` của A; `confirmBillingOrder` lọc theo `targetOrder.actor_id`. | Đạt (`2/2` unit + browser) |

---

## 1. F12 — Mutation thuần cho Catalog Items, Variants, Gallery & Attachments

- **Module mới:** `lib/offers/catalog-item-mutations.ts`
  - Xuất 7 pure helper bất biến: `addCatalogItemVariantRow`, `updateCatalogItemVariantField`, `removeCatalogItemVariantRow`, `addCatalogItemGalleryPhotos`, `removeCatalogItemGalleryPhoto`, `addCatalogItemAttachment`, `removeCatalogItemAttachment`.
- **UI wiring:** `app/(dashboard)/sell/offers/page.tsx`
  - Tạo ID (`var-...`, `att-item-...`) bên ngoài `setCatalogItemsList((prev) => ...)` để tránh nhân đôi trong React StrictMode; thay thế toàn bộ mutator inline bằng 7 pure helper trên.
- **Unit test:** `tests/unit/offer-catalog-mutations.test.mts` (3/3 PASS).

---

## 2. F05 — Lưu bền Cài đặt Công khai & Hiển thị (`/store/public-settings`)

- **Store actions:** `lib/db/store.ts`
  - Chuyển `updateStoreVisibilitySettings` và `updateStorePublicSettings` sang `async`, gọi `await updateStore(...)` và để lỗi server nổi lên (fail-loud).
- **UI wiring:** `app/(dashboard)/store/public-settings/page.tsx`
  - Thêm `isDirty`, `isSaving`, `savingRef`, `saveError` (`role="alert"`), `lastHydratedKeyRef` để chặn polling ghi đè khi đang chỉnh/lỗi; bọc form trong `<fieldset disabled={isSaving}>` chống double-submit khi mạng chậm.

---

## 3. F11 — Server-Enforced Template Entitlement & Lưu hợp nhất `/my-store`

- **Pure commands:** `lib/server/order-commands.ts`
  - Thêm `validateStoreTemplateAssignment`, `applyTemplateToStoreCommand`, `purchaseSimulatedTemplateLicenseCommand`.
- **API routes (xác thực `authorizeLocalRequest(req, "seller")` + `ServerDbManager.runTransaction`):**
  - `app/api/templates/apply/route.ts`
  - `app/api/templates/purchase/route.ts` (**Lưu ý:** đây là mô phỏng mua license nội bộ local — KHÔNG phải cổng thanh toán thật).
  - `app/api/sync/store/route.ts` (ràng buộc `validateStoreTemplateAssignment` trước khi lưu store).
  - `app/api/sync/full-state/route.ts` (trả `templateLicenses` — camelCase — lọc theo `actor.actor_id` / `store.owner_actor_id` / `store.organization_id`).
- **Client & UI:** `lib/db/sync-bridge.ts`, `lib/db/store.ts`, `app/(dashboard)/my-store/page.tsx`, `components/store-editor/store-customization-panel.tsx`
  - Tách preview nháp và 1 nút lưu hợp nhất qua `await updateStore(...)` với `<fieldset disabled={isSaving}>`, `savingRef`, `isDirty`, `saveError`; các handler trực tiếp (`handleSelectLogo`, `handleDeleteLogo`, `handleSelectBanner`, `handleDeleteBanner`) bọc `try/catch` cập nhật `saveError` và chỉ reset `lastHydratedKeyRef`/`hasUnsavedChanges` sau khi server xác nhận.
- **Unit test:** `tests/unit/template-entitlement-and-store-sync.test.mts` (2/2 PASS, gồm cả ca áp dụng lại cùng `active_template_id` vẫn giữ `#FF0000` và `visible_sections.about === false`).

---

## 4. F13 — Bảo toàn Add-ons & Idempotency Webhook Billing

- **Pure domain service:** `lib/billing/billing-service.ts`
  - `processPaymentWebhook(order, currentSubscription, existingInvoices = [])` giữ nguyên base plan, billing period, trạng thái cancel/downgrade khi `order.order_type === "ADDON_PURCHASE"`, bảo toàn toàn bộ add-on đã mua trước đó, không tạo invoice trùng theo `order.id`, và giữ nguyên `paid_at` / `issued_at` gốc khi replay.
  - Bổ sung `scheduleDowngrade(sub, targetPlanCode)`.
- **Store & Checkout UI:** `lib/db/store.ts`, `app/billing/checkout/page.tsx`
  - `createBillingOrder` / `confirmBillingOrder` đọc state mới nhất qua `getStored`, tra `activeActorSub` khớp `targetOrder.actor_id`, `wasAlreadyPaid` kiểm tra cả `targetOrder.status === "PAID"` lẫn `existingInvoices`, và chỉ ghi `STORAGE_KEYS.SUBSCRIPTION` / `currentContext` khi `updatedSubscription.actor_id === currentContext.actor_id`.
  - `checkout/page.tsx` đặt `orderType: "ADDON_PURCHASE"` và `planCode: undefined` khi mua add-on trên gói `FREE`, đồng thời cập nhật `activeOrder.status = "PAID"` sau khi webhook xác nhận.
- **Unit test:** `tests/unit/billing-addon-idempotency.test.mts` (2/2 PASS).

---

## 5. Bằng chứng kiểm chứng Đợt 2

- **Unit tests (`npm run test:local`):** 75/75 PASS -> `docs/evidence/batch2-unit-tests-20261118.log`
- **TypeScript (`npx tsc --noEmit --pretty false --diagnostics`):** PASS (0 errors) -> `docs/evidence/batch2-tsc-20261118.log`
- **Production build (`npm run build`):** PASS (58/58 routes) -> `docs/evidence/batch2-build-20261118.log`
- **HTTP API Smoke (`node tests/integration/local-api-smoke.mjs`):** PASS -> `docs/evidence/batch2-api-smoke-20261118.log`
- **Browser Regression (4/4 PASS):**
  - `tests/browser/batch2-ui-settings-flow.py` -> `docs/evidence/batch2-browser-ui-settings-20261118.log`
  - `tests/browser/physical-order-flow.py` -> `docs/evidence/batch2-browser-physical-20261118.log`
  - `tests/browser/rfq-physical-ui-flow.py` -> `docs/evidence/batch2-browser-rfq-physical-20261118.log`
  - `tests/browser/operation-recovery-flow.py` -> `docs/evidence/batch2-browser-operation-recovery-20261118.log`
- **An toàn & Dọn dẹp:**
  - Backup fixture mới nhất tại `data/fixture-backups/server-db-20261118-165019.json`.
  - Server Hinex trên `127.0.0.1:3000` đã dừng (`PORT_3000_LISTEN_COUNT=0`).

---

## 6. Bổ sung Đợt 2 — Round 3 (2026-11-18)

1. **`F13` — Cô lập thuê bao theo `actor_id` (`lib/db/store.ts`, `lib/billing/billing-service.ts`):**
   - `confirmBillingOrder` tìm `activeActorSub` khớp `targetOrder.actor_id` (truyền `null` nếu không khớp, tuyệt đối không fallback sang thuê bao của tài khoản khác).
   - `BillingService.processPaymentWebhook` chuẩn hóa `matchingSubscription` (`currentSubscription.actor_id === order.actor_id ? currentSubscription : null`) và tạo thuê bao nền `FREE` riêng cho `order.actor_id` nếu `matchingSubscription === null`.
2. **`F13` — Đơn `0đ` (`FREEPRO`) & `?orderId=` replay (`lib/billing/billing-service.ts`, `lib/db/store.ts`, `app/billing/checkout/page.tsx`):**
   - `BillingService.createBillingOrder` luôn khởi tạo `status: "PENDING"`, `paid_at: undefined`; `processPaymentWebhook` chỉ ngắn mạch idempotent khi `alreadyFulfilled = Boolean(existingInvoice) || alreadyInSubscription`.
   - `store.ts` `createBillingOrder` gọi `confirmBillingOrder(order.id)` khi `total_amount === 0` và trả `confirmed?.updatedOrder || order` (`status: "PAID"`); `confirmBillingOrder` dùng `wasAlreadyFulfilled` để phát thông báo kích hoạt đúng 1 lần.
   - `app/billing/checkout/page.tsx` chỉ đặt `setIsPaidSuccess(true)` khi `order.total_amount === 0 && order.status === "PAID"` và hỗ trợ `?orderId=...` để nạp lại đơn cũ phục vụ kiểm thử replay trên UI thật.
3. **`F11` — Khóa & bảo toàn bản nháp khi lưu logo/banner trực tiếp (`app/(dashboard)/my-store/page.tsx`):**
   - Thêm `if (savingRef.current) return;` ngay đầu `handleSelectLogo`, `handleDeleteLogo`, `handleSelectBanner`, `handleDeleteBanner` trước `setCustomization(...)`.
   - `persistDirectStoreUpdate` khóa `savingRef` + `isSaving`, cập nhật `lastHydratedKeyRef.current = storeCustomizationKey(saved)` khi thành công mà **không** xóa `hasUnsavedChanges`, và đặt `setHasUnsavedChanges(true)` + `setSaveError(...)` khi lỗi.
4. **Kiểm chứng Round 3 (`logs/`):**
   - `npm run test:local`: **77/77 PASS** (`logs/batch2-unit-tests-20261118.log`)
   - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`logs/batch2-tsc-20261118.log`)
   - `npm run build`: **PASS (58/58 routes)** (`logs/batch2-build-20261118.log`)
   - `node tests/integration/local-api-smoke.mjs`: **PASS** (`logs/batch2-api-smoke-20261118.log`)
   - Browser tests (4/4 PASS): `batch2-ui-settings-flow.py` (`logs/batch2-browser-flow-20261118.log`), `physical-order-flow.py` (`logs/batch2-physical-flow-20261118.log`), `rfq-physical-ui-flow.py` (`logs/batch2-rfq-physical-flow-20261118.log`), `operation-recovery-flow.py` (`logs/batch2-recovery-flow-20261118.log`).

---

## 7. Bổ sung Đợt 2 — Round 4 (2026-11-18)

1. **Đồng bộ hai kho dữ liệu thuê bao `SUBSCRIPTION` & `SUBSCRIPTIONS` (`lib/billing/billing-service.ts`, `lib/db/store.ts`):**
   - `BillingService` bổ sung 2 pure static helpers:
     - `resolveLatestActorSubscription(actorId, activeSub, subsList)`: chỉ xét bản khớp `actor_id`, so sánh `updated_at` để luôn chọn bản mới nhất (ưu tiên `activeSub` khi bằng timestamp).
     - `upsertSubscriptionInList(subsList, updatedSub)`: cập nhật hoặc thêm phần tử khớp `actor_id` bất biến.
   - `lib/db/store.ts` bổ sung `persistActorSubscription` (cập nhật đồng bộ cả `STORAGE_KEYS.SUBSCRIPTIONS`, `STORAGE_KEYS.SUBSCRIPTION` và `ACTIVE_CONTEXT.plan_code` khi trùng `actor_id`) và `mutateActiveActorSubscription` dùng chung cho `cancelSubscription`, `schedulePlanDowngrade`, `reactivateSubscription`.
   - Áp dụng `resolveLatestActorSubscription` / `persistActorSubscription` đồng nhất tại `confirmBillingOrder`, hydration khi mount, `switchContext`, và `storage` listener -> đảm bảo chuỗi **mua Add-on A → Hủy gia hạn / Hạ gói → mua Add-on B → F5** giữ nguyên `cancel_at_period_end` và `scheduled_downgrade_plan_id`.
2. **Kiểm chứng Round 4 (`logs/`):**
   - `npm run test:local`: **78/78 PASS** (`logs/batch2-unit-tests-20261118.log`)
   - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`logs/batch2-tsc-20261118.log`)
   - `npm run build`: **PASS (58/58 routes)** (`logs/batch2-build-20261118.log`)
   - `node tests/integration/local-api-smoke.mjs`: **PASS** (`logs/batch2-api-smoke-20261118.log`)
   - Browser tests (4/4 PASS): `batch2-ui-settings-flow.py` (`logs/batch2-browser-flow-20261118.log`), `physical-order-flow.py` (`logs/batch2-physical-flow-20261118.log`), `rfq-physical-ui-flow.py` (`logs/batch2-rfq-physical-flow-20261118.log`), `operation-recovery-flow.py` (`logs/batch2-recovery-flow-20261118.log`).
   - Backup fixture mới nhất: `data/fixture-backups/server-db-20261118-184042.json`. Server Hinex trên `127.0.0.1:3000` đã dừng (`PORT_3000_LISTEN_COUNT=0`).

---

## 8. Bổ sung Đợt 2 — Round 5 (2026-11-18)

1. **Fail-closed khi không tìm thấy thuê bao của `activeCtx.actor_id` (`lib/billing/billing-service.ts`, `lib/db/store.ts`):**
   - `BillingService.mutateActorSubscription(actorId, activeSub, subsList, transform)`: gọi `resolveLatestActorSubscription(actorId, activeSub, subsList)`; nếu `null`, ném lỗi `"Không tìm thấy thuê bao cho chủ thể " + actorId` (tuyệt đối không fallback sang thuê bao của tài khoản khác).
   - `lib/db/store.ts`: `mutateActiveActorSubscription` bỏ `|| latestSub`, gọi `BillingService.mutateActorSubscription(...)` rồi lưu qua `persistActorSubscription`; `switchContext` đồng bộ ghi `setStored(STORAGE_KEYS.SUBSCRIPTION, personalSub / orgSub)`.
2. **Hiển thị lỗi rõ ràng trên `/settings/billing` (`app/(dashboard)/settings/billing/page.tsx`):**
   - Bọc `try/catch` quanh `cancelSubscription()` và `reactivateSubscription()`, hiển thị `billingActionError` (`role="alert"`) và không đóng modal hủy nếu thao tác lỗi.
3. **Kiểm chứng Round 5 (`logs/`):**
   - `npm run test:local`: **79/79 PASS** (`logs/batch2-unit-tests-20261118.log`)
   - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`logs/batch2-tsc-20261118.log`)
   - `npm run build`: **PASS (58/58 routes)** (`logs/batch2-build-20261118.log`)
   - `node tests/integration/local-api-smoke.mjs`: **PASS** (`logs/batch2-api-smoke-20261118.log`)
   - Browser tests (4/4 PASS): `batch2-ui-settings-flow.py` (`logs/batch2-browser-flow-20261118.log`), `physical-order-flow.py` (`logs/batch2-physical-flow-20261118.log`), `rfq-physical-ui-flow.py` (`logs/batch2-rfq-physical-flow-20261118.log`), `operation-recovery-flow.py` (`logs/batch2-recovery-flow-20261118.log`).
   - Backup fixture mới nhất: `data/fixture-backups/server-db-20261118-190734.json`. Server Hinex trên `127.0.0.1:3000` đã dừng (`PORT_3000_LISTEN_COUNT=0`).
