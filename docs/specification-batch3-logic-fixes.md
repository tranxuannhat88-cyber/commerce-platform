# Bản Đặc tả Cuối & Tiêu chí Kiểm thử — Đợt 3 (Chỉ Sửa Logic) + Đề xuất Bổ sung Tính năng

- **Ngày chốt tài liệu:** 2026-11-18
- **Workspace mục tiêu:** `E:\Ai\code\hinex-local` (kế thừa **Đợt 2 — Round 5**, `79/79` unit tests PASS)
- **Nguyên tắc phạm vi:**
  - **Phần 1 (Đợt 3 — Triển khai ngay):** Chỉ sửa **6 hạng mục lỗi logic / sai lệch dữ liệu**, tuyệt đối không bổ sung tính năng UI mới và không thay đổi quy tắc kinh doanh chưa được chốt.
  - **Phần 2 (Đề xuất cho Trưởng nhóm):** Toàn bộ hạng mục ở trạng thái **"Đề xuất — chưa triển khai"**.

---

## Phần 1 — Đặc tả Sửa Logic & Tiêu chí Kiểm thử (Đợt 3)

### 1. Giữ Add-on khi nâng cấp / đổi gói nền (`BillingService`)
- **Phạm vi file:** `lib/billing/billing-service.ts` (`processPaymentWebhook`), `tests/unit/billing-addon-idempotency.test.mts`.
- **Đặc tả logic:**
  - Khi xác nhận đơn đổi/nâng gói nền (`NEW_SUBSCRIPTION` / `PLAN_CHANGE`) cho đúng `order.actor_id` đang có `matchingSubscription`:
    - Chỉ thay thế item `BASE_PLAN` theo gói mới và cập nhật chu kỳ/gói nền của thuê bao đó.
    - Giữ lại toàn bộ các item `ADDON` hiện có trên `matchingSubscription.items`, chống cộng trùng theo item ID, và **giữ nguyên** toàn bộ thông tin thời hạn (`effective_from`, metadata…) đã lưu trên các Add-on cũ.
  - **Ràng buộc:** Không tự ý đặt quy tắc chu kỳ mới cho `USAGE_PACK` (không tự gia hạn, không tự cộng dồn hay tự xóa quyền lợi `USAGE_PACK` khi đổi gói — giữ nguyên hiện trạng dữ liệu Add-on đã lưu; quy tắc chuyển/hết hạn `USAGE_PACK` để ở Phần 2).
- **Tiêu chí kiểm thử:**
  1. Thuê bao đang có gói `STARTER` + Add-on `PROD_100` (`effective_from` gốc) -> thanh toán nâng cấp lên `PRO` -> `updatedSubscription.plan_code === "PRO"`, item `BASE_PLAN` là `PRO`, Add-on `PROD_100` vẫn tồn tại đúng 1 lần với nguyên `effective_from` ban đầu.
  2. Replay lại đơn nâng cấp `PRO` không làm nhân đôi `BASE_PLAN` hoặc `ADDON`.
  3. Không ghi đè hoặc đụng sang thuê bao của `actor_id` khác.

---

### 2. Usage & Định mức đúng phạm vi, khoảng thời gian và dữ liệu thực (`M02` + `F01`)
- **Phạm vi file:** `app/(dashboard)/settings/billing/page.tsx` (và helper tính usage thuần tương ứng nếu tách để unit test).
- **Đặc tả logic:**
  - **`transactions_used` (đối chiếu với `transactions_monthly`):**
    - Đếm các đơn hàng thuộc đúng `organization_id` / `store_id` đang mở ở các trạng thái xử lý `["CONFIRMED", "PREPARING", "DELIVERING", "COMPLETED"]` (bổ sung `"DELIVERING"`).
    - **Khoảng thời gian thống kê:** Lọc trong đúng phạm vi **1 tháng lịch hiện tại** (`[00:00:00.000 ngày 01 tháng hiện tại, 23:59:59.999 ngày cuối tháng hiện tại]`), **không** lọc từ `current_period_start` của gói trả theo năm (tránh gom giao dịch cả 12 tháng đem so với hạn mức 1 tháng).
    - **Nhãn hiển thị bắt buộc:** Giao diện `/settings/billing` phải hiển thị rõ khoảng thời gian thống kê cụ thể (ví dụ: `"Kỳ thống kê: Tháng MM/YYYY (01/MM – DD/MM — Tháng lịch, chỉ hiển thị tham khảo)"`).
    - **Ràng buộc an toàn:** **Tuyệt đối chưa dùng quy tắc tháng lịch này để tự động thu phí vượt gói hay chặn tạo/xác nhận đơn hàng hoặc khóa hạn mức.** Câu hỏi *"tháng lịch hay tháng trượt tính từ ngày kích hoạt"* giữ trong Phần 2 để Trưởng nhóm quyết định.
  - **`products_used`:** Chỉ đếm `offers` `ACTIVE` thuộc đúng `store_id` / `organization_id` đang chọn (thay vì đếm toàn bộ không phân biệt cửa hàng).
  - **Thành viên & Dung lượng (bỏ số cứng `3`/`1` và `12.4 GB`/`0.8 GB`):**
    - `teamMembersCount`: với ngữ cảnh tổ chức, đếm số thành viên thực trong `organizationMembers` khớp `organization.id`; với cá nhân, bằng `1`.
    - `storage_bytes_used`: khi chưa có nguồn dữ liệu thực tế đủ tin cậy theo từng tổ chức trên hệ thống, hiển thị rõ **`"Chưa xác định"`** (trạng thái chưa có dữ liệu đo thực), **tuyệt đối không** thay bằng số `0` rồi trình bày như `0 GB` thực tế.
- **Tiêu chí kiểm thử:**
  1. Unit test kiểm tra thuê bao `ANNUAL` có đơn từ tháng trước, đơn `DELIVERING` trong tháng hiện tại và đơn của store khác -> `transactions_used` chỉ tính các đơn thuộc đúng store trong tháng lịch hiện tại (bao gồm `DELIVERING`).
  2. UI `/settings/billing` hiển thị đúng khoảng ngày thống kê (`DD/MM – DD/MM`) và nhãn tháng lịch; khi vượt số `transactions_monthly`, hệ thống không thu phí thêm và không chặn thao tác đơn hàng.
  3. UI `/settings/billing` không còn hiển thị `12.4 GB` / `0.8 GB` hoặc số `3` cứng; hiển thị `"Chưa xác định"` cho dung lượng khi thiếu nguồn đo thực và khớp số `organizationMembers` của tổ chức đang chọn.

---

### 3. Bỏ nhân sự mẫu & vô hiệu hóa nút chưa hỗ trợ (`/settings` — phần logic dữ liệu `F01`)
- **Phạm vi file:** `app/(dashboard)/settings/page.tsx`.
- **Đặc tả logic:**
  - Loại bỏ mảng `teamMembers` gán cứng 3 người mẫu (`Trần Xuân Nhật`, `Trần Thị Mai`, `Lê Hoàng Long`); lấy danh sách thành viên thực từ `organizationMembers` khớp `organization.id` trong `useCommerceStore()`.
  - Nút `+ Mời Thành Viên` đặt trạng thái `disabled` kèm chú thích rõ `"Tính năng mời thành viên chưa hỗ trợ"` thay vì để nút bấm chết không phản hồi.
- **Tiêu chí kiểm thử:**
  1. Vào `/settings` ở chế độ tổ chức: không còn 3 tên mẫu giả; danh sách và bộ đếm khớp đúng `organizationMembers` của tổ chức đang chọn.
  2. Nút `+ Mời Thành Viên` bị vô hiệu hóa (`disabled`) và hiển thị chú thích chưa hỗ trợ.

---

### 4. Bỏ tự bịa file PDF mẫu `example.com` khi tạo RFQ (`M04`)
- **Phạm vi file:** `app/(dashboard)/buy/requests/page.tsx`.
- **Đặc tả logic:**
  - Trong `handleCreateSubmit`, bỏ mảng `attachments` gán sẵn `Ban-ve-ky-thuat-yeu-cau.pdf` trỏ tới `https://example.com/drawings/sample.pdf`; khi chưa có tệp đính kèm thật, truyền `attachments: []`.
- **Tiêu chí kiểm thử:**
  1. Tạo RFQ mới qua `/buy/requests` -> payload gửi tới `POST /api/rfq/requests` và bản ghi lưu trong `server-db.json` có `attachments` rỗng `[]`, không chứa `example.com` hay `sample.pdf`.

---

### 5. Loại bỏ Giá vốn giả `0.5` & giữ dấu `"chưa khai báo"` tới tận báo cáo (`M06`)
- **Phạm vi file:** `app/(dashboard)/sell/offers/page.tsx`, `lib/server/order-commands.ts`, `lib/server/rfq-commands.ts`, `lib/finance/financial-metrics.ts`, `app/(dashboard)/finance/page.tsx`, `types/index.ts`.
- **Đặc tả logic:**
  - **Không** gán cứng `cost_price = price * 0.5` khi tạo/sửa Offer trong `sell/offers/page.tsx`.
  - **Không dùng fallback ngược về `offerVariant.cost_price` hay `offerItem.cost_price`** trong `order-commands.ts` / `rfq-commands.ts` (tránh kéo lại giá vốn giả 50% từ dữ liệu Offer cũ).
  - Với hàng vật lý (`PRODUCT`) khi tạo đơn mới (`createOfferOrder`, `acceptRfqQuotation`):
    - Chỉ đọc giá vốn từ `canonicalVariant.cost_price` (nếu có biến thể) hoặc `canonicalProduct.cost_price` (nếu sản phẩm đơn) thuộc đúng cửa hàng.
    - **Phân biệt rõ giá vốn hợp lệ bằng `0` với `"chưa khai báo"`:**
      - Nếu `typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0` (bao gồm **`rawCost === 0`**): chụp `cost_price: rawCost` và gắn dấu đã khai báo (`cost_price_declared: true` trên dòng đơn mới).
      - Nếu `rawCost === undefined || rawCost === null`: gắn dấu **chưa khai báo** (`cost_price_declared: false`, không gán ngầm `price * 0.5` và không trình bày như giá vốn `0` hợp lệ).
  - **Bảo toàn lịch sử & hiển thị báo cáo `/finance`:**
    - **Không** tự tính lại hoặc sửa dữ liệu các đơn hàng lịch sử đã tạo trước bản sửa; các dòng đơn chưa từng có xác nhận khai báo giá vốn (`cost_price_declared !== true`) hoặc có `cost_price_declared === false` (kể cả đơn cũ chỉ mang giá vốn giả hoặc `0` do RFQ cũ) được xem là **chưa rõ / chưa khai báo giá vốn chuẩn**.
    - Giữ dấu `"chưa khai báo"` xuyên suốt vào `computeFinancialMetrics` (`missingCostOrdersCount`, `undeclaredCostLinesCount`, `hasUndeclaredCost`) và hiển thị rõ ràng trên các thẻ **Giá Vốn (COGS)**, **Lãi Gộp (Gross)**, **Lợi Nhuận Ước Tính** ở `/finance`: khi `hasUndeclaredCost === true`, hiển thị cảnh báo/nhãn `"Chưa đủ dữ liệu giá vốn"` (nêu rõ số đơn chưa khai báo), **không trình bày COGS/Lãi gộp như đã đủ dữ liệu** và **không mặc nhiên coi giá vốn giả cũ là chính xác**.
- **Tiêu chí kiểm thử:**
  1. Sản phẩm chuẩn có `cost_price: 0` (hợp lệ) -> tạo đơn chụp `cost_price === 0` và `cost_price_declared === true`; `/finance` tính COGS `0đ` với trạng thái đủ dữ liệu.
  2. Sản phẩm chuẩn không có `cost_price` (`undefined`), kể cả khi Offer cũ chứa `cost_price: 50000` (giả 50%) -> tạo đơn mới không lấy `50000` từ Offer, chụp `cost_price_declared === false`; `/finance` báo `"Chưa đủ dữ liệu giá vốn"` (1 đơn chưa khai báo) thay vì trình bày lợi nhuận như đã đủ dữ liệu.
  3. Tạo/sửa Offer trên UI `/sell/offers` không tự sinh `cost_price = price * 0.5`.
  4. Đơn hàng lịch sử đã có trước khi sửa không bị ghi đè hay tính lại.

---

### 6. Đồng bộ & trạng thái Tài khoản Thanh toán (`M03`)
- **Phạm vi file:** `lib/db/store.ts` (`addPaymentAccount`, `updatePaymentAccount`, `deletePaymentAccount`, `setDefaultPaymentAccount`), `app/api/sync/store/route.ts`, `app/(dashboard)/store-settings/page.tsx`, `app/(dashboard)/sell/offers/page.tsx`.
- **Đặc tả logic:**
  - **Bỏ tự gán `verification_status: "VERIFIED"`** trong `addPaymentAccount` -> khởi tạo mặc định `"UNVERIFIED"`.
  - **Chờ xác nhận server & fail-loud:** Chuyển `addPaymentAccount`, `updatePaymentAccount`, `deletePaymentAccount`, `setDefaultPaymentAccount` sang `async`, gọi `SyncBridgeService.saveStoreToServer(...)` và **chờ server xác nhận** trước khi cập nhật state/`localStorage`; các caller UI bắt lỗi rõ ràng khi server từ chối/thất bại.
  - **Quy tắc đồng bộ trên `POST /api/sync/store`:**
    1. **Không gửi `paymentAccounts` (`body.paymentAccounts === undefined`)**: **giữ nguyên** toàn bộ `db.paymentAccounts` hiện có trên server.
    2. Chỉ khi gửi `paymentAccounts` (mảng): kiểm tra chặt mọi phần tử phải thuộc đúng chủ thể của cửa hàng (`actor_id === existing.owner_actor_id || actor_id === existing.organization_id`, vi phạm trả `403 PAYMENT_ACCOUNT_FORBIDDEN`), và **tuyệt đối không chạm** tài khoản của chủ thể khác trong `db.paymentAccounts`.
    3. **Xóa hết có chủ đích:** Nếu `paymentAccounts` là mảng rỗng `[]`, chỉ được phép xóa toàn bộ tài khoản của chủ thể khi request gửi kèm cờ có chủ đích (ví dụ `replace_payment_accounts: true` — chỉ gửi từ thao tác quản lý STK trong `store.ts`; mọi request gửi `paymentAccounts: []` không kèm cờ chủ đích phải bị từ chối hoặc không xóa dữ liệu).
    4. **Cập nhật tài khoản mặc định trong cùng transaction (`ServerDbManager.runTransaction`):** Đảm bảo danh sách STK của chủ thể sau khi thêm/sửa/xóa/đổi mặc định có tối đa `1` tài khoản `is_default: true` (nếu còn STK mà chưa có mặc định, tự chọn STK đầu tiên làm mặc định; nếu không còn STK nào, xóa sạch `default_payment_account_id` và thông tin STK ngân hàng mặc định trên `store.payment_settings` / `store.advanced_payment_settings` ngay trong cùng một transaction).
- **Tiêu chí kiểm thử:**
  1. `POST /api/sync/store` không truyền `paymentAccounts` -> giữ nguyên danh sách STK trên server.
  2. `POST /api/sync/store` truyền `paymentAccounts: []` không kèm cờ có chủ đích -> không xóa STK hiện có; khi `deletePaymentAccount` xóa hết có chủ đích, chỉ STK của đúng chủ thể bị xóa, `default_payment_account_id` và STK trên `store` được dọn sạch trong cùng transaction, STK của actor khác vẫn nguyên vẹn.
  3. Thêm STK mới -> `verification_status === "UNVERIFIED"`; server trả 500 thì client không lưu giả STK đó.
  4. Có 2 STK (A mặc định, B phụ) -> xóa A -> trong cùng transaction B thành mặc định và `store.payment_settings` + `default_payment_account_id` trỏ sang B; F5 reload giữ nguyên B, A không quay lại.

---

## Phần 2 — Bản Đề Xuất Bổ Sung Tính Năng (Bàn với Trưởng nhóm)

> **Trạng thái chung của toàn bộ Phần 2:** **Đề xuất — chưa triển khai** (không nằm trong Đợt 3).

| STT | Hạng mục đề xuất | Trạng thái | Hiện trạng sau Đợt 3 | Nội dung cần Trưởng nhóm duyệt & phạm vi phát triển |
| --- | --- | --- | --- | --- |
| 1 | **Quy tắc chu kỳ `USAGE_PACK` & kỳ tính hạn mức tháng (`Billing`)** | Đề xuất — chưa triển khai | Đợt 3 giữ nguyên Add-on cũ khi đổi `BASE_PLAN`; usage tạm hiển thị nhãn tháng lịch và không tự thu phí/chặn. | Chốt quy tắc `USAGE_PACK` (chuyển kỳ sau, hết hạn cuối kỳ hay reset khi đổi gói) và chốt kỳ hạn mức tháng (**tháng lịch dương** hay **tháng trượt từ ngày kích hoạt**) làm căn cứ thu phí/chặn hạn mức. |
| 2 | **`F01` — Luồng Mời & Quản lý Thành viên Tổ chức** (`/settings`) | Đề xuất — chưa triển khai | Đọc danh sách từ `organizationMembers`; nút `+ Mời Thành Viên` đang `disabled`. | Thiết kế modal mời qua SĐT/Email, gán/đổi vai trò (`ADMIN`/`SALES`/`WAREHOUSE`), API lưu & chấp nhận lời mời, áp dụng giới hạn `users_limit`. |
| 3 | **`F13-UI` — Chứng từ Hóa đơn Chi tiết & UI Hạ gói** (`/settings/billing`) | Đề xuất — chưa triển khai | Nút `INV-...` vẫn bật `alert(...)`; `schedulePlanDowngrade` có ở `store.ts` nhưng chưa có nút/modal UI. | Modal/trang xem & in chi tiết `BillingInvoice`; modal chọn gói hạ ở cuối kỳ và quy tắc xử lý Add-on khi hạ gói. |
| 4 | **Lưu Billing (`subscriptions`, `billingOrders`, `billingInvoices`) trên Server DB** | Đề xuất — chưa triển khai | Dữ liệu Billing đang lưu trên `localStorage` của trình duyệt (tách biệt với `paymentAccounts` đã có đồng bộ server). | Bổ sung schema & API server-side atomic cho thuê bao, đơn billing và hóa đơn để không phụ thuộc `localStorage` một trình duyệt. |
| 5 | **Tích hợp Cổng Thanh toán & Webhook Ngân hàng thật** | Đề xuất — chưa triển khai | Thanh toán gói/mẫu đang dùng nút mô phỏng Webhook checkout & `/api/templates/purchase` nội bộ local. | Kết nối VietQR/PSP thật và Webhook xác thực chữ ký ngân hàng trước khi kích hoạt gói/Add-on. |
| 6 | **Tích hợp Xác minh Tài khoản Ngân hàng thật (`M03` mở rộng)** | Đề xuất — chưa triển khai | Đợt 3 khởi tạo STK mới ở trạng thái `"UNVERIFIED"` và đã có đồng bộ server `db.paymentAccounts`. | Kết nối API tra cứu/xác minh STK (Napas hoặc chuyển khoản định danh) để nâng trạng thái sang `"VERIFIED"`. |
| 7 | **`M04-UI` — Upload Tệp đính kèm thật trong form tạo RFQ** (`/buy/requests`) | Đề xuất — chưa triển khai | Đợt 3 bỏ PDF mẫu `example.com`, để `attachments: []` khi không có file. | Thêm bộ chọn & tải file (PDF/ảnh/bản vẽ) qua `/api/media/*`, đồng thời cập nhật thống kê dung lượng thực của tổ chức (để bỏ nhãn `"Chưa xác định"`). |
| 8 | **`M06-UI` — Nhập Giá vốn & Quy tắc Giá vốn trên `/inventory`** | Đề xuất — chưa triển khai | Schema có `cost_price`, đơn mới đọc từ kho chuẩn và báo thiếu dữ liệu nếu chưa khai báo. | Bổ sung ô nhập `cost_price` khi tạo/sửa sản phẩm, biến thể hoặc nhập kho; chốt phương pháp giá vốn cố định hay bình quân gia quyền. |
| 9 | **Hạ tầng Production (`QD-35/41` & `M05`) + Tùy chọn Blockchain (`M01`)** | Đề xuất — chưa triển khai | Local-auth, file JSON đơn tiến trình, mock upload, Review hash `Math.random()`, Blockchain hash mô phỏng. | **Bắt buộc cho Production:** Auth/session server thật, DB ACID & Object Storage (R2/S3), chữ ký chống giả mạo Review Hash (`M05`). **Tùy chọn cần Trưởng nhóm duyệt:** Neo Blockchain thật (`M01`) hoặc gỡ bỏ phần hiển thị on-chain giả lập (không mặc định bắt buộc cho Production). |
