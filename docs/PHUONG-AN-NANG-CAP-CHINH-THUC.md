# PHƯƠNG ÁN NÂNG CẤP CHÍNH THỨC (TÀI LIỆU ĐẦU MỐI DUY NHẤT — HINEX)

- **Ngày lập & cập nhật bản cuối:** 20/11/2026 ~15:05 (Rà soát 14 — Đồng bộ 8 điểm bổ sung của Kế hoạch Đợt 1: rollback thực tế không dựa vào Git, phân loại ảnh công khai vs tệp riêng, bảo vệ quyền ghi Billing, tranh tồn đồng thời, khởi tạo Admin có kiểm soát, backup nhất quán manifest, tách nháp theo tài khoản và bảo mật Auth/API)
- **Kế hoạch triển khai riêng Đợt 1 (Chờ duyệt):** [KE-HOACH-TRIEN-KHAI-DOT-1-TAI-KHOAN-VA-DATABASE.md](file:///E:/Ai/code/hinex-local/docs/KE-HOACH-TRIEN-KHAI-DOT-1-TAI-KHOAN-VA-DATABASE.md)
- **Vai trò tài liệu:** **Tài liệu đầu mối duy nhất** hợp nhất phương án nâng cấp, bảng quyết định, bảng tình huống, bảng quyền kết hợp, payload API, phương án hạ tầng và kế hoạch nghiệm thu. Các tài liệu trước đây ([BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md](file:///E:/Ai/code/hinex-local/docs/BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md), [DANH-SACH-CHUC-NANG-BO-SUNG-DE-HIEU.md](file:///E:/Ai/code/hinex-local/docs/DANH-SACH-CHUC-NANG-BO-SUNG-DE-HIEU.md), [BAO-CAO-TONG-HOP-VA-SO-SANH-DEMO.md](file:///E:/Ai/code/hinex-local/docs/BAO-CAO-TONG-HOP-VA-SO-SANH-DEMO.md)) được giữ nguyên lịch sử và trỏ về tài liệu này.
- **Trạng thái thực thi:** **CHƯA TRIỂN KHAI / CHƯA KIỂM CHỨNG.** Chốt chính sách không phải lệnh triển khai. Chưa sửa mã, chưa chạy dự án/kiểm thử, chưa cài dịch vụ/tạo tài nguyên cloud, chưa thay đổi cấu hình hay dữ liệu và không đụng vào workspace/dữ liệu/bằng chứng kiểm thử độc lập của Codex.
- **Cập nhật yêu cầu mới (25/11/2026 — `Đã chốt đầy đủ phương án thử nghiệm nội bộ, chờ duyệt kế hoạch triển khai`):** Yêu cầu nghiệp vụ mới chuyển luồng **đặt đơn mới từ khách vãng lai sang bắt buộc tài khoản người mua** (xem cửa hàng & checkout công khai trước, đăng nhập/đăng ký khi bấm đặt hàng ở cả Supabase và local cũ, giữ giỏ hàng & hỏi khi trùng giỏ lúc đổi tài khoản, đối chiếu giá lúc tạo đơn, gắn `buyer_user_id`, xem đơn mới tại *"Đơn hàng của tôi"*, giữ link token cho đơn ẩn danh cũ) đã được chốt tại **[PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)** và lập kế hoạch triển khai tại **[KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md)**. Các đoạn cũ bên dưới nói *"đặt hàng không cần đăng nhập"* được giữ nguyên lịch sử và đánh dấu là **quy định cũ đã được yêu cầu thay thế**.

### Quy ước 4 trạng thái sử dụng trong tài liệu
| Trạng thái | Ý nghĩa |
| --- | --- |
| **`Đã chốt chính sách`** | Quyết định đã được chủ dự án chốt dứt khoát. |
| **`Đã chốt có điều kiện`** | Hướng đã được chủ dự án đồng ý nhưng bắt buộc thỏa mãn các điều kiện đi kèm trước khi triển khai. |
| **`Chi tiết còn chờ duyệt`** | Nội dung cụ thể (cấu hình/chi phí dịch vụ, payload cuối, điều kiện `PROD_*`/`STORAGE_*`, tương tác còn mở) cần chủ dự án duyệt riêng. |
| **`Chưa triển khai / Chưa kiểm chứng`** | Kế hoạch thay đổi mã, tiêu chí nghiệm thu, mục tiêu RPO/RTO và kế hoạch chuyển đổi/khôi phục — chưa chạy thực tế. |

---

## A. MỤC TIÊU VÀ PHẠM VI TRIỂN KHAI; PHẦN CHƯA LÀM

### 1. Phạm vi triển khai chính thức (khi có lệnh triển khai riêng)
- **Đợt 1 — Tài khoản, Phân quyền & Database PostgreSQL/Supabase thử nghiệm:**
  - Bỏ chế độ Guest ở khu quản trị (`app/(dashboard)/*` và `/`): mặc định yêu cầu đăng nhập khi vào khu quản trị; đăng ký/đăng nhập/đăng xuất thật bằng cookie phiên server (`HttpOnly`), chuẩn hóa & chặn trùng SĐT; quên mật khẩu do Admin hỗ trợ giai đoạn thử nghiệm; xử lý hết phiên giữa lúc đang thao tác; kiểm soát quyền sở hữu dữ liệu cá nhân/tổ chức ở phía server; cấp quyền `PLATFORM_ADMIN` riêng phía máy chủ.
  - **[QUY ĐỊNH CŨ — ĐÃ ĐƯỢC YÊU CẦU THAY THẾ NGÀY 25/11/2026, xem [PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)]** Giữ mở luồng mua hàng công khai (cửa hàng, giỏ hàng, đặt hàng, tra cứu đơn phù hợp cho khách không đăng nhập) kèm bảo vệ PII ở API công khai (`QD-09`, `QD-10`, `CD-06A/B`). *(Theo yêu cầu mới: khách vẫn xem cửa hàng/checkout công khai, nhưng bắt buộc đăng nhập/đăng ký khi xác nhận đặt đơn mới; đơn ẩn danh cũ vẫn giữ quyền xem qua link hợp lệ).*
  - Khởi tạo dữ liệu thử mới trên DB PostgreSQL/Supabase thử nghiệm riêng (`QD-01`, `QD-02`), giữ nguyên DB hiện tại & toàn bộ backup.
- **Đợt 2 — Ảnh QR cá nhân & Xác nhận thanh toán thủ công:**
  - Lưu ảnh QR cá nhân chung bản ghi `ActorPaymentAccount` với thông tin ngân hàng; bỏ cơ chế/nhãn xác minh ngân hàng; ảnh QR theo đơn bất biến không ghi đè cùng URL; giữ nguyên `payment_snapshot` gốc và hỗ trợ hướng dẫn thanh toán thay thế riêng có audit trail khi TK cũ ngừng dùng (`QD-08`).
  - Tách biệt người xác nhận tiền đơn bán hàng (chủ shop/người có quyền) và gói Hinex (`PLATFORM_ADMIN`); thao tác *"đã chuyển khoản"* của khách không tự `PAID`, không tự ghi sổ, không tự kích hoạt gói; bảo toàn quy tắc COD, đơn hủy đã thu tiền, sổ cái và khoản chờ đối soát.
- **Đợt 3 — Chuyển đổi gói, Add-on & Hóa đơn PDF:**
  - Đổi nút `"Nâng cấp gói"` → `"Chuyển đổi gói"` (nâng gói sau duyệt tiền, mở kỳ mới, không quy đổi ngày dư; hạ gói có hiệu lực cuối kỳ đã thanh toán cho cả gói tháng và gói năm).
  - Chờ 5 ngày theo `B1` (`GRACE_PERIOD_DAYS` sửa từ `7` về `5`), giữ ngày neo theo `QD-05`, bảo lưu `USAGE_PACK` (`QD-06A`), Add-on sức chứa kỳ hạn độc lập 1 tháng (`QD-06B`), chủ động gửi yêu cầu gia hạn Add-on (`QD-06C`), xét gia hạn Add-on tại thời điểm duyệt (`CD-03`), phiếu `PENDING_PAYMENT` hiệu lực 14 ngày (`CD-04A2`), chưa bật khóa mềm Usage (`QD-07 = A`), đếm `active_products` theo `products` chuẩn trong kho (`CD-07E`), `ENTERPRISE` hiển thị `"Liên hệ tư vấn"` (`CD-07F`).
  - Hóa đơn: xem chi tiết, In hóa đơn và Xuất file PDF.

### 2. Phần CHƯA LÀM (`Đề xuất — chưa triển khai`) & ĐÃ CHỐT BỎ
- **Chưa làm (`Đề xuất — chưa triển khai`):** Hạ tầng Production chính thức cho người dùng thật; UI nhập Giá vốn (`M06-UI`); Upload tệp đính kèm thật trong form RFQ (`M04-UI`) hoặc các luồng upload mới; Luồng Mời & phân quyền Nhân viên (`F01`); hệ thống ticket/màn quản lý yêu cầu hủy giao dịch `PAID`; cơ chế hoàn tiền/tạo số dư/ưu đãi/bù ngày tự động; tự phục hồi mật khẩu qua Email/SMS; bật khóa mềm chặn vượt hạn mức Usage sau này.
- **Đã chốt bỏ (KHÔNG đưa lại vào phạm vi):** Chế độ Guest vào khu quản trị Dashboard; Cổng thanh toán / Webhook báo có ngân hàng thật; API xác minh tài khoản ngân hàng thật.

---

## B. BẢNG `QD` / `CD` ĐÃ CHỐT KÈM ĐIỀU KIỆN

| Mã | Nội dung & Lựa chọn đã ghi nhận | Điều kiện đi kèm bắt buộc | Trạng thái |
| --- | --- | --- | --- |
| `QD-01` + `CD-01` | Chốt **Supabase Cloud Free** (giai đoạn thử nghiệm nội bộ), **Region Singapore**, dùng **Supabase Storage riêng** (private bucket cho tệp/QR) trong phạm vi luồng hiện có; sao lưu DB & nội dung tệp hằng ngày, giữ **14 ngày**. | Chỉ dùng dữ liệu thử, tách Production & DB hiện tại; không bổ sung upload RFQ/luồng mới; không coi backup DB đã gồm file Storage; sau triển khai phải kiểm tra khôi phục cả DB & tệp + đối chiếu liên kết ảnh/QR; RPO/RTO vẫn là mục tiêu chưa kiểm chứng; trình nâng Pro để duyệt khi vận hành thường xuyên/người dùng thật (không tự nâng hay phát sinh phí). **Nơi lưu backup & bảo vệ truy cập backup ở Mục F vẫn `Chi tiết còn chờ duyệt`.** | `Đã chốt có điều kiện` |
| `QD-02` | Chọn **A:** Khởi tạo dữ liệu thử mới trong DB mới. | Giữ nguyên DB hiện tại & toàn bộ backup; không tự nhận lại/gán dữ liệu cũ; **không phải lệnh xóa/reset**. Chuyển dữ liệu cũ sau này cần phạm vi, bảng ánh xạ và lệnh riêng. | `Đã chốt chính sách` |
| `QD-03` | Chọn **A:** Admin hỗ trợ đặt lại mật khẩu (giai đoạn thử nghiệm). | Xác minh người yêu cầu; mã dùng 1 lần có hạn; admin không xem được mật khẩu; chưa tích hợp Email/SMS; trước khi mở rộng người dùng sẽ trình duyệt phương án tự phục hồi. | `Đã chốt có điều kiện` |
| `QD-04` | Chọn **A:** Nâng gói sau khi Hinex duyệt tiền, mở kỳ mới, không quy đổi ngày dư. | Hiển thị rõ giá, kỳ cũ, kỳ mới và phần không quy đổi trước khi khách đồng ý; không tự `PAID`; xác nhận lặp idempotent (không cấp trùng quyền lợi, hóa đơn hay đổi lại chu kỳ). | `Đã chốt chính sách` |
| `QD-05` | Chọn **A:** Giữ ngày neo ban đầu (`31/01 → 28/29/02 → 31/03`). | Kỳ nối giữ mốc giờ cũ; nếu chính sách mở kỳ mới từ lúc duyệt tiền, thời điểm bắt đầu kỳ mới trở thành ngày neo mới và hiển thị rõ. | `Đã chốt chính sách` |
| `QD-06A` + `CD-02` | Chọn **B** (`QD-06A`) + **A** (`CD-02`): Bảo lưu lượt `USAGE_PACK` chưa dùng; trừ lượt trong gói nền trước, hết mới trừ `USAGE_PACK`. | Phân biệt lượt mua thêm với lượt gói nền; đổi gói/kỳ không xóa; dùng được trên `FREE` nếu `FREE` hỗ trợ nghiệp vụ đó; không tự mở khóa tính năng ngoài gói. | `Đã chốt chính sách` |
| `QD-06B` | Chọn **B:** Add-on sức chứa có kỳ hạn độc lập đủ 1 tháng từ lúc kích hoạt sau duyệt tiền. | Áp quy tắc ngày cuối tháng `QD-05`; hiển thị riêng ngày bắt đầu/hết hạn từng Add-on; không xóa khi đổi gói/về `FREE`; không xóa dữ liệu khi hết hạn; không tự mở tính năng ngoài gói nền. | `Đã chốt chính sách` |
| `QD-06C` + `CD-03` | Chọn **B** (`QD-06C`) + **B** (`CD-03`): Người dùng chủ động gửi yêu cầu gia hạn Add-on; xét tình trạng Add-on tại đúng thời điểm duyệt (`approved_at < addon_end` nối từ `addon_end`; `approved_at >= addon_end` mở mới 1 tháng từ `approved_at`). | Không tự gia hạn/tự thu tiền/tự `PAID`; idempotent khi duyệt lặp; không áp thay `QD-11` của gói nền; có thể vẫn có gián đoạn trước lúc duyệt (không mô tả "tránh hoàn toàn thiệt hại"/"an toàn tuyệt đối"); chưa tự bổ sung bù ngày/hoàn tiền cho Add-on. | `Đã chốt chính sách` |
| `QD-07` | Chọn **A:** Chưa bật khóa mềm theo Usage trong đợt này. | Usage chỉ hiển thị tham khảo, không chặn tạo mới/thu phí vượt ngưỡng; Add-on sức chứa chỉ thay đổi hạn mức ghi nhận & hiển thị (không bán/mô tả như đã thực thi chặn); vẫn áp quyền tính năng & hết hạn `QD-11`. | `Đã chốt chính sách` |
| `QD-08` | Chọn **A:** Giữ bất biến `payment_snapshot` gốc; ẩn QR/nút copy TK ngừng dùng; cho cung cấp hướng dẫn thanh toán thay thế riêng có audit trail. | Hướng dẫn thay thế phân biệt rõ với snapshot gốc; nhật ký ghi người đổi, thời điểm, nội dung trước/sau; không bắt buộc hủy đơn; bảo toàn đối chiếu nếu khách đã chuyển vào TK cũ. | `Đã chốt chính sách` |
| `QD-09` + `QD-10` + `CD-06A/B` | **Duyệt có điều kiện** hai mức API công khai theo Mục E: có token giữ tên, che SĐT & địa chỉ cấp Quận/Tỉnh; không token che thêm tên & chỉ trả bản rút gọn sau đối chiếu `Mã đơn + SĐT`; shop cấp lại link & thu hồi ngay token cũ. | Lọc/che tại server; mặc định loại ghi chú tự do, ghi chú nội bộ và tệp riêng; khi dữ liệu thiếu cấu trúc/không hợp lệ thì che an toàn, không fallback về dữ liệu gốc; dùng đúng `OrderStatus` hiện có; kiểm soát quyền truy cập ảnh QR bằng endpoint có xác thực + private bucket (Mục E.4 & F). **Cơ chế phục vụ QR (proxy vs signed URL) ở Mục E.4 vẫn `Chi tiết còn chờ duyệt`.** | `Đã chốt có điều kiện` |
| `QD-11` + `CD-05` | Chọn **B (`B1`)** (`QD-11`) + **Phương án 3** (`CD-05`): Chờ **5 ngày (`5 × 24 giờ`)** giữ quyền gói cũ rồi về `FREE`; trả đúng hạn/trong 5 ngày chờ nối kỳ cũ & giữ ngày neo; trả sau 5 ngày mở kỳ mới từ đúng lúc duyệt; giữ ngày neo, bù gián đoạn xử lý riêng khi được duyệt. | Mỗi kỳ 1 khoảng chờ; khách tự báo không kéo dài chờ/không tự `PAID`; chưa xây cơ chế ưu đãi/hoàn tiền/bù ngày tự động; không tự cộng ngày vào bảng tình huống; không xóa dữ liệu, không kẹt đơn đang có. | `Đã chốt chính sách` |
| `CD-04A1` | Chọn **A:** Giữ gói đích & lịch sử yêu cầu khi quyền sử dụng tạm về `FREE`. | Không đồng nghĩa phiếu thanh toán cũ có hiệu lực vô thời hạn. | `Đã chốt chính sách` |
| `CD-04A2` | Chọn **B:** Phiếu `PENDING_PAYMENT` có hiệu lực **14 ngày** từ lúc tạo. | Hạn phiếu 14 ngày & khoảng chờ 5 ngày là 2 mốc độc lập, không kéo dài lẫn nhau; phiếu còn hạn giữ giá; phiếu hết hạn giữ lịch sử & tạo phiếu mới theo giá hiện hành; trả trước hạn phiếu nhưng duyệt sau hạn → Admin đối chiếu `paid_at` để xử lý; tiền vào phiếu hết hạn/hủy → Admin đối chiếu, không tự kích hoạt/bỏ sót/hoàn tiền/tạo số dư. | `Đã chốt chính sách` |
| `CD-04B` | Chọn **A:** Hủy lịch hạ gói chưa thanh toán thì hủy phiếu chờ tương ứng, giữ lịch sử. | Nếu sau đó phát hiện tiền đã chuyển, chuyển Admin đối chiếu; không tự bỏ qua khoản tiền. | `Đã chốt chính sách` |
| `CD-04C` | Chọn **A:** Không áp dụng thêm 5 ngày chờ khi chủ động ngừng gia hạn/chọn về `FREE`; cho **xác nhận một lần** việc hủy gia hạn kèm lịch hạ gói và phiếu chưa trả liên quan. | Hiển thị rõ gói/lịch/phiếu bị hủy, ngày về `FREE` và quyền lợi còn lại; cập nhật đồng bộ có lịch sử đối chiếu; **kiểm tra lại trạng thái phía server lúc thực hiện** — nếu phiếu đã `PAID` thì **không được hủy** bằng luồng phiếu chưa trả (báo rõ để đối chiếu, không đổi kỳ đã trả); tiền chuyển sau đó vào phiếu hủy chuyển Admin đối chiếu; chưa xây ticket/hoàn tiền tự động. | `Đã chốt chính sách` |
| `CD-04D` | **Không cho tự hủy giao dịch `PAID`**; hướng dẫn liên hệ Admin xử lý riêng. | Chưa xây hệ thống ticket, màn quản lý yêu cầu hủy hay hoàn tiền tự động; khi chưa có quyết định chính thức, lịch/giao dịch đã `PAID` vẫn giữ và thực hiện; không tự tạo số dư, sửa/xóa hóa đơn hay hoàn tiền. | `Đã chốt chính sách` |
| `CD-07A` | Chọn **B:** Cho `FREE` mua mới `USAGE_PACK` cho nghiệp vụ `FREE` hỗ trợ. | Lượt mua thêm không tự mở khóa tính năng ngoài gói. | `Đã chốt chính sách` |
| `CD-07B` | Chọn **A** cho `PROD_*`/`STORAGE_*` (mọi gói kể cả `FREE` được mua mới) + giữ **B** cho `STORE_*` (`PRO+`) và `USER_*` (`STARTER+`). | Add-on chỉ tăng sức chứa, không mở tính năng ngoài gói nền; giữ quyết định chưa chặn Usage (`QD-07 = A`); mô tả rõ Add-on sức chứa chỉ thay đổi hạn mức ghi nhận/hiển thị, không khiến khách hiểu nhầm là bắt buộc mua mới được tạo tiếp sản phẩm; quyền mua mới khác quyền sử dụng Add-on còn hạn khi đổi gói. | `Đã chốt chính sách` |
| `CD-07C` | Chọn **A (giới hạn phạm vi):** Mọi gói có sức chứa được tải tệp trong các luồng hiện có được phép. | Không đồng nghĩa triển khai upload RFQ hay luồng upload mới; giới hạn định dạng/kích thước từng tệp tách khỏi việc chưa chặn tổng Usage. | `Đã chốt có điều kiện` |
| `CD-07D` + `CD-07F` | Giữ đủ 5 gói hiện có để hiển thị; `ENTERPRISE` hiển thị **`"Liên hệ tư vấn"`**, không tạo phiếu tự mua. | Không đồng nghĩa mọi gói đều có nút tự mua; không diễn giải `amount: 0` của `ENTERPRISE` thành miễn phí; không tự đặt giá/quyền/chu kỳ. | `Đã chốt chính sách` |
| `CD-07E` | Chọn **A:** Đếm sản phẩm chuẩn đang hoạt động trong kho (`products`), không đếm Offer/Menu *(đã sửa nội dung tài liệu cho đúng chính sách, chưa sửa mã)*. | **Quy tắc `product_status` đã sửa:** Chỉ `product_status === "ACTIVE"` được tính; **chỉ** sản phẩm cũ **thiếu trường `product_status` (`undefined`)** được tương thích thành `ACTIVE` khi đọc; **`null` và giá trị không hợp lệ KHÔNG được tự coi là `ACTIVE`**; `DRAFT`, `HIDDEN`, `DISCONTINUED`, `ARCHIVED` không tính là `ACTIVE`. Thống nhất với quy tắc được bán đã chốt; không để phép đo Usage tự mở rộng điều kiện bán; không chạy migration hoặc ghi đè dữ liệu cũ. | `Đã chốt chính sách` |

---

## C. BẢNG TÌNH HUỐNG GÓI NỀN, HẠ GÓI, GIA HẠN ADD-ON & PHIẾU THANH TOÁN

### 1. Quy ước mốc thời gian
- `UTC+7` (`+07:00`) chỉ dùng cho hiển thị/ví dụ (lưu UTC trong DB). Dùng khoảng nửa mở **`[start, end)`** (đúng `end` quyền cũ hết hiệu lực). Kỳ nối giữ mốc giờ kỳ cũ; kỳ mới từ lúc duyệt giữ đúng thời điểm duyệt thực tế (không lùi `00:00`). Khoảng chờ 5 ngày = `[end, end + 5 × 24 giờ)`. Hạn phiếu thanh toán = `[created_at, created_at + 14 × 24 giờ)` (độc lập với 5 ngày chờ).

### 2. Bảng tình huống Gói nền & Hạ gói *(Ví dụ: đang ở `BUSINESS`, kỳ cũ `[20/10 14:30, 20/11 14:30)`, 5 ngày chờ `[20/11 14:30, 25/11 14:30)`, gói đích `PRO`)*

| Tình huống | `paid_at` (đã đối chiếu) | `approved_at` | Gói / quyền thực tế theo từng khoảng | Gói đích & Trạng thái phiếu | Kỳ tính phí & Ngày neo |
| --- | --- | --- | --- | --- | --- |
| **1. Duyệt trước hết kỳ** | `14/11 10:00` | `15/11 09:00` | `[20/10 14:30, 20/11 14:30)`: giữ `BUSINESS` (không hạ sớm); từ `20/11 14:30`: `PRO` | `PRO` · `SCHEDULED_PAID` → `APPLIED`; phiếu `PAID` | `[20/11 14:30, 20/12 14:30)`, neo `20` |
| **2. Trả đúng hạn, duyệt TRONG chờ** | `19/11 16:00` | `23/11 11:00` | `[20/11 14:30, 23/11 11:00)`: `BUSINESS` (`B1`); từ `23/11 11:00`: `PRO` | `PRO` · phiếu `PAID`; `APPLIED` | `[20/11 14:30, 20/12 14:30)`, neo `20` |
| **3. Trả đúng hạn, duyệt SAU chờ** | `19/11 16:00` | `28/11 10:00` | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 28/11 10:00)`: `FREE`; từ `28/11 10:00`: `PRO` | `PRO` (giữ gói đích theo `CD-04A1`); phiếu `PAID` | `[20/11 14:30, 20/12 14:30)`, neo `20` *(giữ neo theo `CD-05` PA3; bù gián đoạn xử lý riêng khi duyệt)* |
| **4. Trả TRONG chờ, duyệt TRONG chờ** | `22/11 14:00` | `24/11 09:00` | `[20/11 14:30, 24/11 09:00)`: `BUSINESS` (`B1`); từ `24/11 09:00`: `PRO` | `PRO` · phiếu `PAID`; `APPLIED` | `[20/11 14:30, 20/12 14:30)`, neo `20` |
| **5. Trả TRONG chờ, duyệt SAU chờ** | `24/11 18:00` | `27/11 10:00` | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 27/11 10:00)`: `FREE`; từ `27/11 10:00`: `PRO` | `PRO` (giữ gói đích); phiếu `PAID` | `[20/11 14:30, 20/12 14:30)`, neo `20` *(giữ neo theo `QD-11` & `CD-05` PA3)* |
| **6. Trả & duyệt SAU chờ** *(đã về `FREE`)* | `29/11 09:00` | `29/11 15:00` | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 29/11 15:00)`: `FREE`; từ `29/11 15:00`: `PRO` | `PRO` (giữ gói đích; nếu phiếu cũ quá 14 ngày thì tạo phiếu mới theo giá hiện hành) | `[29/11 15:00, 29/12 15:00)`, **neo mới `29`** |
| **7. Chưa thanh toán** | Chưa có | Chưa có | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); từ `25/11 14:30`: `FREE` | Giữ gói đích `PRO` & lịch sử; phiếu `PENDING_PAYMENT` hết hạn sau 14 ngày từ lúc tạo (`EXPIRED`) | Chưa mở kỳ trả phí mới |
| **8. Hủy lịch hạ gói chưa trả** | Không áp dụng | Không áp dụng | Giữ `BUSINESS` đến `20/11 14:30` (không đồng nghĩa hủy gia hạn hay về `FREE`) | Lịch hạ & phiếu chờ `PRO` → `CANCELLED` (`CD-04B`); nếu sau phát hiện đã chuyển tiền → Admin đối chiếu | Theo chu kỳ `BUSINESS` hiện tại |
| **9. Chủ động hủy gia hạn / Chọn về `FREE`** | Không áp dụng | Không áp dụng | Giữ `BUSINESS` đến `20/11 14:30`; từ `20/11 14:30`: **`FREE` ngay (không áp 5 ngày chờ theo `CD-04C`)** | Không tự hủy kỳ đã `PAID`; nếu có lịch hạ gói trả phí khác phải xác nhận rõ ý định khách trước khi lưu | Không mở kỳ trả phí mới *(kỳ đã `PAID` vẫn giữ)* |
| **10. Muốn hủy sau khi đã `PAID` trước hạn** | `14/11 10:00` | `15/11 09:00` (`PAID`) | Giữ `BUSINESS` đến `20/11 14:30`; từ `20/11 14:30`: vẫn áp `PRO` khi chưa có quyết định xử lý chính thức | **Không cho tự hủy trên UI (`CD-04D`)**; hướng dẫn liên hệ Admin; không tự hoàn tiền/tạo số dư/sửa hóa đơn | Theo kỳ `PRO` đã `PAID` |

### 3. Bảng tình huống Gia hạn Add-on (`CD-03` — Phương án B, xét tại `approved_at`) *(Ví dụ hạn cũ `18/11 14:30`)*

| Tình huống | `paid_at` | `approved_at` | Quyền lợi thực tế sau duyệt | Ghi chú |
| --- | --- | --- | --- | --- |
| **Trả & duyệt trước hạn** | `15/11 10:00` | `16/11 09:00` | `[18/11 14:30, 18/12 14:30)` | Nối từ `addon_end` cũ |
| **Trả trước hạn, duyệt sau hạn** | `17/11 10:00` | `22/11 15:00` | Gián đoạn `[18/11 14:30, 22/11 15:00)`; mở mới `[22/11 15:00, 22/12 15:00)` | Có thể gián đoạn trước lúc duyệt; nhận đủ 1 tháng từ lúc kích hoạt |
| **Trả sau hạn** | `25/11 10:00` | `26/11 11:00` | `[26/11 11:00, 26/12 11:00)` | Mở mới đủ 1 tháng từ `approved_at` |
| **Duyệt lặp cùng giao dịch** | `15/11 10:00` | Lần 1 `16/11 09:00`; lặp `09:05` | Trả kết quả đã lưu `[18/11 14:30, 18/12 14:30)` | Idempotent: không cộng thêm tháng, không tạo trùng hóa đơn |

### 4. Bảng tình huống Phiếu thanh toán 14 ngày (`CD-04A2`)
- **Phiếu còn hạn (≤ 14 ngày):** Giữ nguyên giá đã chốt kể cả khi bảng giá thay đổi.
- **Phiếu hết hạn (> 14 ngày):** Chuyển `EXPIRED` (giữ lịch sử), khách muốn mua thì tạo phiếu mới theo giá hiện hành.
- **Khách chuyển tiền trước hạn phiếu, Hinex duyệt sau hạn phiếu:** Admin đối chiếu `paid_at` từ sao kê để xử lý, không chỉ căn cứ ngày duyệt mà từ chối.
- **Khách chuyển tiền sau hạn phiếu hoặc vào phiếu đã hủy:** Chuyển hàng đợi Admin đối chiếu (không tự kích hoạt, không bỏ sót khoản tiền, không tự hoàn tiền hay tạo số dư).

---

## D. BẢNG QUYỀN TỪNG GÓI & BẢNG QUYỀN KẾT HỢP

### 1. Bảng quyền từng gói (trích từ `lib/billing/plans-config.ts`, `lib/templates/entitlement.ts`)

| Quyền / Hạn mức hiển thị | `FREE` (`0đ`) | `STARTER` (`99k/tháng`) | `PRO` (`249k/tháng`) | `BUSINESS` (`499k/tháng`) | `ENTERPRISE` (`Liên hệ tư vấn`) |
| --- | --- | --- | --- | --- | --- |
| **Tự mua / đổi gói** | Có | Có | Có | Có | **Không** (`"Liên hệ tư vấn"`, `CD-07F`) |
| **Hạn mức hiển thị (GD / SP kho `ACTIVE` / Dung lượng / User / Store)** | `50` / `50` / `500 MB` / `1` / `1` | `300` / `300` / `3 GB` / `2` / `1` | `1.500` / `2.000` / `15 GB` / `5` / `3` | `5.000` / `10.000` / `50 GB` / `15` / `10` | Thỏa thuận (`null`) |
| **Offer / Request / Báo giá / Checkout QR / Ship** | `true` | `true` | `true` | `true` | `true` |
| **Tải tệp trong luồng hiện có (`CD-07C`)** | Có *(giới hạn phạm vi luồng hiện có)* | Có | Có | Có | Có |
| **Kho / Báo cáo / Phân quyền NV** | `BASIC` / `BASIC` / `NONE` | `BASIC` / `BASIC` / `BASIC` | `ADVANCED` / `ADVANCED` / `ADVANCED` | `ADVANCED` / `ADVANCED` / `ADVANCED` | `ADVANCED` |
| **Đa cửa hàng & Đa workspace** | `false` | `false` | `true` | `true` | `true` |
| **API / Xác thực GD / Business workflows** | `NONE` / `false` / `false` | `NONE` / `false` / `false` | `LIMITED` / `true` / `true` | `FULL` / `true` / `true` | `CUSTOM` / `true` / `true` |
| **Quyền MUA MỚI Add-on (`CD-07A`, `CD-07B`)** | `USAGE_PACK`, `PROD_*`, `STORAGE_*`: **Được** · `USER_*`/`STORE_*`: **Không** | `USAGE_PACK`, `PROD_*`, `STORAGE_*`, `USER_*`: **Được** · `STORE_*`: **Không** | `USAGE_PACK`, `PROD_*`, `STORAGE_*`, `USER_*`, `STORE_*`: **Được** | Giống `PRO` | Thỏa thuận |

### 2. Bảng quyền kết hợp (đã đồng bộ theo `QD-01`–`QD-11` & `CD-02`–`CD-07F` — `Chi tiết còn chờ duyệt` lần cuối)

| Trạng thái kết hợp | Quyền tính năng & sức chứa hiệu lực | Xem | Xử lý đơn cũ | Nhận đơn mới | Tạo SP | Tải tệp *(luồng hiện có)* | Dùng Add-on / lượt | Căn cứ |
| --- | --- | :---: | :---: | :---: | :---: | :---: | --- | --- |
| **1. Gói còn hạn + Usage vượt ngưỡng** | Tính năng gói hiện tại + cảnh báo Usage (tham khảo) | Được | Được | Được | Được *(QD-07)* | Được *(CD-07C)* | Cộng hạn mức hiển thị; trừ gói nền trước rồi `USAGE_PACK` (`CD-02`) | `QD-07`, `CD-02`, `CD-07C` |
| **2. Đang chờ 5 ngày (`B1`) + Usage vượt ngưỡng** | Giữ tạm tính năng gói cũ 5 ngày + cảnh báo hạn & Usage | Được | Được | Được | Được *(QD-07)* | Được *(CD-07C)* | Giữ bình thường trong 5 ngày chờ | `QD-11`, `QD-07` |
| **3. Về `FREE` + Add-on sức chứa còn hạn** | Tính năng `FREE` (`multi_store: false`, `roles: NONE`); sức chứa hiển thị = `FREE` + Add-on *(không mở tính năng ngoài `FREE`)* | Được | Được | Được *(mức `FREE`)* | Được *(QD-07)* | Được *(CD-07C)* | `PROD_*`/`STORAGE_*` tính sức chứa hiển thị; `STORE_*`/`USER_*` không tự mở tính năng ngoài `FREE` | `QD-11`, `QD-06B`, `QD-07` |
| **4. Về `FREE` + `USAGE_PACK` còn dư** | Tính năng `FREE`; bảo lưu lượt `USAGE_PACK` | Được | Được | Được *(mức `FREE`)* | Được *(QD-07)* | Được *(CD-07C)* | Được dùng cho nghiệp vụ `FREE` hỗ trợ (`QD-06A`) & được mua mới cho nghiệp vụ `FREE` hỗ trợ (`CD-07A`) | `QD-06A`, `CD-07A` |
| **5. Về `FREE` + vượt ngưỡng + Add-on/lượt còn hiệu lực** | Tính năng `FREE`; sức chứa hiển thị + Add-on; cảnh báo vượt ngưỡng; bảo lưu `USAGE_PACK` | Được | Được | Được *(mức `FREE`)* | Được *(QD-07)* | Được *(CD-07C)* | Tổng hợp dòng 3 & 4 | `QD-11`, `QD-06A/B`, `QD-07` |
| **6. Add-on hết hạn nhưng dữ liệu vượt sức chứa** | Tính năng gói nền; **không xóa dữ liệu**; cảnh báo vượt ngưỡng | Được | Được | Được | Được *(QD-07)* | Được *(CD-07C)* | Dừng cộng sức chứa hiển thị; người dùng chủ động gửi yêu cầu gia hạn, chỉ gia hạn sau khi Hinex xác nhận tiền | `QD-06B/C`, `QD-07` |
| **7. Có lịch hạ gói + Add-on còn hạn** | Trước hết kỳ: giữ gói cũ; sau hết kỳ: theo Mục C.2 + giữ nguyên Add-on còn hạn trong phạm vi gói hiệu lực | Được | Được | Được | Được *(QD-07)* | Được *(CD-07C)* | Không bị xóa khi hạ gói | `CD-04`, `QD-06A/B` |
| **8. Trả đúng hạn, Hinex chưa duyệt — Trong 5 ngày chờ** | Giữ tạm tính năng gói cũ (`B1`) + nhãn chờ đối chiếu (không tự `PAID`, không kéo dài chờ) | Được | Được | Được | Được | Được *(CD-07C)* | Giữ bình thường | `QD-11` |
| **9. Trả đúng hạn, Hinex chưa duyệt — Vượt quá 5 ngày chờ** | Tại đúng `end + 5 ngày` về `FREE` (chịu gián đoạn tới lúc duyệt); duyệt xong nối kỳ cũ & giữ ngày neo (`CD-05` PA3) | Được | Được | Được *(mức `FREE`)* | Được *(QD-07)* | Được *(CD-07C)* | Theo dòng 3 & 4 khi tạm ở `FREE` | `QD-11`, `CD-05` |

---

## E. HAI PAYLOAD API CÔNG KHAI CUỐI CÙNG & BẢNG TRƯỜNG (`Chi tiết còn chờ duyệt`)

> **Căn cứ `OrderStatus` thực tế từ `types/index.ts#L679`:** `'NEW' | 'CONFIRMED' | 'PREPARING' | 'DELIVERING' | 'COMPLETED' | 'CANCELLED'` *(không dùng `PENDING`)*.
> **Nguyên tắc bắt buộc:** Che/lọc tại **server**; mặc định **loại bỏ ghi chú tự do, ghi chú nội bộ và tệp riêng** khỏi API công khai (chỉ trả tệp/nội dung đã xác định rõ là công khai); mẫu che chịu lỗi độ dài/định dạng thực tế để không bao giờ lộ trường gốc; quyền xem của chủ shop tách riêng phía server.

### 1. Payload A — Có token hợp lệ (`QD-09` mức 2, token giả `tok_demo_redacted_example`)
```json
{
  "access_level": "TOKEN_LEVEL_2",
  "order_number": "ORD-20261120-0042",
  "order_status": "PREPARING",
  "payment_status": "UNPAID",
  "created_at": "2026-11-20T03:15:00Z",
  "updated_at": "2026-11-20T04:00:00Z",
  "customer": {
    "name": "Nguyễn Văn A",
    "phone_masked": "090***4567",
    "shipping_address_masked": "Quận 1, TP. Hồ Chí Minh"
  },
  "items": [
    {
      "product_name": "Cà phê rang xay 500g",
      "variant_name": "Pha phin",
      "quantity": 2,
      "unit_price": 150000,
      "line_total": 300000
    }
  ],
  "pricing": {
    "subtotal": 300000,
    "shipping_fee": 25000,
    "total_amount": 325000,
    "currency": "VND"
  },
  "payment": {
    "method": "BANK_TRANSFER",
    "claim_status": "NONE",
    "active_instruction": {
      "is_replacement": false,
      "bank_name": "Vietcombank",
      "account_number": "1012345678",
      "account_holder": "NGUYEN VAN SHOP",
      "qr_image_url": "/api/orders/ORD-20261120-0042/payment-qr?v=1",
      "transfer_content": "ORD-20261120-0042"
    }
  },
  "timeline": [
    { "status": "NEW", "at": "2026-11-20T03:15:00Z", "label": "Đơn hàng mới" },
    { "status": "CONFIRMED", "at": "2026-11-20T03:30:00Z", "label": "Shop đã xác nhận" },
    { "status": "PREPARING", "at": "2026-11-20T04:00:00Z", "label": "Shop đang chuẩn bị hàng" }
  ]
}
```

### 2. Payload B — Không có token (sau đối chiếu `Mã đơn + SĐT`, bản rút gọn)
```json
{
  "access_level": "LOOKUP_SUMMARY",
  "order_number": "ORD-20261120-0042",
  "order_status": "PREPARING",
  "payment_status": "UNPAID",
  "updated_at": "2026-11-20T04:00:00Z",
  "total_amount": 325000,
  "currency": "VND",
  "customer": {
    "name_masked": "Nguyễn V** A",
    "phone_masked": "090***4567",
    "shipping_address_masked": "Quận 1, TP. Hồ Chí Minh"
  },
  "timeline_summary": {
    "status": "PREPARING",
    "label": "Shop đang chuẩn bị hàng",
    "updated_at": "2026-11-20T04:00:00Z"
  }
}
```

### 3. Bảng trường được phép trả & quy tắc che (`Chi tiết còn chờ duyệt`)
| Trường dữ liệu | Có token (Mức 2) | Không token | Mức che / lược bỏ | Lý do |
| --- | :---: | :---: | --- | --- |
| `order_number`, `order_status` *(dùng đúng enum `NEW..CANCELLED`)*, `payment_status` | Có | Có | Không che | Theo dõi trạng thái cốt lõi |
| `items` (tên món, biến thể, SL, đơn giá, thành tiền) | Có | **Không** | Lược bỏ khi không token | Bản rút gọn theo `QD-09` |
| `pricing` (`subtotal`, `shipping_fee`, `total_amount`) | Đầy đủ | Chỉ `total_amount` | Rút gọn khi không token | Đủ đối chiếu tổng tiền |
| `payment.active_instruction` *(QR & STK hiện hành theo `QD-08`)* | Có *(ẩn QR/copy nếu TK ngừng dùng; endpoint QR bắt buộc kiểm tra quyền theo Mục E.4)* | **Không** *(và bị chặn lấy QR qua endpoint phụ)* | Lược bỏ khi không token; URL QR không tự chứng minh quyền | Tránh lộ hướng dẫn CK & chống vượt quyền qua URL |
| `timeline` | Danh sách mốc | Chỉ `timeline_summary` | Rút gọn khi không token | Tránh lộ chi tiết nội bộ |
| `customer.name` | Giữ tên khách | `name_masked` | Che tên khi không token *(fallback an toàn nếu tên 1 từ → giữ ký tự đầu + `***`)* | Tuân thủ `CD-06B` |
| `customer.phone_masked` | Có | Có | **Che ở cả 2 chế độ** (`090***4567`; nếu SĐT ngắn/lỗi định dạng → che an toàn, không bao giờ fallback về SĐT gốc) | Tuân thủ `QD-09` & `CD-06B` |
| `customer.shipping_address_masked` | Có | Có | **Chỉ giữ Quận/Huyện, Tỉnh/Thành** ở cả 2 chế độ (nếu thiếu cấu trúc/không hợp lệ → `"Đã ẩn địa chỉ chi tiết"`, không fallback về chuỗi gốc) | Tránh lỗi masking làm lộ địa chỉ gốc |
| Ghi chú tự do, ghi chú nội bộ, tệp riêng | **Loại bỏ mặc định** | **Loại bỏ mặc định** | Không xuất ra API công khai trừ khi có danh mục công khai được duyệt riêng | Chống rò rỉ PII lồng trong ghi chú/tệp |
| ID nội bộ (`id`, `owner_user_id`, `actor_id`, `store_id`, `payment_account_id`, `public_access_token`, `payment_snapshot` gốc) | **Loại bỏ** | **Loại bỏ** | Không bao giờ xuất ra API công khai | Bảo mật kiến trúc & bí mật token |

### 4. Quyền truy cập ảnh QR (`Đã chốt nguyên tắc`; cơ chế phục vụ `Chi tiết còn chờ duyệt`)
- **Các nguyên tắc bắt buộc:**
  1. **URL QR theo đơn không tự chứng minh người truy cập có quyền xem** — chỉ biết `order_number` hoặc đường dẫn URL là **không đủ** để tải ảnh QR.
  2. **Endpoint phục vụ QR (`/api/orders/[order_number]/payment-qr`) bắt buộc kiểm tra quyền phía server** tương ứng với người được phép xem hướng dẫn thanh toán: *(i)* chủ shop/người có quyền sở hữu cửa hàng qua phiên server, hoặc *(ii)* người mua mang **token hợp lệ** (chưa bị thu hồi) của chính đơn đó (truyền qua header/cookie phiên xác thực, không ghi token thật vào log, ảnh chụp hay tài liệu bằng chứng).
  3. **Chế độ tra cứu không token bị chặn lấy QR** ở cả payload chính lẫn endpoint phụ (trả `401/403`).
  4. **Tuyệt đối không dùng bucket/file public** trên Supabase Storage cho ảnh QR hay tệp riêng (bắt buộc dùng **private bucket** để không làm vô hiệu giới hạn truy cập của endpoint).
  5. **Tài khoản đã ngừng sử dụng (`QD-08`)** không tiếp tục được cấp QR cũ như hướng dẫn thanh toán hiện hành; ảnh và `payment_snapshot` gốc vẫn được giữ nguyên trong private bucket (không xóa, không ghi đè cùng khóa lưu trữ) để chủ shop/Admin có quyền đối chiếu lịch sử.
- **Cơ chế kỹ thuật đã chốt (`Đã chốt chính sách`):**
  - **Server Proxy kiểm tra quyền tại mỗi lượt tải (`/api/orders/[order_number]/payment-qr`):** Endpoint kiểm tra token hợp lệ (hoặc session chủ shop) + trạng thái tài khoản (`active` vs `inactive`) ngay tại thời điểm request, đọc trực tiếp từ **private bucket** Supabase Storage và stream ảnh về với `Cache-Control: private, no-store` — đảm bảo thu hồi quyền tức thì khi xoay token (`QD-10`) hoặc ngừng dùng TK cũ (`QD-08`). *(Không dùng Signed URL dài hạn hay bucket public).*

---

## F. PHƯƠNG ÁN HẠ TẦNG THỬ NGHIỆM SUPABASE CLOUD & BACKUP (`CD-01` — `Đã chốt có điều kiện`)

- **Cấu hình đã chốt cho giai đoạn thử nghiệm nội bộ (`CD-01`):**
  - **Nền tảng & Gói:** **Supabase Cloud Free (`$0/tháng`)**, **Region Singapore (`ap-southeast-1`)**.
  - **Phạm vi dùng:** PostgreSQL DB (500 MB, tự ngủ sau 7 ngày không hoạt động, không có auto-backup của Supabase) + **Supabase Storage riêng (private bucket cho ảnh QR/tệp riêng)** trong phạm vi các luồng hiện có được phép (**không** bổ sung upload RFQ hay luồng mới). Chưa dùng Supabase Auth/Realtime/Edge Functions.
  - **Tách dữ liệu:** Chỉ dùng dữ liệu thử; tách hoàn toàn khỏi Production và **không chạm `E:\Ai\code\hinex-local\data\server-db.json` cùng thư mục `data\fixture-backups\`**.
  - **Nâng cấp gói:** Chỉ trình nâng Pro (từ `$25/tháng`, tham khảo `supabase.com/pricing` ngày `20/11/2026`) để chủ dự án duyệt khi cần vận hành thường xuyên hoặc phục vụ người dùng thật — **không tự nâng gói hay phát sinh chi phí**.
- **Chính sách sao lưu & Nơi lưu trữ backup (`Đã chốt chính sách`):**
  - **Tần suất, nơi lưu & lưu giữ:** Sao lưu **cả DB (`pg_dump`) và toàn bộ nội dung tệp Storage hằng ngày**, giữ **14 ngày** tại **`E:\Ai\backups\hinex-staging\YYYY-MM-DD\`** (tách ngoài mã nguồn & repo Git, phân quyền riêng cho tài khoản quản trị, không chia sẻ công khai, khuyến nghị nén mã hóa; toàn bộ secret kết nối lưu trong `.env.local` ngoài Git). **Lưu ý bắt buộc:** Không coi backup DB đã bao gồm nội dung file Storage.
  - **Mục tiêu RPO/RTO & Kiểm tra khôi phục (`Chưa kiểm chứng`):** RPO 24 giờ và RTO 15–60 phút vẫn chỉ là **mục tiêu đề xuất chưa kiểm chứng** cho tới khi có bằng chứng thực chạy. Sau khi được triển khai, bắt buộc kiểm tra khôi phục **cả DB và nội dung tệp Storage** sang môi trường rỗng thứ 2, đối chiếu đầy đủ số bản ghi các bảng lõi và xác minh liên kết ảnh sản phẩm/QR hoạt động đúng.

---

## G. DANH SÁCH THAY ĐỔI DỰ KIẾN & TIÊU CHÍ NGHIỆM THU (`Chưa triển khai / Chưa kiểm chứng`)

1. **Đợt 1 (Auth & DB PostgreSQL/Supabase thử nghiệm):**
   - *Thay đổi dự kiến:* Schema SQL quan hệ (`users`, `sessions`, `organizations`, `stores`, `products`, `offers`, `orders`, `ledger`, `expenses`, `payment_accounts`, `subscriptions`, `billing_orders`, `billing_invoices`, `audit_logs`); lớp truy cập DB thay thế/song song cho môi trường thử nghiệm; API `/api/auth/*` (register, login, logout, me, admin password reset); middleware & kiểm tra quyền sở hữu phía server cho toàn bộ khu quản trị; tách API tra cứu công khai lọc/che PII tại server (`CD-06A/B`) + xoay/thu hồi token (`QD-10`).
   - *Tiêu chí nghiệm thu dự kiến:* Chưa đăng nhập vào `/` chuyển `/login`; 2 tài khoản độc lập tách dữ liệu 100%; đăng xuất xóa sạch phiên server; ~~khách nhận link shop vẫn đặt đơn không cần đăng nhập~~ **[QUY ĐỊNH CŨ — ĐÃ ĐƯỢC YÊU CẦU THAY THẾ NGÀY 25/11/2026 bởi phương án tài khoản người mua tại [PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-TAI-KHOAN-NGUOI-MUA.md)]**; API công khai không chứa SĐT/địa chỉ gốc hay ID nội bộ; `tsc` 0 lỗi, unit test + E2E pass.
2. **Đợt 2 (Ảnh QR cá nhân & Xác nhận thanh toán thủ công):**
   - *Thay đổi dự kiến:* Upload ảnh QR cá nhân vào `ActorPaymentAccount`, bỏ nhãn xác minh ngân hàng; ảnh QR bất biến theo `asset_id` mới; `payment_snapshot` gốc bất biến + `active_payment_instruction` thay thế có audit trail (`QD-08`); tách trường phụ `payment_claim` cho *"Khách báo đã chuyển"*; tách quyền `PLATFORM_ADMIN` duyệt gói Hinex vs chủ shop duyệt đơn bán hàng; idempotency chống duyệt lặp.
   - *Tiêu chí nghiệm thu dự kiến:* Đổi QR không làm đổi đơn cũ; TK ngừng dùng ẩn QR/nút copy & không cấp QR cũ; endpoint QR chặn truy cập không có quyền/không token (chỉ biết mã đơn hoặc URL trả `401/403`); private bucket không lộ ảnh công khai; kiểm tra khôi phục cả DB & tệp Storage khớp liên kết ảnh/QR; khách tự báo chuyển không đổi `PAID` hay ghi `Ledger`; bảo toàn đối chiếu tiền/kho `M0–M10`.
3. **Đợt 3 (Chuyển đổi gói, Add-on & Hóa đơn PDF):**
   - *Thay đổi dự kiến:* UI `"Chuyển đổi gói"` (nâng/hạ gói, `ENTERPRISE` hiện `"Liên hệ tư vấn"`); đồng bộ `GRACE_PERIOD_DAYS = 5`; logic chu kỳ theo `QD-04`, `QD-05`, `QD-11`, `CD-02`, `CD-03`, `CD-04A1/A2/B/C/D`, `CD-05`; sửa đếm `active_products` theo `products` (`product_status === "ACTIVE"` và chỉ tương thích dữ liệu cũ thiếu trường `undefined`, **không** coi `null`/giá trị lỗi là `ACTIVE` — `CD-07E`); giữ tắt khóa mềm Usage (`QD-07 = A`); modal xem chi tiết, In & Xuất PDF hóa đơn.
   - *Tiêu chí nghiệm thu dự kiến:* Đủ 10 tình huống gói nền/hạ gói + 4 tình huống Add-on + idempotency + xác nhận 1 lần hủy gia hạn kèm kiểm tra lại trạng thái `PAID` phía server (`CD-04C`) + không tái phát lỗi mất Add-on khi đổi gói + in/xuất PDF hóa đơn sạch.

---

## H. KẾ HOẠCH CHUYỂN ĐỔI / KHÔI PHỤC BẢO TOÀN DỮ LIỆU HIỆN TẠI (`Chưa thực hiện`)

- **Bảo toàn tuyệt đối dữ liệu hiện có:** Giữ nguyên tệp `E:\Ai\code\hinex-local\data\server-db.json` và toàn bộ thư mục `E:\Ai\code\hinex-local\data\fixture-backups\`.
- **Khởi tạo DB thử nghiệm mới hoàn toàn tách biệt (`QD-02 = A`):** Toàn bộ Đợt 1 chạy trên DB PostgreSQL/Supabase mới sạch `0` bản ghi; không tự động nhập hay gán dữ liệu cũ cho bất kỳ tài khoản nào.
- **Nếu sau này có lệnh riêng chuyển dữ liệu cũ:** Chỉ thực hiện khi có phạm vi cụ thể, bảng ánh xạ tường minh cho toàn bộ đồ thị dữ liệu liên quan, sao lưu trước thao tác, đối chiếu số lượng & tiền/kho trước–sau và kế hoạch rollback nguyên vẹn.

---

## I. TRẠNG THÁI CHỐT PHƯƠNG ÁN & CHUYỂN SANG DUYỆT KẾ HOẠCH ĐỢT 1

### 1. Tình trạng chốt phương án sử dụng
- Toàn bộ yêu cầu sử dụng (`QD-01`–`QD-11`, `CD-01`–`CD-07F`, Server Proxy kiểm tra quyền mỗi lượt tải QR và backup hằng ngày giữ 14 ngày tại `E:\Ai\backups\hinex-staging\`) đã được **chốt đầy đủ**.
- Kế hoạch triển khai chi tiết riêng cho **Đợt 1 (Tài khoản, đăng nhập & lưu dữ liệu server)** đã được lập tại **[KE-HOACH-TRIEN-KHAI-DOT-1-TAI-KHOAN-VA-DATABASE.md](file:///E:/Ai/code/hinex-local/docs/KE-HOACH-TRIEN-KHAI-DOT-1-TAI-KHOAN-VA-DATABASE.md)** — **đang chờ chủ dự án duyệt kế hoạch và ra lệnh triển khai riêng**.

### 2. Đối chiếu mâu thuẫn & điểm kỹ thuật lệch mã nguồn hiện tại
- **Không còn mâu thuẫn chính sách nào** giữa toàn bộ `QD-01`–`QD-11` và `CD-01`–`CD-07F`.
- **3 điểm kỹ thuật trong mã nguồn hiện tại cần đồng bộ khi có lệnh triển khai (chưa sửa mã lúc này):**
  1. `lib/billing/plans-config.ts#L14`: `GRACE_PERIOD_DAYS: 7` → sửa về `5` theo `QD-11`.
  2. `lib/billing/addons-config.ts`: mở `TX_*` cho `FREE` (`CD-07A`) và nâng `STORE_*` lên `PRO+`, `USER_*` lên `STARTER+` (`CD-07B`).
  3. `lib/billing/usage-calculator.ts#L86-89`: đổi nguồn đếm `active_products` sang `products` chuẩn trong kho (`product_status === "ACTIVE"`, chỉ tương thích dữ liệu cũ thiếu trường `undefined` thành `ACTIVE`; `null` & giá trị không hợp lệ **không** tính là `ACTIVE` — `CD-07E`).
