# KẾ HOẠCH TRIỂN KHAI TÀI KHOẢN NGƯỜI MUA BẮT BUỘC KHI ĐẶT HÀNG (HINEX)

- **Ngày lập kế hoạch:** 25/11/2026
- **Tài liệu phương án đã chốt:** [PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)
- **Trạng thái:** **CHỜ CHỦ DỰ ÁN DUYỆT KẾ HOẠCH VÀ RA LỆNH TRIỂN KHAI RIÊNG.** Chưa sửa mã nguồn, chưa chạy dự án hay kiểm thử, chưa thay đổi/xóa dữ liệu, không đụng bản kiểm thử Codex, không push/merge/deploy.

---

## 1. NGUYÊN TẮC BẢO TOÀN & CÔ LẬP DỮ LIỆU KHI TRIỂN KHAI

1. **Không xóa, không reset, không tự chuyển dữ liệu cũ:**
   - Giữ nguyên toàn bộ đơn ẩn danh cũ (`buyer_user_id IS NULL`) trên Supabase thử nghiệm và tệp `E:\Ai\code\hinex-local\data\server-db.json` (cùng `data\fixture-backups\`).
   - Không tự động gán đơn cũ vào tài khoản mới theo SĐT.
2. **Sao lưu mã nguồn trước khi sửa:**
   - Trước khi chỉnh sửa dòng mã đầu tiên, chụp bản sao toàn bộ mã nguồn + cấu hình hiện tại vào thư mục backup tách biệt ngoài dự án (`E:\Ai\backups\hinex-pre-buyer-account-YYYYMMDD\`) kèm kiểm tra SHA-256 của `data\server-db.json`.
3. **Cô lập tuyệt đối dữ liệu kiểm thử:**
   - **Trên Supabase thử nghiệm (`HINEX_LOCAL_MODE=0`):** Dùng tài khoản và cửa hàng thử mới có tiền tố riêng (ví dụ `buyer-acc-test-...`), không chạm vào dữ liệu thử nghiệm sẵn có của bạn hay của Codex; chỉ dùng cổng riêng (VD `3192`) và tắt sạch server sau khi chạy xong.
   - **Trên local cũ (`HINEX_LOCAL_MODE=1`):** Chạy kiểm thử trên bản sao tạm qua cả 2 biến môi trường `HINEX_LOCAL_DATA_FILE` và `HINEX_AUTH_LOCAL_FILE`, dọn sạch file tạm sau kiểm thử và đối chiếu SHA-256 `data\server-db.json` không đổi.
4. **Ghi tiến độ & bằng chứng vào Markdown:**
   - Khi được phép triển khai, mọi kết quả build, `tsc`, unit test, E2E và đường dẫn log sẽ được ghi vào tài liệu bằng chứng Markdown trong `logs\dot1-evidence-20261120\` và cập nhật tóm tắt vào `docs\BAO-CAO-TONG-HOP-VA-SO-SANH-DEMO.md` (không in mật khẩu, token thật hay chuỗi kết nối DB).

---

## 2. LỘ TRÌNH 6 PHẦN TRIỂN KHAI (THEO THỨ TỰ PHỤ THUỘC)

### Phần 1 — Chuẩn bị, bảo toàn dữ liệu & xác nhận môi trường (Supabase + local cũ)
- **Mục tiêu:** Bảo đảm điểm quay lại an toàn, xác nhận schema `orders.buyer_user_id` trên Supabase và cấu hình `MemoryAuthStore` ở local cũ trước khi sửa mã.
- **Khu vực dự kiến kiểm tra / chuẩn bị:**
  - Chụp bản sao mã nguồn trước khi sửa; ghi nhận SHA-256 `data\server-db.json`.
  - Xác nhận cột `orders.buyer_user_id` đã tồn tại trên DB thử nghiệm và `types/index.ts` (`Order`) sẵn sàng bổ sung trường `buyer_user_id`.
- **Cách nghiệm thu:** Có thư mục backup mã nguồn hợp lệ; kiểm tra không chạm `data\server-db.json` và không đụng bản Codex.
- **Rủi ro & điều kiện cần xử lý:** Workspace không có Git để `git revert`, nên bước sao lưu mã trước khi sửa là bắt buộc.

### Phần 2 — Giữ giỏ hàng, xử lý trùng giỏ / đổi giá / hết hàng & quay lại đúng bước sau đăng nhập
- **Mục tiêu:** Khách chưa đăng nhập xem cửa hàng và Checkout bình thường (`DEC-MUA-01A`); bấm đặt hàng mới chuyển đăng nhập và giữ nguyên món/biến thể/số lượng cho đúng cửa hàng (`DEC-MUA-02A`, `DEC-MUA-02B-C`, `DEC-MUA-02C`).
- **Khu vực dự kiến thay đổi:**
  - `components/storefront/cart-drawer.tsx`: tách khóa giỏ `hinex_cart:guest:<store_slug>` và `hinex_cart:user:<user_id>:<store_slug>`; hỗ trợ hộp thoại *"Gộp giỏ"* vs *"Chỉ dùng các món vừa chọn"* khi đổi tài khoản gặp giỏ cũ cùng shop; giữ hiển thị món hết hàng/ngừng bán kèm cảnh báo & nút xóa (không tự xóa âm thầm).
  - `app/(storefront)/[store_slug]/checkout/page.tsx`: đổi nguồn tải shop sang `/api/storefront/store`; thêm thanh trạng thái tài khoản & nút *"Đổi tài khoản"* (hỏi giữ/xóa món, xóa sạch tên/SĐT/địa chỉ/ghi chú của tài khoản cũ); đồng bộ lại giá hiện hành từ server và báo rõ khi giá thay đổi; tự điền Tên + SĐT từ tài khoản nhưng cho phép sửa (`DEC-MUA-03A`).
  - `components/storefront/offer-page-client.tsx`: lưu nháp tạm `selectedItems` theo `<store_slug>:<offer_slug>` khi bấm đặt nhanh chưa đăng nhập để không mất lựa chọn sau khi quay lại từ `/login`.
  - `app/(auth)/login/page.tsx` & `app/(auth)/register/page.tsx`: giữ nguyên `?next=` khi chuyển hướng từ `/register`, hỗ trợ `?mode=register`, chỉnh câu chữ phù hợp cho cả mua hàng và bán hàng.
  - `lib/db/store.ts` & `lib/client/draft-namespace.ts`: tách `pending_operation` và nháp biểu mẫu theo `user_id + store_slug`; dọn giỏ phiên cũ khi đăng xuất thông thường.
- **Cách nghiệm thu:** Chọn hàng ở Shop A không lẫn Shop B; đăng nhập từ Checkout và Modal Offer quay lại đúng trang với đủ món; đổi tài khoản xóa sạch PII người trước và hỏi đúng khi trùng giỏ; đổi giá trước khi đặt hiển thị tổng mới để khách đồng ý.
- **Rủi ro & điều kiện cần xử lý:** Phải xử lý đồng bộ cả 2 đường mua (Giỏ hàng -> Checkout và Modal đặt nhanh trên Offer) để không bỏ sót luồng mất lựa chọn.

### Phần 3 — Siết quyền ở server, đối chiếu giá lúc tạo đơn & gắn `buyer_user_id` cho đơn mới
- **Mục tiêu:** Khóa tạo đơn ẩn danh ở **cả Supabase và local cũ** (`DEC-MUA-08A`); gắn `buyer_user_id = user.id` hoàn toàn ở server; chặn tạo đơn âm thầm khi giá đổi sau lúc khách xác nhận (`DEC-MUA-02C`).
- **Khu vực dự kiến thay đổi:**
  - `types/index.ts`: bổ sung `buyer_user_id?: string` trên `Order`.
  - `app/api/orders/create/route.ts`: bắt buộc `requireAuthUser` ở cả `postgres` và `json` (bỏ nhánh `local_guest` và fallback `guest: "public"`); trả `401` nếu chưa đăng nhập.
  - `lib/server/order-commands.ts`: bỏ chặn `if (actor.role !== "guest")` trong `createOfferOrder`; gán `buyer_user_id = actor.user.id`, `buyer_participant_type = "REGISTERED"`; khóa `idempotency_records` theo `actor_scope = user:<user.id>:order`; luôn tính tiền từ giá DB và đối chiếu với `expected_unit_prices` / `expected_subtotal` khách vừa xác nhận (nếu lệch trả `409 PRICE_CHANGED` kèm giá mới, không tạo đơn).
  - `lib/server/pg-db-adapter.ts` & `lib/server/db.ts`: đọc/ghi đầy đủ cột `buyer_user_id` trong cả PostgreSQL và JSON store.
  - `lib/client/order-api.ts`: gửi kèm giá khách vừa xác nhận; xử lý `401` (giữ giỏ & nháp, chuyển đăng nhập lại), `409 PRICE_CHANGED` (cập nhật giá mới, yêu cầu khách xác nhận lại với `client_operation_id` mới), và khôi phục `pending_operation` của đúng `user_id` khi mất phản hồi sau commit.
- **Cách nghiệm thu:** Gọi `POST /api/orders/create` không cookie trả `401` ở cả 2 chế độ; đơn mới trong DB có đúng `buyer_user_id`; đổi giá sau khi bấm đặt trả `409 PRICE_CHANGED` và 0 đơn mới; mất phản hồi sau commit rồi thử lại trả đúng đơn cũ, không trùng đơn.
- **Rủi ro & điều kiện cần xử lý:** Không được để `PRICE_CHANGED` chạy đè lên một đơn đã commit trong `idempotency_records` — luôn kiểm tra `mismatchOrReplay` trước khi đối chiếu giá mới để tránh bắt khách đặt lại đơn đã tạo thành công.

### Phần 4 — Trang "Đơn hàng của tôi", quyền xem đơn/QR & trải nghiệm 1 tài khoản vừa mua vừa bán
- **Mục tiêu:** Người mua xem danh sách, chi tiết, trạng thái và QR của đơn mình đặt trên mọi thiết bị (`DEC-MUA-04B-A`, `DEC-MUA-06A`); không lộ dữ liệu nội bộ shop hay đơn của người khác.
- **Khu vực dự kiến thay đổi:**
  - Tạo API `GET /api/buyer/orders` và `GET /api/buyer/orders/[orderNumber]` (chỉ trả đơn có `order.buyer_user_id === user.id`, dùng serializer riêng loại sạch `cost_price`, `cost_price_declared`, `internal_notes`).
  - Tạo giao diện `/my-orders` và `/my-orders/[order_number]` (hiển thị danh sách đơn, trạng thái, chi tiết, QR thanh toán, nút đánh giá khi đủ điều kiện).
  - `app/api/orders/[orderId]/payment-qr/route.ts`: bổ sung nhánh cho phép chính `order.buyer_user_id === user.id` tải QR (vẫn giữ kiểm tra trạng thái TK thanh toán `active` theo `QD-08`, `Cache-Control: private, no-store`).
  - `app/(auth)/login/page.tsx`, `components/dashboard/sidebar.tsx`, `components/dashboard/header.tsx`, `app/(dashboard)/page.tsx`: thêm mục **"Đơn hàng của tôi"**; nếu tài khoản chưa có cửa hàng và đăng nhập trực tiếp không có `?next=` thì đưa vào `/my-orders` kèm nút *"Mở cửa hàng bán hàng"* (`DEC-MUA-06A`).
- **Cách nghiệm thu:** Đăng nhập trên thiết bị/trình duyệt thứ 2 thấy đủ đơn ở `/my-orders` và tải được QR; Khách A gọi API đơn/QR của Khách B bị `403`/`404`; phản hồi API người mua không chứa `cost_price`.
- **Rủi ro & điều kiện cần xử lý:** Kiểm tra kỹ để chủ shop vừa mua vừa bán không bị lẫn đơn mua (`/my-orders`) với đơn bán (`/sell/orders`) hay doanh thu (`/finance`).

### Phần 5 — Tương thích đơn ẩn danh cũ, đánh giá & các luồng người bán hiện có
- **Mục tiêu:** Bảo toàn hoàn toàn đơn ẩn danh cũ (`DEC-MUA-04A`), chặn tự đánh giá shop mình (`DEC-MUA-05A`), dọn các điểm cũ không còn an toàn và giữ nguyên 100% luồng người bán.
- **Khu vực dự kiến thay đổi:**
  - `app/api/orders/[orderId]/public/route.ts`: giữ hoạt động cho đơn cũ (`buyer_user_id IS NULL`) theo đúng mức che PII `QD-09`, `QD-10`; không cấp link token công khai cho đơn mới (`DEC-MUA-04B-A`).
  - `app/api/reviews/route.ts`: bổ sung kiểm tra `order.buyer_user_id === auth.user.id` cho vai trò `BUYER`, đồng thời **chặn `403`** nếu tài khoản đánh giá `BUYER` lại chính là chủ cửa hàng của đơn đó (`DEC-MUA-05A`).
  - `app/(storefront)/[store_slug]/order/[order_number]/page.tsx` & `app/api/guest/claim/route.ts`: gỡ/vô hiệu hóa modal OTP giả `686868` (`showSaveOrderModal`) và khóa/đóng `/api/guest/claim` không xác thực.
  - `app/(storefront)/[store_slug]/checkout/page.tsx`: hiển thị cảnh báo nhẹ nếu người đang đăng nhập là chủ của chính cửa hàng đang đặt (`DEC-MUA-05A`).
- **Cách nghiệm thu:** Đơn ẩn danh cũ vẫn mở được qua link `?token=` hợp lệ với đúng mức che PII & xoay token vô hiệu link cũ; chủ shop tự mua có cảnh báo nhưng bị `403` khi tự đánh giá; luồng quản trị cửa hàng, tồn kho, COD và doanh thu người bán hoạt động bình thường.
- **Rủi ro & điều kiện cần xử lý:** Không làm gãy các bài kiểm tra hồi quy người bán (`sell/orders`, `inventory`, `finance`, `M0–M10`).

### Phần 6 — Kiểm thử tổng thể, đối chiếu dữ liệu & bàn giao bằng chứng Markdown
- **Mục tiêu:** Kiểm chứng toàn bộ tiêu chí nghiệm thu trên cả Supabase và local cũ, đối chiếu DB & giao diện, ghi báo cáo bằng chứng.
- **Khu vực thực hiện:**
  - Chạy `npx tsc --noEmit`, `npm run test:local` (cập nhật/bổ sung unit test cho `DEC-MUA-08A`, `DEC-MUA-02C`, `buyer_user_id`, chặn tự đánh giá) và `npm run build`.
  - Chạy kiểm thử trình duyệt & HTTP cho đủ ma trận ca kiểm thử ở **Mục 3**.
  - Ghi báo cáo kết quả thực tế + đường dẫn log vào Markdown Đợt 1; tắt sạch server thử nghiệm và kiểm tra SHA-256 `data\server-db.json`.

---

## 3. MA TRẬN CÁC CA KIỂM THỬ BẮT BUỘC SAU KHI TRIỂN KHAI

| Nhóm ca kiểm thử | Kịch bản kiểm tra cụ thể | Kết quả bắt buộc |
| --- | --- | --- |
| **1. Xem & đặt hàng 2 chế độ** | Xem shop/Checkout không login -> bấm đặt hàng -> đăng nhập/đăng ký (cả Supabase & local cũ). Gọi thẳng `POST /api/orders/create` không cookie. | Xem bình thường; bấm đặt chuyển login & quay lại đủ món; gọi API không cookie trả **`401`** ở cả 2 chế độ. |
| **2. Hai tài khoản (A & B)** | A đặt đơn -> B gọi `GET /api/buyer/orders/[orderA]`, `payment-qr`, `POST /api/reviews` cho đơn A. A đăng xuất thường -> B đăng nhập cùng máy. | B bị **`403`/`404`**; B không thấy giỏ/nháp/đơn của A. |
| **3. Hai thiết bị** | A đặt đơn ở trình duyệt/context 1 -> đăng nhập tài khoản A ở trình duyệt/context 2 vào `/my-orders`. | Thấy đủ đơn, trạng thái khớp sau khi shop xử lý, tải được QR, API không chứa `cost_price`. |
| **4. Đổi tài khoản & Gộp giỏ** | Tại Checkout bấm *"Đổi tài khoản"* + chọn giữ món: (i) B chưa có giỏ tại shop -> tiếp tục luôn; (ii) B đã có giỏ cùng shop -> hiện hộp thoại *"Gộp giỏ"* / *"Chỉ dùng các món vừa chọn"*. | Đổi tài khoản **không** mang tên/SĐT/địa chỉ/ghi chú của A; chọn *"Gộp giỏ"* cộng dồn món trùng (vượt tồn báo đỏ & khóa đặt). |
| **5. Đổi giá trước & sau xác nhận** | (i) Shop đổi giá trước khi khách quay lại Checkout; (ii) Shop đổi giá ngay sau khi khách bấm đặt nhưng trước khi server tạo đơn. | (i) Hiện giá & tổng tiền mới để đồng ý; (ii) Server trả **`409 PRICE_CHANGED`**, 0 đơn tạo mới, yêu cầu khách xác nhận lại. |
| **6. Món hết hàng / ngừng bán** | Sản phẩm trong giỏ bị shop đổi sang hết hàng/ngừng bán. | Vẫn hiển thị trong giỏ kèm cảnh báo rõ + nút chỉnh/xóa (không tự xóa âm thầm), khóa nút đặt. |
| **7. Hết phiên & Mất phản hồi** | (i) Hết cookie trước khi tạo đơn -> `401`; (ii) Server commit rồi rớt mạng -> thử lại; (iii) Đăng nhập lại đúng A -> khôi phục đơn cũ; (iv) Đăng nhập bằng B -> không đọc/tiếp tục thao tác dở của A. | 0 đơn trùng; không bắt đặt lại đơn đã commit (kể cả khi giá đổi sau commit); B cách ly hoàn toàn khỏi thao tác của A. |
| **8. Chủ shop tự mua & COD/Doanh thu** | Chủ shop tự mua tại shop mình; chạy đối chiếu COD, tồn kho, sổ cái và doanh thu người bán. | Có cảnh báo nhẹ khi tự mua; bị **`403`** khi tự đánh giá; COD/tồn kho/doanh thu khớp 100%, không lẫn đơn mua vào doanh thu bán. |
| **9. Đơn ẩn danh cũ (`buyer_user_id IS NULL`)** | Kiểm tra đơn cũ trước triển khai qua link `?token=` hợp lệ, xoay token, QR với TK hoạt động vs ngừng dùng, và đăng ký tài khoản mới trùng SĐT đơn cũ. | Đơn cũ giữ nguyên; link hợp lệ xem đúng mức che PII `QD-09`; xoay token vô hiệu link cũ; tài khoản mới trùng SĐT **không** tự được gán đơn cũ. |

---

## 4. ĐIỂM CÒN CHỜ CHỦ DỰ ÁN QUYẾT ĐỊNH

1. **Duyệt kế hoạch triển khai 6 phần này** và ra lệnh riêng để bắt đầu triển khai.
2. *(Ngoài phạm vi triển khai đợt này)* **`DEC-MUA-07` cho khách hàng thật:** Phương án tự khôi phục mật khẩu (SMS/ZNS/Email OTP) vẫn giữ riêng để bàn trước khi mở rộng cho người dùng thật.

---

## 5. KẾ HOẠCH BỔ SUNG (26/11/2026) — CHUYỂN GIỎ HÀNG LÊN SERVER & BẮT ĐĂNG NHẬP KHI THÊM VÀO GIỎ *(Chờ duyệt)*

### Mục tiêu
- Khách chưa đăng nhập **chỉ được xem** cửa hàng, sản phẩm/Menu và giá bán công khai.
- Khi bấm **"Thêm vào giỏ"**, **"Mua ngay"** hoặc truy cập **`/[store_slug]/checkout`** mà chưa đăng nhập -> chuyển sang `/login?next=...` để đăng nhập hoặc đăng ký.
- Lưu giỏ hàng trên **Database server** (PostgreSQL + local JSON) theo `user_id` + `store_id` để khách thêm hàng nhưng chưa đặt vẫn thấy nguyên giỏ khi đăng nhập trên **thiết bị khác**.

### 4 bước triển khai dự kiến
1. **Schema & Lưu trữ Server (`buyer_carts`):**
   - Thêm migration SQL tạo bảng `buyer_carts (id, user_id REFERENCES users(id), store_id REFERENCES stores(id), items JSONB, updated_at, UNIQUE(user_id, store_id))` trên PostgreSQL Supabase và mảng `buyerCarts` tương ứng trong JSON local store (`pg-db-adapter.ts`, `lib/server/db.ts`).
2. **API Giỏ hàng có xác thực (`/api/buyer/cart`):**
   - `GET /api/buyer/cart?store_slug=...`: bắt buộc `requireAuthUser`, trả giỏ hàng của chính `user.id` tại cửa hàng đó (đã đồng bộ giá mới nhất & trạng thái còn hàng/hết hàng từ DB, không lộ `cost_price`).
   - `PUT /api/buyer/cart`: bắt buộc `requireAuthUser`, lưu/cập nhật danh sách `{ offer_id, offer_item_id, variant_id, quantity }` cho `(user.id, store_id)`.
   - `DELETE /api/buyer/cart?store_slug=...`: xóa giỏ của chính `user.id` tại cửa hàng đó (và tự động xóa giỏ sau khi `POST /api/orders/create` thành công).
3. **Cập nhật giao diện Storefront, CartDrawer, Offer & Checkout:**
   - `CartProvider` đọc/ghi trực tiếp qua `/api/buyer/cart` thay vì `localStorage`; khi chưa đăng nhập giỏ luôn rỗng.
   - Bấm **"Thêm vào giỏ"** (`storefront-client.tsx`) hoặc **"Mua ngay"** (`offer-page-client.tsx`) khi chưa đăng nhập -> chuyển sang `/login?next=...` (có thể kèm ý định thêm món để tự thêm ngay sau khi đăng nhập xong).
   - Mở `/[store_slug]/checkout` khi chưa đăng nhập -> tự chuyển sang `/login?next=/[store_slug]/checkout`.
   - Nút *"Đổi tài khoản"* ở Checkout chỉ cần đăng xuất và chuyển `/login?next=/[store_slug]/checkout`, đăng nhập tài khoản mới sẽ tự tải đúng giỏ hàng trên server của tài khoản mới.
4. **Kiểm thử & Bàn giao:**
   - Chưa đăng nhập: xem cửa hàng bình thường; bấm *"Thêm vào giỏ"* / mở Checkout -> chuyển `/login`; gọi `GET/PUT /api/buyer/cart` không cookie -> `401`.
   - **2 thiết bị:** Tài khoản A thêm sản phẩm vào giỏ trên trình duyệt 1 (chưa đặt) -> đăng nhập tài khoản A trên trình duyệt 2 -> mở lại cửa hàng/Checkout thấy đúng sản phẩm & số lượng đó.
   - **2 tài khoản (A & B):** B không đọc/sửa được giỏ của A; A đăng xuất -> B đăng nhập cùng máy không thấy giỏ của A.
   - Giữ nguyên toàn bộ quy tắc đã chốt: `DEC-MUA-02C` (cảnh báo đổi giá/hết hàng, `409 PRICE_CHANGED`, replay sau mất phản hồi), `buyer_user_id`, *"Đơn hàng của tôi"*, đơn ẩn danh cũ.
