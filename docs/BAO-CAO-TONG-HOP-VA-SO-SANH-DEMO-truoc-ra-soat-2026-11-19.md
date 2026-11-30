# Báo Cáo Tổng Hợp Đã Sửa, Đề Xuất Tính Năng & Hướng Dẫn Demo So Sánh (Hinex Local)

- **Ngày lập:** 2026-11-19
- **Phạm vi thực hiện:** Workspace local `E:\Ai\code\hinex-local` (kế thừa và bảo toàn nguyên trạng 100% mã nguồn tham chiếu `ma-nguon` trên Drive).
- **Trạng thái kiểm chứng gần nhất (Đợt 3 — Round 2):**
  - Unit tests (`npm run test:local`): **86/86 PASS** (`logs/batch3-unit-tests-20261118.log`)
  - TypeScript (`npx tsc --noEmit --pretty false --diagnostics`): **PASS — 0 errors** (`logs/batch3-tsc-20261118.log`)
  - Production build (`npm run build`): **PASS — 58/58 routes** (`logs/batch3-build-20261118.log`)
  - HTTP API Smoke (`node tests/integration/local-api-smoke.mjs`): **PASS** (`logs/batch3-api-smoke-20261118.log`)
  - Browser Regression Playwright (**5/5 PASS**): `batch3-logic-fixes-flow.py`, `batch2-ui-settings-flow.py`, `physical-order-flow.py`, `rfq-physical-ui-flow.py`, `operation-recovery-flow.py`
- **Giới hạn hiện tại (minh bạch khi báo cáo):** Toàn bộ kết quả mới xác nhận trên **môi trường local một tiến trình (`server-db.json`)**. Hệ thống **chưa** sẵn sàng deploy Production do còn thiếu hạ tầng Auth/Session thật, Database ACID & Object Storage thật, và cổng thanh toán/xác minh ngân hàng thật (xem Phần III).

---

## Phần I — Tóm tắt Những gì Đã làm được (Tiền Đợt 1 + Đợt 1 + Đợt 2 + Đợt 3)

1. **Nền tảng Giao dịch, Đơn hàng, Kho & RFQ (`F02`, `F03`, `F04`, `F07`, `F08`, `F09`, `F10`):**
   - Loại bỏ cơ chế sync 3 giây ghi đè ngược thao tác người bán; chuyển các thao tác cốt lõi (tạo đơn, chuyển trạng thái `NEW -> CONFIRMED -> PREPARING -> DELIVERING/COMPLETED`, hủy đơn, nhập kho, Test Pay, báo giá & chấp nhận RFQ, ghi nhận chi phí) qua API server nguyên tử (`AtomicJsonStore`), có `revision` và `client_operation_id` chống lặp/trôi thao tác khi rớt mạng.
   - Quy chuẩn giữ chỗ & xuất kho theo đúng sản phẩm/biến thể chuẩn từ `/inventory`; chặn mua 409 khi sản phẩm ở trạng thái `DRAFT` / `HIDDEN` / `DISCONTINUED` / `ARCHIVED`; chiếu tồn kho fail-closed ra trang khách mua (`Offer`).
   - Hoàn thiện đối soát công nợ khi hủy đơn đã thanh toán (`reconciliationAmount`), logic Freeship nhất quán và báo phí vận chuyển (`QUOTE_LATER`).
   - Khóa form (`<fieldset disabled={isSaving}>` + `savingRef`) và báo lỗi rõ ràng (`role="alert"`) trên `/store-settings` khi mạng chậm hoặc lỗi máy chủ.

2. **Đợt 2 — Giao diện Offer, Cài đặt Công khai, Giao diện Cửa hàng & Billing (`F12`, `F05`, `F11`, `F06`, `F13`):**
   - **`F12`:** Tách mutation bất biến cho biến thể/thư viện ảnh/tệp đính kèm Offer, sinh ID ngoài `setState` updater -> bấm `+ Thêm phiên bản` 1 lần chỉ thêm đúng 1 dòng.
   - **`F05`:** Chuyển lưu cài đặt công khai & chính sách trên `/store/public-settings` sang bất đồng bộ chờ server xác nhận, giữ bản nháp qua polling và Reload.
   - **`F11`:** Kiểm tra quyền dùng mẫu giao diện trả phí trên server (`/api/templates/apply`, `/api/sync/store`), lưu hợp nhất mẫu + màu sắc + phần hiển thị trong `/my-store`, và khóa/bảo toàn bản nháp khi thao tác logo/banner trực tiếp.
   - **`F06` & `F13`:** Xác nhận Webhook kích hoạt gói & chuyển màn thành công; mua Add-on giữ nguyên gói nền, chu kỳ và lịch hủy/hạ gói; idempotent khi xác nhận lại đơn cũ; cô lập theo đúng `actor_id`; xử lý đơn `0đ` (`FREEPRO`); đồng bộ hai kho `SUBSCRIPTION` & `SUBSCRIPTIONS` và fail-closed khi thiếu thuê bao của chủ thể đang chọn.

3. **Đợt 3 — Sửa 6 Nhóm Logic & Dữ liệu Giả (Không thêm tính năng mới):**
   - Giữ toàn bộ `ADDON` đã mua cùng thông tin thời hạn gốc khi nâng cấp/đổi `BASE_PLAN` (chưa tự đặt quy tắc mới cho `USAGE_PACK`).
   - Tính thống kê giao dịch trên `/settings/billing` theo đúng **tháng lịch hiện tại** và cửa hàng/tổ chức đang chọn (gồm cả `DELIVERING`), gắn nhãn tham khảo rõ ràng (chưa dùng để chặn đơn hay thu phí); bỏ số cứng `12.4 GB` / `0.8 GB` / `3` -> đếm thành viên thật và hiển thị `"Chưa xác định"` cho dung lượng chưa có nguồn đo thực.
   - Tại `/settings`: bỏ 3 nhân sự mẫu cứng, đọc từ `organizationMembers`, và đặt `disabled` nút `+ Mời Thành Viên` kèm chú thích chưa hỗ trợ.
   - Tại `/buy/requests`: bỏ tự động gắn PDF mẫu `https://example.com/drawings/sample.pdf` khi tạo RFQ (`attachments: []`).
   - Loại bỏ toàn bộ giá vốn giả `0.5 * price`; hàng vật lý chỉ đọc giá vốn từ sản phẩm/biến thể chuẩn đúng cửa hàng; phân biệt rạch ròi **`cost_price === 0` hợp lệ** với **chưa khai báo** (`cost_price_declared: false`, gồm cả dịch vụ/sản phẩm số), giữ nguyên đơn lịch sử và hiện cảnh báo `"Chưa đủ dữ liệu giá vốn"` trên `/finance`.
   - Sửa đồng bộ Tài khoản Ngân hàng (`M03`): khởi tạo `"UNVERIFIED"` (bỏ tự gán `"VERIFIED"`), chờ server xác nhận, hợp nhất sửa thông tin + đặt mặc định thành 1 lần gọi lưu, giữ nguyên STK khi API không truyền danh sách, và bắt buộc cờ có chủ đích khi xóa hết STK đồng thời cập nhật mặc định trong cùng transaction.

---

## Phần II — Cách Mở Song Song Hai Bản Web & Kịch bản So Sánh "Trước đây vs Sau khi sửa"

### A. Chuẩn bị mở song song 2 cửa sổ trình duyệt để Demo
1. **Cửa sổ Trái — Bản chưa sửa (để đối chiếu lỗi cũ):**
   - Có thể mở bản web cũ `https://app.hinex.vn` *(chỉ xem/test ở dữ liệu thử an toàn, không chạm đơn khách thật)* **HOẶC** chạy bản nguồn tham chiếu chưa sửa tại `E:\VIDEO\01-DU-AN\hinex-2026-11-09\ma-nguon` trên cổng `3110` (xem hướng dẫn trong `04-CHAY-LOCAL.md`).
2. **Cửa sổ Phải — Bản Local Đã Sửa (`E:\Ai\code\hinex-local`):**
   - Mở PowerShell và chạy:
     ```powershell
     Set-Location -LiteralPath 'E:\Ai\code\hinex-local'
     npm run dev -- --hostname 127.0.0.1 --port 3000
     ```
   - Mở trình duyệt tới `http://127.0.0.1:3000/local-qa`:
     - Nhập secret trong `.env.local` (`HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET`) vào ô **Seller bootstrap secret local** -> bấm **Mở phiên seller** (để thao tác các trang quản trị người bán).
     - Khi cần đóng vai **khách mua / người tạo RFQ** ở tab ẩn danh riêng, vào `/local-qa` bấm **Mở phiên guest**.
   - *(Sau khi trình diễn xong, bấm `Ctrl+C` trong PowerShell để tắt server cổng `3000`.)*

---

### B. Kịch bản Trình diễn So sánh Trực tiếp (12 điểm Trước vs Sau)

| STT | Màn hình / Đường dẫn | Thao tác trình diễn trực tiếp | Bản Chưa Sửa (Trước đây) | Bản Đã Sửa (Sau Đợt 1–3) |
| --- | --- | --- | --- | --- |
| **1** | **Đơn bán & Kho**<br>`/sell/orders` -> `/inventory` | Cập nhật trạng thái đơn / bấm `Test Pay` / `Hủy đơn`, chờ 3–5 giây rồi nhấn **F5**. | Đơn bị polling 3s kéo quay ngược về `NEW` hoặc `UNPAID`; xuất kho lặp dòng trong khi tồn tổng không trừ; hủy đơn không trả lại chỗ giữ kho. | Trạng thái đơn, thanh toán và tồn kho (`Tồn thực / Đang giữ / Có thể bán`) khớp nhau trên server, giữ nguyên 100% sau **F5**. |
| **2** | **Ẩn/Ngừng bán Sản phẩm**<br>`/inventory` -> link trang mua `/[store_slug]/o/[offer_slug]` | Vào `/inventory` đổi 1 sản phẩm sang **`Đã ẩn` (`HIDDEN`)** hoặc `DRAFT`, mở link Offer công khai. | Trang khách mua vẫn hiện "Sẵn hàng" và cho đặt mua bình thường; quay lại kho sản phẩm tự bật lại `ACTIVE`. | Server trả chặn mua (`PRODUCT_UNAVAILABLE`), giao diện khách khóa biến thể/nút đặt mua ngay lập tức và giữ trạng thái sau F5. |
| **3** | **Freeship & Báo phí sau**<br>`/store-settings` -> Checkout -> `/sell/orders` | Đặt đơn vượt ngưỡng Freeship; hoặc đặt đơn cần báo phí sau (`QUOTING`) và nhập phí ship ở `/sell/orders`. | Đơn vượt ngưỡng Freeship vẫn bị cộng thêm phí ship; báo phí hoặc quy tắc ship thiếu đồng bộ. | Tính miễn phí ship chuẩn theo ngưỡng; đơn `QUOTING` chặn giao/thanh toán tới khi người bán chốt phí ship (kể cả `0đ`). |
| **4** | **Khóa lưu & Chống mất nháp**<br>`/store-settings` | Bật F12 -> Network throttling `Slow 3G` (hoặc Offline), sửa phí ship thành `45.000`, bấm Lưu; thử sửa tiếp hoặc bấm đúp khi đang `ĐANG LƯU…`. | Khi lỗi 500, polling kéo về dữ liệu cũ làm mất `45.000` đang nhập; khi mạng chậm vẫn bấm lưu/sửa đè được gây báo thành công giả. | Khi lỗi giữ nguyên `45.000` + hiện cảnh báo đỏ (`role="alert"`); khi đang lưu khóa toàn bộ form & nút chống gửi lặp. |
| **5** | **Chi phí, Giá vốn & Lợi nhuận**<br>`/finance` | (1) Xem các thẻ **Giá Vốn (COGS) / Lãi Gộp / Lợi Nhuận** với đơn chưa khai báo giá vốn hoặc đơn `SERVICE`; (2) Thêm khoản chi khi mạng lỗi/timeout. | Tự nhân cứng `50%` giá bán làm giá vốn giả trên Offer -> Lãi gộp trông như số thật; mất phản hồi lúc ghi chi phí có thể sinh khoản chi trùng. | Bỏ hoàn toàn `* 0.5`; phân biệt giá vốn `0đ` hợp lệ với **chưa khai báo** (hiện cảnh báo **`Chưa đủ dữ liệu giá vốn`** trên cả đơn thiếu giá & dịch vụ); ghi chi phí dùng khóa khôi phục chống ghi trùng. |
| **6** | **Thêm Biến thể Offer**<br>`/sell/offers` | Bấm `+ Tạo Offer Mới` -> bật `Phiên bản / Mức giá riêng` -> bấm **`+ Thêm phiên bản`** đúng **1 lần**. | Trong chế độ dev (StrictMode), 1 lần bấm tự nhảy thêm **2 dòng** (Phiên bản 2 & 3). | Bấm 1 lần chỉ thêm đúng **1 dòng** biến thể; thư viện ảnh/đính kèm cập nhật bất biến. |
| **7** | **Cài đặt Hiển thị Công khai**<br>`/store/public-settings` | Tắt cờ hiển thị / sửa chính sách giao hàng -> bấm Lưu -> nhấn **F5**. | Báo lưu thành công trên UI nhưng F5 tải lại tự bật cờ mặc định / mất nội dung chính sách. | Chờ server xác nhận mới báo thành công, khóa form khi lưu, fail-loud khi lỗi và giữ nguyên 100% sau **F5**. |
| **8** | **Giao diện Cửa hàng**<br>`/my-store` | Chọn mẫu **`Minimal`**, đổi màu thương hiệu sang đỏ `#FF0000` (chưa bấm Lưu) -> upload trực tiếp 1 Logo -> bấm **`Lưu thay đổi`** -> nhấn **F5**. | Lưu xong F5 lại quay về mẫu `Modern` mặc định; hoặc thao tác trực tiếp làm mất bản nháp màu đang sửa dở. | Upload logo giữ nguyên bản nháp màu + dấu **"Có thay đổi chưa lưu"** qua polling; bấm Lưu giữ trọn `Minimal` + `#FF0000` + ảnh qua **F5** (mẫu trả phí có kiểm tra quyền trên server). |
| **9** | **Gói dịch vụ, Add-on & Hủy gia hạn**<br>`/pricing` -> `/billing/checkout` -> `/settings/billing` | Mua `PRO + Add-on A` (`TX_100`) -> vào `/settings/billing` bấm **`Hủy Tự Động Gia Hạn`** -> F5 -> mua thêm **`Add-on B`** (`PROD_100`) -> F5 -> thử xác nhận lại đơn A -> thử nâng gói lên cấp cao hơn. | Mua xong không lên gói PRO hoặc đứng yên màn QR; mua Add-on B làm mất Add-on A hoặc mất lịch hủy gia hạn; đơn `0đ` báo thành công nhưng chưa có quyền lợi. | Chuyển màn `"Thanh Toán Thành Công!"`, giữ nguyên gói `PRO` + lịch hủy + cả `TX_100` & `PROD_100` sau F5, replay đơn A không sinh hóa đơn trùng; đơn `0đ` (`FREEPRO`) cấp quyền lợi đủ 1 lần; nâng cấp `BASE_PLAN` giữ nguyên Add-on cũ; chặn lấy nhầm thuê bao tài khoản khác. |
| **10** | **Thống kê Usage & Nhân sự**<br>`/settings/billing` & `/settings` | Mở `/settings/billing` xem khối **Định Mức Tài Nguyên Trong Chu Kỳ**; mở `/settings` xem danh sách **Thành viên & Phân Quyền**. | `/settings/billing` luôn hiện cứng **`12.4 GB`** (hoặc `0.8 GB`) và **`3 người`** bất kể dữ liệu; `/settings` hiện 3 tên mẫu cố định và nút `+ Mời Thành Viên` bấm không phản hồi. | `/settings/billing` hiện rõ nhãn **`Kỳ thống kê: Tháng MM/YYYY (01/MM – DD/MM — Tháng lịch, chỉ hiển thị tham khảo)`**, đếm cả đơn `DELIVERING` đúng cửa hàng, thành viên theo dữ liệu thật và dung lượng hiện **`Chưa xác định`**; `/settings` bỏ tên mẫu giả và vô hiệu hóa rõ ràng nút `+ Mời Thành Viên` chưa hỗ trợ. |
| **11** | **Tạo Yêu cầu Báo giá (RFQ)**<br>`/buy/requests` | Bấm `+ Đăng Yêu Cầu Mới (RFQ)`, điền tên/mặt hàng (không tải tệp) -> bấm **`Đăng Yêu Cầu & Lấy Link Báo Giá`**, xem JSON phản hồi / chi tiết RFQ. | Tự động đính kèm file giả `Ban-ve-ky-thuat-yeu-cau.pdf` trỏ tới `https://example.com/drawings/sample.pdf`. | `attachments` rỗng `[]`, hoàn toàn không còn tệp mẫu giả `example.com`. |
| **12** | **Tài khoản Ngân hàng (STK)**<br>`/store-settings` (tab 3) & `/sell/offers` (modal Quản lý STK) | Thêm STK mới -> xem trạng thái; ở `/sell/offers`, sửa STK (đổi cả số STK + tên chủ + tích đặt mặc định) -> Lưu -> F5; thử xóa STK mặc định -> F5. | STK mới tự gán `VERIFIED` dù chưa xác minh; sửa STK + đặt mặc định cùng lúc bị ghi đè mất phần vừa sửa; xóa STK ở client bị polling server kéo quay lại. | STK mới mang trạng thái `UNVERIFIED`, chờ server xác nhận mới lưu; sửa + đặt mặc định gửi đúng 1 request không ghi đè; xóa STK đồng bộ dọn/chuyển mặc định trong cùng transaction và bền vững qua **F5**. |

---

## Phần III — Đề xuất Bổ sung Tính năng & Nâng cấp Kiến trúc (Trạng thái: Đề xuất — chưa triển khai)

*Các hạng mục dưới đây cần Trưởng nhóm duyệt phạm vi nghiệp vụ và thứ tự ưu tiên trước khi triển khai:*

| STT | Hạng mục đề xuất | Trạng thái | Vấn đề hiện tại | Nội dung cần Trưởng nhóm chốt & phát triển |
| --- | --- | --- | --- | --- |
| 1 | **Quy tắc chu kỳ `USAGE_PACK` & kỳ hạn mức tháng (`Billing`)** | Đề xuất — chưa triển khai | Hiện giữ nguyên Add-on cũ khi đổi gói; Usage chỉ hiển thị nhãn tháng lịch tham khảo, không thu phí/chặn. | Chốt `USAGE_PACK` (`TX_100`, `TX_500`, …) được chuyển kỳ sau hay hết hạn cuối kỳ; chốt kỳ tháng **lịch dương** hay **trượt từ ngày kích hoạt** trước khi bật khóa hạn mức/tính phí. |
| 2 | **`F01` — Luồng Mời & Quản lý Thành viên Tổ chức** (`/settings`) | Đề xuất — chưa triển khai | Đã đọc danh sách thật từ `organizationMembers`; nút `+ Mời Thành Viên` đang khóa. | Làm modal mời qua SĐT/Email, đổi vai trò (`ADMIN`/`SALES`/`WAREHOUSE`), API lưu & chấp nhận lời mời, áp giới hạn `users_limit`. |
| 3 | **`F13-UI` — Chứng từ Hóa đơn Chi tiết & UI Hạ gói** (`/settings/billing`) | Đề xuất — chưa triển khai | Nút `INV-...` vẫn bật `alert(...)`; `schedulePlanDowngrade` đã có ở `store.ts` nhưng chưa có nút/modal UI. | Làm modal/trang xem & in chi tiết `BillingInvoice`; làm modal chọn gói hạ cuối kỳ + quy tắc Add-on đi kèm. |
| 4 | **Lưu Billing (`subscriptions`, `billingOrders`, `billingInvoices`) trên Server DB** | Đề xuất — chưa triển khai | Dữ liệu Billing hiện mới lưu trên `localStorage` của trình duyệt (độc lập với `paymentAccounts` đã đồng bộ server). | Bổ sung schema & API server atomic cho thuê bao, đơn billing và hóa đơn để đồng bộ xuyên thiết bị/trình duyệt. |
| 5 | **Tích hợp Cổng Thanh toán & Webhook Ngân hàng thật** | Đề xuất — chưa triển khai | Checkout gói & mua mẫu giao diện đang dùng mô phỏng cục bộ. | Nối cổng VietQR/PSP thật và xác thực chữ ký Webhook ngân hàng trước khi kích hoạt. |
| 6 | **Tích hợp Xác minh Tài khoản Ngân hàng thật (`M03` mở rộng)** | Đề xuất — chưa triển khai | Đợt 3 đã chuẩn hóa STK mới về `"UNVERIFIED"` và đồng bộ server. | Nối API tra cứu/xác minh Napas hoặc chuyển khoản định danh để xác nhận `"VERIFIED"`. |
| 7 | **`M04-UI` — Upload Tệp đính kèm thật trong form tạo RFQ** (`/buy/requests`) | Đề xuất — chưa triển khai | Đợt 3 đã bỏ file giả `example.com` (`attachments: []`). | Tích hợp chọn & upload PDF/ảnh/bản vẽ qua `/api/media/*` và nối thống kê dung lượng thực để thay nhãn `"Chưa xác định"`. |
| 8 | **`M06-UI` — Nhập Giá vốn chuẩn trên `/inventory`** | Đề xuất — chưa triển khai | Backend & `/finance` đã hỗ trợ đọc giá vốn chuẩn và cảnh báo thiếu dữ liệu. | Thêm ô nhập `cost_price` khi tạo/sửa sản phẩm/biến thể/nhập kho; chốt phương pháp cố định hay bình quân gia quyền. |
| 9 | **Hạ tầng Production (`QD-35/41` & `M05`) + Tùy chọn Blockchain (`M01`)** | Đề xuất — chưa triển khai | Đang dùng `local-auth`, file JSON đơn tiến trình, mock upload, Review hash & Blockchain mô phỏng. | **Bắt buộc khi lên Production:** Auth/session server thật, DB ACID + R2/S3, chữ ký chống giả mạo Review Hash (`M05`). **Tùy chọn cần Trưởng nhóm duyệt:** Neo Blockchain thật (`M01`) hoặc gỡ hiển thị on-chain giả lập (không mặc định bắt buộc cho Production). |
