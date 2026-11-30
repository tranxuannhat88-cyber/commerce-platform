# Hinex Local — Triển khai Đợt 3 (Chỉ Sửa 6 Hạng mục Logic)

- **Ngày:** 2026-11-18
- **Workspace:** `E:\Ai\code\hinex-local`
- **Mốc nền tảng:** Kế thừa **Đợt 2 — Round 5** (`79/79` unit tests PASS).
- **Phạm vi:** Chỉ triển khai **Phần 1 (6 hạng mục sửa lỗi logic)** theo `docs/specification-batch3-logic-fixes.md`; toàn bộ Phần 2 giữ nguyên trạng thái **"Đề xuất — chưa triển khai"**.

---

## 1. Giữ Add-on khi nâng cấp / đổi `BASE_PLAN` (`lib/billing/billing-service.ts`)
- Trong `BillingService.processPaymentWebhook`, khi xác nhận đơn `NEW_SUBSCRIPTION` / `PLAN_CHANGE` trên `matchingSubscription` có sẵn cùng `actor_id`: thay item `BASE_PLAN` mới nhưng giữ nguyên toàn bộ các item `ADDON` hiện có (`effective_from` và metadata cũ), chống cộng trùng theo item ID và không chạm thuê bao của `actor_id` khác.
- Unit test: `tests/unit/billing-addon-idempotency.test.mts` (7/7 PASS).

## 2. Usage & Định mức đúng tháng lịch, đúng cửa hàng và bỏ số cứng (`lib/billing/usage-calculator.ts`, `app/(dashboard)/settings/billing/page.tsx`)
- Tạo pure helper `computeBillingUsageMetrics`:
  - `transactionsUsed`: lọc đơn thuộc đúng `store_id`/`organization_id` đang chọn ở trạng thái `["CONFIRMED", "PREPARING", "DELIVERING", "COMPLETED"]` trong phạm vi **tháng lịch hiện tại** (`[00:00:00.000 ngày 01, 23:59:59.999 ngày cuối tháng]`), không dùng `current_period_start` của gói năm.
  - `productsUsed`: đếm `offers` `ACTIVE` thuộc đúng cửa hàng/tổ chức đang chọn.
  - `teamMembersCount`: đếm từ `organizationMembers` khớp `organization.id` (cá nhân = `1`).
  - `storageBytesUsed`: trả `null` khi chưa có nguồn đo thực tế.
- Trên `/settings/billing`: hiển thị rõ nhãn `"Kỳ thống kê: Tháng MM/YYYY (01/MM – DD/MM — Tháng lịch, chỉ hiển thị tham khảo)"`, hiển thị `"Chưa xác định"` cho dung lượng thiếu nguồn đo, bỏ `12.4 GB` / `0.8 GB` / số `3` cứng, và không chặn đơn hay thu phí vượt gói.
- Unit test: `tests/unit/billing-usage-calculator.test.mts` (2/2 PASS).

## 3. Bỏ nhân sự mẫu & vô hiệu hóa nút chưa hỗ trợ (`app/(dashboard)/settings/page.tsx`)
- Xóa mảng `teamMembers` gán cứng 3 người mẫu (`Trần Xuân Nhật`, `Trần Thị Mai`, `Lê Hoàng Long`); đọc danh sách thực từ `organizationMembers` khớp `organization.id`.
- Đặt `disabled` cho nút `+ Mời Thành Viên` kèm chú thích `"Tính năng mời thành viên chưa hỗ trợ"`.

## 4. Bỏ tự bịa PDF mẫu `example.com` khi tạo RFQ (`app/(dashboard)/buy/requests/page.tsx`)
- Bỏ `Ban-ve-ky-thuat-yeu-cau.pdf` / `https://example.com/drawings/sample.pdf`; gửi `attachments: []` khi chưa có tệp đính kèm thật.

## 5. Loại bỏ Giá vốn giả `0.5` & giữ dấu `"chưa khai báo"` tới `/finance`
- `app/(dashboard)/sell/offers/page.tsx`: xóa toàn bộ 5 chỗ tự gán `cost_price: ... * 0.5`.
- `lib/server/order-engine.ts`: thêm pure helper `resolveCanonicalCostPrice(products, offerType, storeId, productId, productVariantId)` chỉ đọc từ `canonicalVariant.cost_price` / `canonicalProduct.cost_price` (không fallback về `offer.cost_price`), phân biệt `cost_price === 0` (`cost_price_declared: true`) với chưa khai báo (`cost_price: 0`, `cost_price_declared: false`).
- `lib/server/order-commands.ts` (`createOfferOrder`), `lib/server/rfq-commands.ts` (`acceptRfqQuotation`), `types/index.ts` (`OrderItem.cost_price_declared?`): chụp `cost_price` và `cost_price_declared` cho đơn mới, không sửa đơn lịch sử.
- `lib/finance/financial-metrics.ts` (`computeFinancialMetrics`) & `app/(dashboard)/finance/page.tsx`: bổ sung `missingCostOrdersCount`, `undeclaredCostLinesCount`, `hasUndeclaredCost` và hiển thị cảnh báo `"Chưa đủ dữ liệu giá vốn"` trên các thẻ COGS / Lãi Gộp / Lợi Nhuận Ước Tính khi `hasUndeclaredCost === true`.
- Unit test: `tests/unit/financial-metrics.test.mts` (4/4 PASS).

## 6. Đồng bộ & trạng thái Tài khoản Thanh toán (`M03`)
- `lib/server/store-sync-commands.ts`: tách pure transactional command `syncStoreWithPaymentAccounts`:
  - Giữ nguyên `db.paymentAccounts` khi `body.paymentAccounts === undefined`.
  - Từ chối `403 PAYMENT_ACCOUNT_FORBIDDEN` nếu có tài khoản ngoài chủ thể cửa hàng; từ chối `400 PAYMENT_ACCOUNTS_EXPLICIT_CLEAR_REQUIRED` nếu gửi `[]` mà thiếu `replace_payment_accounts: true`.
  - Thay thế chỉ các tài khoản thuộc chủ thể cửa hàng, tự chọn mặc định nếu còn tài khoản hoặc xóa sạch `default_payment_account_id` và STK trên `store.payment_settings` khi xóa hết trong cùng transaction.
- `app/api/sync/store/route.ts`: gọi `syncStoreWithPaymentAccounts` trong `ServerDbManager.runTransaction`.
- `lib/db/sync-bridge.ts` (`saveStoreToServer`), `lib/db/store.ts` (`persistPaymentAccountsChange`, `addPaymentAccount`, `updatePaymentAccount`, `deletePaymentAccount`, `setDefaultPaymentAccount`), `app/(dashboard)/store-settings/page.tsx`, `app/(dashboard)/sell/offers/page.tsx`:
  - Khởi tạo mặc định `"UNVERIFIED"` (bỏ gán cứng `"VERIFIED"`).
  - Chuyển sang `async` chờ server xác nhận trước khi cập nhật state/`localStorage`, fail-loud khi server lỗi, `updateStore` không gửi `paymentAccounts` (`undefined`), và cho phép xóa cả STK cuối cùng có chủ đích.
- Unit test: `tests/unit/payment-accounts-sync.test.mts` (2/2 PASS).

---

## Kiểm chứng tổng thể Đợt 3 (`logs/`)
- `npm run test:local`: **86/86 PASS** (`logs/batch3-unit-tests-20261118.log`)
- `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`logs/batch3-tsc-20261118.log`)
- `npm run build`: **PASS (58/58 routes)** (`logs/batch3-build-20261118.log`)
- `node tests/integration/local-api-smoke.mjs`: **PASS** (`logs/batch3-api-smoke-20261118.log`)
- Browser tests (5/5 PASS):
  - `tests/browser/batch3-logic-fixes-flow.py` (`logs/batch3-browser-flow-20261118.log`)
  - `tests/browser/batch2-ui-settings-flow.py` (`logs/batch3-batch2-browser-flow-20261118.log`)
  - `tests/browser/physical-order-flow.py` (`logs/batch3-physical-flow-20261118.log`)
  - `tests/browser/rfq-physical-ui-flow.py` (`logs/batch3-rfq-physical-flow-20261118.log`)
  - `tests/browser/operation-recovery-flow.py` (`logs/batch3-recovery-flow-20261118.log`)
- Backup fixture mới nhất: `data/fixture-backups/server-db-20261118-234947.json`. Server Hinex trên `127.0.0.1:3000` đã dừng (`PORT_3000_LISTEN_COUNT=0`).

---

## Bổ sung Đợt 3 — Round 2 (2026-11-19)

1. **Hợp nhất sửa tài khoản ngân hàng & đặt mặc định thành 1 lần lưu (`lib/db/store.ts`, `app/(dashboard)/sell/offers/page.tsx`):**
   - `lib/db/store.ts` (`addPaymentAccount`, `updatePaymentAccount`, `deletePaymentAccount`, `setDefaultPaymentAccount`): đọc `STORAGE_KEYS.PAYMENT_ACCOUNTS` và `STORAGE_KEYS.STORE` mới nhất qua `getStored(...)` thay vì closure React cũ; `updatePaymentAccount` tự đồng bộ `is_default` trên toàn danh sách và gọi `applyDefaultAccountToStore` + `persistPaymentAccountsChange` đúng 1 lần.
   - `app/(dashboard)/sell/offers/page.tsx` (`handleSaveBankAccountForm`): bỏ các lệnh gọi `setDefaultPaymentAccount` thừa sau `updatePaymentAccount`/`addPaymentAccount` và gán `actor_id: store.organization_id || store.owner_actor_id || "personal_actor"` khi thêm mới.
2. **Dịch vụ / Sản phẩm số giữ trạng thái chưa khai báo giá vốn (`lib/server/order-engine.ts`):**
   - `resolveCanonicalCostPrice`: khi `offerType !== "PRODUCT"`, trả `{ cost_price: 0, cost_price_declared: false }` để `/finance` giữ cảnh báo `"Chưa đủ dữ liệu giá vốn"` thay vì báo đủ dữ liệu sai.
3. **Kiểm chứng Round 2 (`logs/`):**
   - `npm run test:local`: **86/86 PASS** (`logs/batch3-unit-tests-20261118.log`)
   - `npx tsc --noEmit --pretty false --diagnostics`: **PASS (0 errors)** (`logs/batch3-tsc-20261118.log`)
   - `npm run build`: **PASS (58/58 routes)** (`logs/batch3-build-20261118.log`)
   - `node tests/integration/local-api-smoke.mjs`: **PASS** (`logs/batch3-api-smoke-20261118.log`)
   - Browser tests (5/5 PASS): `batch3-logic-fixes-flow.py` gồm cả ca `/sell/offers` sửa STK + đặt mặc định chỉ gửi 1 `POST /api/sync/store` + F5 & `/finance` đơn `SERVICE` (`logs/batch3-browser-flow-20261118.log`), `batch2-ui-settings-flow.py` (`logs/batch3-batch2-browser-flow-20261118.log`), `physical-order-flow.py` (`logs/batch3-physical-flow-20261118.log`), `rfq-physical-ui-flow.py` (`logs/batch3-rfq-physical-flow-20261118.log`), `operation-recovery-flow.py` (`logs/batch3-recovery-flow-20261118.log`).
   - Backup fixture mới nhất: `data/fixture-backups/server-db-20261119-001216.json`. Server Hinex trên `127.0.0.1:3000` đã dừng (`PORT_3000_LISTEN_COUNT=0`).
