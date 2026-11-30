# KẾ HOẠCH TRIỂN KHAI RIÊNG ĐỢT 1 — TÀI KHOẢN, ĐĂNG NHẬP & LƯU DỮ LIỆU SERVER (HINEX)

- **Ngày cập nhật kế hoạch:** 20/11/2026 ~15:05 (Rà soát 14 — Bổ sung 8 điểm kỹ thuật: rollback thực tế không dựa vào Git, phân loại ảnh công khai vs tệp riêng, bảo vệ quyền ghi Billing, kiểm thử tranh tồn đồng thời, khởi tạo Admin có kiểm soát, backup nhất quán manifest, tách nháp theo tài khoản và kiểm tra bảo mật Auth/API)
- **Tài liệu phương án đầu mối tham chiếu:** [PHUONG-AN-NANG-CAP-CHINH-THUC.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-NANG-CAP-CHINH-THUC.md)
- **Trạng thái:** **CHỈ LẬP KẾ HOẠCH — CHỜ CHỦ DỰ ÁN DUYỆT VÀ RA LỆNH TRIỂN KHAI RIÊNG.** Chưa sửa mã, chưa chạy dự án/kiểm thử, chưa cài đặt, chưa tạo dịch vụ cloud, chưa thay đổi cấu hình hay dữ liệu và không đụng vào workspace/dữ liệu/bằng chứng kiểm thử độc lập của Codex.
- **Lưu ý thay thế quy định đặt đơn khách ẩn danh (25/11/2026 — `Đã chốt đầy đủ phương án thử nghiệm nội bộ, chờ duyệt kế hoạch triển khai`):** Mục `1.1(3)` và phần đặt đơn không đăng nhập ở `1D` dưới đây là **quy định cũ đã được yêu cầu thay thế** bởi phương án bắt buộc tài khoản người mua tại **[PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)** và kế hoạch triển khai tại **[KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md)** (chưa sửa mã).

---

## 1. MỤC TIÊU & RANH GIỚI ĐỢT 1

### 1.1. Kết quả người dùng nhận được sau khi nghiệm thu Đợt 1
1. Người bán **đăng ký, đăng nhập, đăng xuất** bằng Số điện thoại + Mật khẩu.
2. Toàn bộ khu quản trị (`/` và `app/(dashboard)/*`) **bắt buộc đăng nhập**; chưa đăng nhập tự chuyển về `/login`.
3. **[QUY ĐỊNH CŨ — ĐÃ ĐƯỢC YÊU CẦU THAY THẾ NGÀY 25/11/2026, xem [PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)]** Người mua nhận link cửa hàng công khai (`/s/...`, `/.../o/...`, `/.../checkout`, `/.../order/...`, `/lookup`) vẫn xem cửa hàng (kèm đầy đủ ảnh công khai cửa hàng/sản phẩm/Offer), ~~đặt hàng và theo dõi đơn theo quyền được phép (`QD-09`, `QD-10`) mà không bắt đăng nhập~~ *(theo yêu cầu mới: xem cửa hàng & checkout công khai, nhưng bắt buộc đăng nhập/đăng ký khi xác nhận đặt đơn mới; đơn ẩn danh cũ vẫn giữ quyền xem qua link hợp lệ)*.
4. Dữ liệu Cá nhân / Tổ chức / Cửa hàng gắn đúng chủ sở hữu (`owner_user_id`, `actor_id`) và **lưu bền vững trên Database server (Supabase PostgreSQL Free thử nghiệm riêng)**; đăng nhập lại hoặc đổi trình duyệt/máy khác vẫn thấy đúng dữ liệu.
5. Hai tài khoản khác nhau **tuyệt đối không xem hoặc sửa được dữ liệu của nhau** (chặn ở tầng API server); tài khoản thường **không thể tự sửa gói dịch vụ, đánh dấu `PAID`, tạo hóa đơn hay tự cấp Add-on**.
6. Admin nền tảng (`PLATFORM_ADMIN`) được khởi tạo có kiểm soát và hỗ trợ **đặt lại mật khẩu** giai đoạn thử nghiệm (mã dùng 1 lần có hạn, admin không xem mật khẩu).

### 1.2. Ranh giới — Những gì ĐỢT 1 CHƯA LÀM (không gộp đợt)
- **Chưa làm Đợt 2:** Upload ảnh QR cá nhân mới, bỏ nhãn xác minh STK, hướng dẫn thanh toán thay thế (`QD-08`), nút *"Khách báo đã chuyển"*.
- **Chưa làm Đợt 3:** Giao diện `"Chuyển đổi gói"` (nâng/hạ gói mới), chờ 5 ngày `B1`, phiếu 14 ngày, gia hạn Add-on, sửa `GRACE_PERIOD_DAYS` & đếm `active_products`, xem/in/xuất PDF hóa đơn. *(Đợt 1 chỉ đưa bảng Billing từ `localStorage` lên Server DB và khóa quyền ghi trái phép).*
- **Chưa làm ngoài phạm vi:** Mời nhân viên (`F01`), UI giá vốn (`M06-UI`), upload RFQ (`M04-UI`), tự phục hồi mật khẩu Email/SMS, bật khóa mềm Usage (`QD-07 = A`).

---

## 2. PHẠM VI DỮ LIỆU & PHÂN LOẠI TÀI NGUYÊN ẢNH / TỆP

### 2.1. Danh sách dữ liệu chính lưu & đồng bộ trên Server DB (PostgreSQL / Supabase)
*(Đối chiếu từ `lib/server/db.ts` và `lib/db/store.ts`; số lượng API/test thực tế sẽ được kiểm kê đầy đủ theo độ phủ luồng khi triển khai, không giới hạn cứng ở con số ước tính 27 API hay 105+ test.)*

| Nhóm | Thực thể lưu trên Server DB | Ghi chú bảo toàn & bảo vệ quyền ghi |
| --- | --- | --- |
| **1. Tài khoản & Bảo mật (Mới)** | `users`, `auth_sessions`, `password_reset_tokens`, `audit_logs` | SĐT chuẩn hóa `UNIQUE`, mật khẩu `scrypt`, cookie `HttpOnly`, vai trò `USER` / `PLATFORM_ADMIN` |
| **2. Cá nhân & Tổ chức** | `seller_profiles`, `organizations`, `organization_members` | Giữ quyền thành viên hiện có, không thêm luồng mời nhân viên |
| **3. Cửa hàng & Cấu hình** | `stores`, `categories`, `collections`, `shipping_methods`, `shipping_zones`, `template_licenses` | Giữ tách cửa hàng theo ngữ cảnh (`TD04`), Freeship (`TD43`), ẩn hotline/Zalo |
| **4. Sản phẩm, Kho & Offer** | `products` (biến thể & `attachments`), `warehouses`, `inventory_items`, `inventory_movements`, `offers` | Giữ `attachments` (`TD12`), ẩn Offer SP `HIDDEN`/`DISCONTINUED` (`TD15`), bảo toàn tồn kho |
| **5. Đơn hàng, RFQ & Đối tác** | `orders` (`public_access_token_hash`), `requests`, `quotations`, `quotation_versions`, `parties`, `guest_identities` | Giữ `OrderStatus` `NEW..CANCELLED`, ẩn `Thu COD` trên đơn hủy, đồng bộ `/parties` (`TD53`) |
| **6. Tài chính & Thanh toán** | `ledger`, `expenses`, `payment_accounts`, `idempotency_records` | Giữ đối chiếu tiền/sổ cái `M0–M10` & chống ghi trùng |
| **7. Gói dịch vụ & Hóa đơn** | `subscriptions`, `billing_orders`, `billing_invoices` | **Khóa quyền ghi:** tài khoản thường chỉ đọc/tạo yêu cầu hợp lệ; **chỉ `PLATFORM_ADMIN` xác nhận `PAID` & cấp quyền lợi/Add-on** |
| **8. Đánh giá & Media** | `reviews`, `review_reports`, `actor_review_stats`, `review_invitations`, `media_assets` | Phân loại rõ tài nguyên công khai vs tệp riêng (xem Mục 2.2) |

### 2.2. Bảng phân loại & quyền truy cập Ảnh công khai vs Tệp riêng
*(Tránh lỗi dùng quy tắc "không token chặn mọi ảnh" làm hỏng cửa hàng công khai, đồng thời không vì phục vụ ảnh công khai mà mở quyền cho tệp riêng.)*

| Loại tài nguyên | Ai được xem | Cách lưu & phục vụ đề xuất | Chặn truy cập trái phép |
| --- | --- | --- | --- |
| **1. Ảnh công khai cửa hàng** *(logo, banner, ảnh sản phẩm, ảnh Offer/Menu của shop đang mở công khai)* | **Mọi khách** (kể cả khách không đăng nhập, chưa có token đơn hàng) | Lưu trên Supabase Storage với phân loại rõ `visibility = 'PUBLIC_STOREFRONT'` (phục vụ qua endpoint đọc công khai chỉ chấp nhận asset có `visibility = 'PUBLIC_STOREFRONT'` thuộc shop/SP đang mở) | **Không** trả bất kỳ asset nào có `visibility = 'PRIVATE'` hoặc thuộc SP/shop ẩn |
| **2. Ảnh QR thanh toán theo đơn (`QD-08`)** | Duy nhất **chủ shop sở hữu đơn** (qua phiên server) hoặc **người mua mang token hợp lệ** của chính đơn đó | Lưu trong **private bucket** (`visibility = 'PRIVATE_ORDER_QR'`); phục vụ qua **Server Proxy** kiểm tra quyền & trạng thái TK (`active`) tại mỗi lượt tải (`Cache-Control: private, no-store`) | Chặn chế độ không token (`401/403`); chỉ biết mã đơn/URL không tải được; chặn nếu TK ngừng dùng |
| **3. Tệp riêng / chứng từ nội bộ** *(tệp đính kèm riêng, chứng từ chuyển khoản, ảnh/snapshot gốc TK ngừng dùng)* | Duy nhất **chủ shop sở hữu** hoặc **`PLATFORM_ADMIN`** có quyền đối chiếu | Lưu trong **private bucket** (`visibility = 'PRIVATE_INTERNAL'`); phục vụ qua endpoint kiểm tra phiên & quyền sở hữu phía server | Chặn mọi truy cập công khai & truy cập chéo tài khoản (`401/403`) |

### 2.3. Tách Bản nháp & Cache trên Trình duyệt theo Tài khoản
- Mọi khóa `localStorage`/`sessionStorage` chứa bản nháp form và cache hiển thị gắn **namespace bắt buộc theo `user_id` + `actor_id`** (`hinex_draft:<user_id>:<actor_id>:<form_key>`).
- **Khi hết phiên:** Giữ nháp trong namespace của đúng `user_id` đó (ẩn khỏi UI khi chưa đăng nhập lại); đúng người đăng nhập lại mới được xử lý tiếp nháp.
- **Khi đăng xuất tài khoản A → đăng nhập tài khoản B trên cùng trình duyệt:** Xóa sạch toàn bộ state đang hiển thị trong bộ nhớ và mọi cache dùng chung; B chỉ đọc đúng namespace của B → **tuyệt đối không thấy hoặc gửi nhầm nháp/dữ liệu của A**.
- Server **tuyệt đối không tin** `active_context` hay `actor_id` lưu ở trình duyệt như bằng chứng quyền truy cập.

---

## 3. GIẢI PHÁP KỸ THUẬT ANTI ĐỀ XUẤT

### 3.1. Auth, Phiên, Bảo vệ Billing & Kiểm tra bảo mật cơ bản
- **Mật khẩu & Phiên:** `crypto.scrypt` + salt ngẫu nhiên; phiên lưu hash trong `auth_sessions` với cookie `HttpOnly; SameSite=Lax; Path=/` (`Secure` khi HTTPS). `middleware.ts` chặn toàn bộ khu quản trị khi chưa có phiên; mọi API quản trị kiểm tra `requireAuthUser` + `assertActorAccess` phía server.
- **Bảo vệ quyền ghi Billing trong Đợt 1:** Server **không tin** `actor_id`, `role`, `plan`, `status`, `payment_status` từ client. API `/api/sync/*` và các route Billing **từ chối (`403`)** mọi thao tác từ tài khoản thường nhằm tự sửa `subscriptions`, tự đánh dấu `PAID`, tự tạo hóa đơn hay tự thêm Add-on. Nút/endpoint mô phỏng QA (nếu còn tồn tại) khóa cứng khỏi tài khoản thường (chỉ mở bằng cấu hình QA cô lập riêng).
- **Kiểm tra bảo mật cơ bản Auth/API:**
  - Giới hạn thử sai (**rate-limit**) cho: đăng nhập sai mật khẩu, nhập sai mã đặt lại mật khẩu và tra cứu đơn công khai.
  - Chống yêu cầu ghi trái phép: kiểm tra `Origin`/CSRF, kiểm tra quyền sở hữu ở mọi endpoint ghi.
  - Kiểm tra phiên đã thu hồi: sau khi đăng xuất hoặc đặt lại mật khẩu, dùng lại cookie phiên cũ phải bị từ chối ngay (`401`).

### 3.2. Khởi tạo `PLATFORM_ADMIN` đầu tiên có kiểm soát & Giới hạn xác minh SĐT
- **Không** dùng cơ chế tự nâng quyền theo SĐT trong env lúc đăng ký công khai (tránh kẻ lạ đăng ký trước đúng SĐT để chiếm quyền Admin).
- **Quy trình cấp quyền Admin an toàn:**
  1. Mọi tài khoản đăng ký qua UI công khai luôn nhận `platform_role = 'USER'` (server bỏ qua mọi trường role trong payload).
  2. Chủ dự án tự đăng ký tài khoản của mình trước, xác nhận đúng `user_id` + SĐT vừa tạo.
  3. Chạy **công cụ CLI quản trị cục bộ** (chỉ chạy trực tiếp từ terminal máy chủ có quyền DB admin, **không lộ qua HTTP endpoint công khai**) chỉ định đích danh `user_id` + `phone` + lý do → cập nhật `platform_role = 'PLATFORM_ADMIN'` và ghi nhận vào `audit_logs`.
- **Giới hạn giai đoạn thử nghiệm & xác minh đặt lại mật khẩu:**
  - Ghi rõ: đăng ký bằng SĐT + mật khẩu khi chưa tích hợp SMS/Email OTP **chưa chứng minh quyền sở hữu SĐT**; không tự thêm dịch vụ SMS/Email.
  - Trước khi Admin cấp mã đặt lại mật khẩu (dùng 1 lần, hạn 15 phút, lưu hash, ghi `audit_logs`), Admin bắt buộc **xác minh người yêu cầu qua kênh trực tiếp ngoài hệ thống** (gọi/nhắn trực tiếp + đối chiếu tên cửa hàng/SĐT đăng ký).

### 3.3. An toàn tranh tồn đồng thời (Overselling Protection)
- Không coi *"có SQL transaction"* là đã đủ chứng minh an toàn đồng thời. Áp dụng đồng thời 3 lớp:
  1. **Khóa hàng bi quan (`SELECT ... FOR UPDATE`)** trên dòng tồn kho sản phẩm/biến thể bên trong transaction SQL khi tạo đơn và giữ chỗ.
  2. **Ràng buộc cứng ở schema PostgreSQL (`CHECK (stock_available >= 0 AND stock_reserved >= 0)`)** để DB từ chối tuyệt đối mọi ghi nhận âm tồn hoặc giữ chỗ vượt tồn.
  3. **Khóa idempotency duy nhất (`UNIQUE (actor_scope, idempotency_key)`)** để retry cùng thao tác trả về đúng đơn cũ, không tạo đơn thứ 2 hay trừ tồn lần 2.

### 3.4. Backup nhất quán DB + Tệp & Phương án Quay lại bản cũ (Rollback thực tế)
- **Điều kiện Backup hằng ngày tại `E:\Ai\backups\hinex-staging\` (giữ 14 ngày):**
  - *Đảm bảo tính nhất quán DB + Tệp:* Mỗi lượt chạy ghi vào thư mục tạm `YYYY-MM-DD_HHmmss.tmp`: (1) xuất `db.dump` (`pg_dump` nhất quán theo snapshot transaction) + xuất **`manifest.json`** liệt kê toàn bộ `media_assets` (đường dẫn Storage, SHA-256, liên kết `store_id`/`product_id`/`order_id`); (2) tải đồng bộ đủ 100% file trong `manifest.json` vào `storage-files/` và kiểm tra khớp SHA-256; (3) chỉ đổi tên sang `YYYY-MM-DD` và **chỉ dọn bản cũ quá 14 ngày sau khi bản mới hoàn tất & kiểm tra manifest đạt**.
  - *Tác vụ chạy & Xử lý thất bại:* Chạy bằng Windows Task Scheduler trên máy vận hành thử nghiệm (kèm lệnh chạy tay). Nếu máy tắt, mất mạng hoặc lỗi giữa chừng: ghi trạng thái `FAILED` vào `backup-status.log`, **không ghi đè bản tốt cũ**, báo rõ trạng thái thất bại và **không khẳng định đạt RPO 24 giờ nếu đã bỏ lỡ lịch backup**.
  - *Khôi phục & RPO/RTO:* Diễn tập khôi phục sang môi trường trống riêng biệt (không ghi đè DB hiện tại), đối chiếu số bản ghi + mở kiểm tra ảnh/QR. RPO/RTO vẫn là **mục tiêu chưa kiểm chứng** cho tới khi có bằng chứng thực chạy.
- **Phương án Quay lại bản cũ (Rollback — đã xác minh `E:\Ai\code\hinex-local\.git` = `False`):**
  - **Không** khẳng định *"chỉ đổi biến môi trường là quay lại ngay không mất 1 byte dữ liệu"*, vì: (1) `server-db.json` cũ **không chứa dữ liệu mới phát sinh trên PostgreSQL**; (2) đổi `HINEX_STORAGE_DRIVER` **không hoàn tác được** thay đổi auth, API và giao diện; (3) workspace hiện **không có Git repo** để `git revert`.
  - **Chuẩn bị bắt buộc trước khi sửa dòng code đầu tiên:** Tạo bản sao đầy đủ toàn bộ mã nguồn + `package.json` + cấu hình trước Đợt 1 vào thư mục tách biệt ngoài dự án (VD `E:\Ai\backups\hinex-pre-dot1-code-YYYYMMDD\`, kèm manifest SHA-256).
  - **Quy trình quay lại 4 bước đề xuất (chưa thực hiện):**
    1. **Dừng ghi:** Dừng server thử nghiệm để tránh phát sinh thêm giao dịch.
    2. **Đóng băng & sao lưu cuối:** Chạy 1 bản backup cuối cho PostgreSQL + Storage; **giữ nguyên hoàn toàn DB PostgreSQL và tệp Storage mới** (tuyệt đối không xóa hay âm thầm bỏ dữ liệu).
    3. **Khôi phục mã/cấu hình cũ:** Đưa bộ mã và cấu hình về bản snapshot trước Đợt 1 (file `server-db.json` cũ vẫn còn nguyên).
    4. **Ghi nhận phạm vi tạm ẩn & đối chiếu:** Dữ liệu mới phát sinh trong thời gian chạy PostgreSQL (tài khoản `users` mới, cửa hàng/đơn hàng/thu chi/tệp Storage mới) sẽ **tạm không hiển thị** trên bản JSON cũ và được giữ nguyên trên PostgreSQL/backup để đối chiếu hoặc chuyển giao khi triển khai lại.

---

## 4. LỘ TRÌNH 6 PHẦN TRIỂN KHAI & NGHIỆM THU (`1A–1F` — THEO THỨ TỰ PHỤ THUỘC)

| Phần | Người dùng nhận được | Phạm vi thay đổi dự kiến | Phụ thuộc / Điều kiện cần | Cách kiểm tra & Kết quả mong đợi *(chưa chạy)* | Bảo toàn dữ liệu & Quay lại |
| --- | --- | --- | --- | --- | --- |
| **1A — Snapshot trước sửa, Hạ tầng DB & Schema SQL** | Bản sao mã an toàn trước sửa; DB PostgreSQL sạch trên Supabase Free (Singapore) + Storage phân rõ công khai/riêng | Chụp snapshot mã/cấu hình trước Đợt 1; viết SQL migrations (gồm ràng buộc `UNIQUE`, `CHECK` không âm tồn, `idempotency_records`); cấu hình SSL | Chủ dự án duyệt kế hoạch & cung cấp dự án Supabase Free + secret vào `.env.local` | Migration chạy sạch; xác nhận `server-db.json` & `fixture-backups` không bị chạm; có bản snapshot mã + checksum | Tách hoàn toàn qua env & bản snapshot mã tách biệt |
| **1B — Auth, Phiên, Đăng xuất, Admin & Đặt lại MK** | Đăng ký/đăng nhập/đăng xuất SĐT + MK; khóa khu quản trị; CLI cấp `PLATFORM_ADMIN` có kiểm soát; Admin cấp mã đặt lại MK | `/api/auth/*`, `middleware.ts`, `/login`, nút Đăng xuất, rate-limit thử sai, CLI cấp `PLATFORM_ADMIN`, tách namespace nháp/cache theo `user_id` + `actor_id` | Hoàn tất **1A** | Test đăng ký, trùng SĐT, sai MK, rate-limit, đăng xuất (cookie cũ gọi API bị `401`), hết phiên giữa lúc nhập (giữ nháp đúng user), A đăng xuất → B đăng nhập cùng trình duyệt không thấy/gửi nhầm nháp của A; cấp Admin qua CLI có audit log; Admin đặt lại MK (mã 1 lần có hạn, thu hồi phiên cũ, không lộ MK) | Không chạm DB cũ; quay lại theo quy trình 4 bước Mục 3.4 |
| **1C — Phân quyền sở hữu, Chuyển dữ liệu & Bảo vệ Billing** | Dữ liệu Cá nhân/Tổ chức/Cửa hàng/SP/Offer/Đơn/Thu chi/Billing gắn đúng chủ, đồng bộ xuyên trình duyệt; chặn tự cấp gói | Chuyển lớp DB & toàn bộ API quản trị kiểm kê thực tế sang PostgreSQL có `assertActorAccess`; đưa Billing & Tổ chức lên server; khóa quyền ghi Billing với tài khoản thường; áp `SELECT ... FOR UPDATE` cho tồn kho | Hoàn tất **1B** | 2 tài khoản thử gọi API đọc/sửa chéo bị `403`; **tài khoản thường gọi API/sửa payload để tự nâng gói, đánh dấu `PAID`, tạo hóa đơn hoặc cấp Add-on bị `403` và DB không đổi**; Cá nhân vs Tổ chức không lẫn dữ liệu; tạo dữ liệu trình duyệt 1, mở trình duyệt 2 đăng nhập thấy đủ | Giữ nguyên `order-engine` & `server-db.json` |
| **1D — Mua công khai, Ảnh công khai vs Riêng & Tra cứu che PII** | Khách không login xem shop (đủ ảnh storefront công khai), đặt đơn, theo dõi đơn 2 mức che PII; shop xoay token; ảnh QR/tệp riêng bảo vệ qua Server Proxy | Cập nhật `/api/orders/create`, `/api/orders/lookup`, xem đơn theo token + xoay token; tách endpoint phục vụ ảnh công khai vs Server Proxy cho ảnh QR/tệp riêng | Hoàn tất **1C** | Khách không login thấy đủ ảnh cửa hàng/SP/Offer và đặt hàng thành công; seller thấy & xử lý đúng đơn; API công khai không chứa SĐT/địa chỉ gốc hay ID nội bộ; chế độ không token bị chặn lấy QR/tệp riêng (`401/403`); xoay token vô hiệu ngay link cũ | Không ghi đè file cũ; không log token thật |
| **1E — Kiểm thử đồng thời, Độ bền mạng & Hồi quy** | Chứng minh không oversell khi đặt đồng thời, không mất dữ liệu khi lỗi mạng và không hỏng nghiệp vụ cũ | Kiểm kê đầy đủ luồng nghiệp vụ; chạy `tsc`, bộ unit test, E2E 2 trình duyệt, **test tranh tồn đồng thời (2 khách đặt 1 SP còn tồn = 1)**, test retry/mất mạng/F5, hồi quy `M0–M10` | Hoàn tất **1D** | **Tranh tồn đồng thời:** đúng 1 đơn thành công, đơn còn lại báo lỗi rõ ràng, không âm tồn/giữ chỗ vượt tồn/sổ cái dở dang; retry không tạo trùng đơn; hồi quy đơn hàng, tồn kho, COD, đơn hủy đã thu tiền, doanh thu khớp 100%; không giới hạn nghiệm thu theo số lượng test cứng | Chạy trên dữ liệu thử DB mới |
| **1F — Script Backup nhất quán & Diễn tập Khôi phục** | Backup hằng ngày DB + tệp Storage kèm `manifest.json` tại `E:\Ai\backups\hinex-staging\` giữ 14 ngày & bằng chứng khôi phục thật | Viết script backup/verify/prune (chỉ xóa bản cũ sau khi bản mới pass) + Task Scheduler + diễn tập khôi phục sang DB/bucket trống thứ 2 | Hoàn tất **1E** | Có đủ `db.dump` + `storage-files` + `manifest.json` khớp SHA-256; test báo lỗi khi backup fail không ghi đè bản tốt; khôi phục sang môi trường riêng khớp 100% bản ghi và mở được ảnh/QR | Không ghi đè DB hiện tại; lưu backup ngoài repo Git |

---

## 5. CHI PHÍ, DỊCH VỤ & THÔNG TIN CẦN CHỦ DỰ ÁN CUNG CẤP (KHI RA LỆNH TRIỂN KHAI)

- **Chi phí dự kiến:** **`$0/tháng`** (Supabase Cloud Free, Region Singapore — không tự nâng gói hay phát sinh chi phí khi chưa có duyệt riêng).
- **Thông tin cần bạn cung cấp sau khi duyệt triển khai** *(điền trực tiếp vào `.env.local` trên máy, **không gửi mật khẩu/secret vào báo cáo**)*:
  1. Tạo 1 dự án **Supabase Cloud Free** mới (gợi ý `hinex-staging`, Region **Singapore `ap-southeast-1`**) dưới tài khoản của bạn.
  2. Điền `DATABASE_URL` (SSL), `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` vào `.env.local`.
  3. Sau khi triển khai xong Phần 1B, tự đăng ký 1 tài khoản bằng SĐT của bạn và xác nhận `user_id` để chạy lệnh CLI cấp quyền `PLATFORM_ADMIN` có kiểm soát.
