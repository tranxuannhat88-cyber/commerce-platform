# Phương Án Nâng Cấp — Bản Đọc Nhanh (Lưu Trữ Lịch Sử Rà Soát)

> **TÀI LIỆU ĐẦU MỐI HIỆN HÀNH:** Toàn bộ phương án nâng cấp cuối (gồm đủ mục `A–I`, bảng `QD/CD` đã chốt kèm điều kiện, bảng tình huống, bảng quyền kết hợp, 2 payload API cuối và phương án hạ tầng Supabase) đã được hợp nhất tại **[PHUONG-AN-NANG-CAP-CHINH-THUC.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-NANG-CAP-CHINH-THUC.md)**. File này giữ nguyên lịch sử rà soát để đối chiếu.

- **Cập nhật:** 2026-11-20 (Lần rà soát 11 — Hợp nhất sang tài liệu đầu mối `PHUONG-AN-NANG-CAP-CHINH-THUC.md`)
- **Trạng thái thực thi:** **CHỈ CẬP NHẬT TÀI LIỆU — CHƯA CÓ LỆNH TRIỂN KHAI.** Không sửa mã, không chạy dự án/kiểm thử, không cài dịch vụ, không thay đổi cấu hình hay dữ liệu và không đụng vào bản kiểm thử của Codex.

---

## PHẦN I — BẢNG A: CHÍNH SÁCH ĐÃ CHỐT (`Đã chốt chính sách` — Không hỏi lại)

- **`QD-01` (B):** PostgreSQL / Supabase ngay Đợt 1 trên môi trường thử nghiệm riêng (trình đề xuất hạ tầng chi tiết ở `CD-01` trước khi tạo dịch vụ).
- **`QD-02` (A):** Khởi tạo dữ liệu thử mới trong DB mới; giữ nguyên DB hiện tại & backup (**không phải lệnh xóa/reset**).
- **`QD-03` (A):** Admin hỗ trợ đặt lại mật khẩu giai đoạn thử nghiệm (xác minh người yêu cầu, mã 1 lần có hạn, admin không xem mật khẩu).
- **`QD-04` (A):** Nâng gói sau khi Hinex duyệt tiền, mở kỳ mới, không quy đổi ngày dư (hiện rõ trước khi đồng ý; chống lặp).
- **`QD-05` (A):** Giữ ngày neo ban đầu (`31/01 → 28/29/02 → 31/03`); nếu mở kỳ mới từ lúc duyệt thì thời điểm bắt đầu kỳ mới thành ngày neo mới.
- **`QD-06A` (B):** Bảo lưu lượt `USAGE_PACK` chưa dùng; tách lượt gói nền; dùng được trên `FREE` nếu `FREE` hỗ trợ nghiệp vụ đó; không mở tính năng ngoài gói.
- **`QD-06B` (B):** Add-on sức chứa có kỳ hạn độc lập đủ 1 tháng từ lúc kích hoạt sau duyệt tiền; không xóa khi đổi gói/về `FREE`; không xóa dữ liệu khi hết hạn; không mở tính năng ngoài gói.
- **`QD-06C` (B):** Người dùng chủ động gửi yêu cầu gia hạn Add-on; chỉ gia hạn sau khi Hinex xác nhận tiền (không tự gia hạn, không tự thu tiền, không tự `PAID`).
- **`QD-07` (A):** Chưa bật khóa mềm theo Usage trong đợt này (chỉ hiển thị tham khảo; Add-on sức chứa chỉ thay đổi hạn mức ghi nhận & hiển thị, không bán/mô tả như đã thực thi chặn).
- **`QD-08` (A):** Giữ nguyên `payment_snapshot` gốc; ẩn QR/nút copy TK ngừng dùng; cho cung cấp hướng dẫn thanh toán thay thế riêng có audit trail (người đổi, thời điểm, trước/sau); không bắt buộc hủy đơn; giữ đối chiếu nếu khách đã chuyển vào TK cũ.
- **`QD-09` (Mức 2) & `QD-10` (B):** Có token hợp lệ vẫn che bớt SĐT/địa chỉ; không token chỉ xem bản rút gọn sau đối chiếu `Mã đơn + SĐT` (API công khai lọc/che ngay tại server); shop được cấp lại link sau đối chiếu đúng khách và thu hồi ngay token cũ; cấm đưa token/PII đầy đủ vào log & bằng chứng.
- **`QD-11` (B — `B1`):** Chờ **5 ngày** (`5 × 24 giờ` tính từ đúng thời điểm hết kỳ) giữ quyền lợi gói cũ, sau đó về `FREE` nếu chưa duyệt tiền. **Trả đúng hạn (đã đối chiếu) hoặc trả trong 5 ngày chờ → nối kỳ cũ & giữ ngày neo.** **Trả sau 5 ngày chờ khi đã về `FREE` → mở kỳ mới từ đúng thời điểm duyệt** (không lùi về `00:00`). Hạ gói chỉ áp khi hết kỳ đã trả. *(Lưu ý kỹ thuật: cấu hình `GRACE_PERIOD_DAYS: 7` trong mã hiện tại là việc kỹ thuật cần sửa về `5` khi triển khai, không phải câu hỏi mới.)*

---

## PHẦN II — BẢNG B: CÁC `CD` NHÁNH THỰC SỰ CÒN CHỜ BẠN QUYẾT ĐỊNH (`Chờ tôi chốt`)

*(Mỗi dòng chỉ 1 lựa chọn cụ thể; mọi khuyến nghị đều là **`Đề xuất`**, chưa phải quyết định bạn đã duyệt. Bảng tình huống `CD-04` 11 dòng đầy đủ & Bảng quyền kết hợp xem tại [BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md](file:///E:/Ai/code/hinex-local/docs/BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md).)*

| Mã nhánh | Câu hỏi cần chốt | Các lựa chọn | Anti khuyến nghị *(Đề xuất)* | Ảnh hưởng | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `CD-01` | Hạ tầng PostgreSQL/Supabase thử nghiệm (`QD-01`) | **A:** Supabase Cloud thử nghiệm riêng · **B:** PostgreSQL local/Docker | Trình bản đề xuất hạ tầng chi tiết (chi phí, phân quyền, backup/restore) trước khi tạo dịch vụ | Chi phí, bảo mật & khôi phục | `Chờ tôi chốt` |
| `CD-02` | Thứ tự trừ lượt gói nền vs `USAGE_PACK` (`QD-06A`) | **A:** Trừ lượt gói nền trước, hết mới trừ `USAGE_PACK` · **B:** Trừ `USAGE_PACK` trước | **A** (không tiêu hao lượt bảo lưu sớm) | Logic trừ lượt & số dư | `Chờ tôi chốt` |
| `CD-03` | Gia hạn Add-on sức chứa: xét còn hạn/hết hạn theo lúc trả tiền (`paid_at`) hay lúc duyệt (`approved_at`)? | **A:** Xét theo `paid_at` · **B:** Xét theo `approved_at` (còn hạn nối `addon_end`, hết hạn mở kỳ mới từ `approved_at`) | **B** (tránh duyệt muộn làm khách mất gần hết kỳ nối; chống lặp) | Thời hạn thực tế của Add-on | `Chờ tôi chốt` |
| `CD-04A1` | Khi hết 5 ngày chờ tạm về `FREE`, giữ hay đóng **gói đích & lịch sử hạ gói**? | **A:** Giữ nguyên gói đích & lịch sử · **B:** Đóng bắt chọn lại | **A** (không tự xóa ý định hạ gói) | Lịch sử hạ gói | `Chờ tôi chốt` |
| `CD-04A2` | **Thời hạn hiệu lực của phiếu thanh toán (`PENDING_PAYMENT`)** giữ giá bao lâu? | **A:** 7 ngày · **B:** 14 ngày · **C:** 30 ngày *(tiền đến muộn / vào phiếu hủy chuyển Admin đối chiếu, không tự `PAID`/hoàn tiền/tạo số dư)* | **B (14 ngày)** (đủ rộng cho duyệt tay, không treo giá cũ quá lâu) | Khóa giá phiếu & xử lý tiền đến muộn | `Chờ tôi chốt` |
| `CD-04B` | Hủy lịch hạ gói chưa trả tiền có tự hủy phiếu `PENDING_PAYMENT` tương ứng không? | **A:** Tự hủy phiếu chờ · **B:** Giữ phiếu hủy riêng | **A** (tránh Admin duyệt nhầm phiếu cũ) | Hàng đợi duyệt tiền Admin | `Chờ tôi chốt` |
| `CD-04C` | Chủ động hủy gia hạn có áp 5 ngày chờ `B1` không & tương tác lịch hạ / kỳ đã `PAID`? | **(1)** Không chờ 5 ngày (về `FREE` ngay hết kỳ) hay **(2)** Vẫn chờ 5 ngày *(kỳ đã `PAID` không bị hủy)* | **(1)** không chờ 5 ngày vì khách chủ động dừng | Quyền lợi sau hết kỳ khi hủy gia hạn | `Chờ tôi chốt` |
| `CD-04D` | Yêu cầu hủy sau khi đã thanh toán trước hạn (`PAID`) | **A:** Khóa tự hủy trên UI, cho gửi yêu cầu để Admin xem xét thủ công (lịch đã `PAID` vẫn giữ khi chưa giải quyết) · **B:** Không cho hủy sau khi đã `PAID` | **A** (tách ghi nhận yêu cầu vs chấp thuận hủy; không tự hoàn tiền/tạo số dư/sửa hóa đơn) | Xử lý ngoại lệ & hóa đơn đã xuất | `Chờ tôi chốt` |
| `CD-05` | Bù gián đoạn khi Hinex duyệt chậm vượt 5 ngày chờ | **1:** Không bù · **2A:** Cộng bù & đổi ngày neo · **2B:** Cộng bù riêng kỳ này · **3:** Giữ ngày neo, xử lý bù riêng khi được duyệt | **Phương án 3** (chưa xây cơ chế ưu đãi/hoàn tiền tự động) | Ngày neo & xử lý duyệt chậm | `Chờ tôi chốt` |
| `CD-06A` | Danh sách trường chính xác API công khai trả về (lọc/che ngay tại server — xem 2 payload giả & bảng 11 nhóm trường bên dưới) | Duyệt 2 payload chuẩn cho *có token mức 2* & *không token* (tách quyền chủ shop phía server) | Duyệt đúng 2 payload & bảng trường ngay bên dưới | Payload API công khai & PII | `Chờ tôi chốt` |
| `CD-06B` | Mẫu che (Masking) cụ thể cho SĐT, địa chỉ, tên | SĐT `090***4567`, địa chỉ `Quận/Huyện, Tỉnh/Thành`; có token mức 2 giữ đủ tên hay che `Nguyễn V** A` | SĐT `090***4567`; địa chỉ cấp Quận/Tỉnh; có token giữ tên, không token che tên | Hàm masking dùng chung | `Chờ tôi chốt` |
| `CD-07A` | Quyền **mua mới** `USAGE_PACK` trên gói `FREE` *(tách với quyền dùng lượt dư)* | **A:** Giữ `min_plan_required: "STARTER"` · **B:** Cho `FREE` mua mới | Trình rõ 2 lựa chọn theo chiến lược giá | Điều kiện mua `TX_*` cho `FREE` | `Chờ tôi chốt` |
| `CD-07B` | Quyền **mua mới** Add-on sức chứa (`STORE_*`, `USER_*`, `PROD_*`, `STORAGE_*`) | **A:** Giữ cấu hình hiện tại · **B:** Chỉ cho mua `STORE_*` từ `PRO+` và `USER_*` từ `STARTER+` | **B** (tránh bán Add-on tính năng mà gói nền không hỗ trợ) | Điều kiện mua Add-on sức chứa | `Chờ tôi chốt` |
| `CD-07C` | Quyền **Tải tệp (`file_upload`)** cho từng gói | **A:** Mọi gói có `storage_bytes > 0` (gồm `FREE` 500 MB) đều được tải · **B:** `FREE` chỉ tải ảnh SP & QR | **A** (khớp `500 MB` của `FREE` & Đợt 2 QR) | Cột Tải tệp trong Bảng quyền kết hợp | `Chờ tôi chốt` |
| `CD-07D` | Danh mục gói hiển thị trên UI `"Chuyển đổi gói"` | **A:** Giữ đủ 5 gói `FREE / STARTER / PRO / BUSINESS / ENTERPRISE` như mã hiện tại · **B:** Chọn tập con | **A** (không tự bỏ gói, đổi giá hay quyền) | UI `/pricing` & `"Chuyển đổi gói"` | `Chờ tôi chốt` |
| `CD-07E` | Nguồn đếm hạn mức sản phẩm (**phân biệt `products` trong kho vs `offers`/Menu**) | **A:** Đếm theo **`products` hoạt động** (khớp `active_products` & `offers_unlimited: true`) · **B:** Đếm theo **`offers` hoạt động** như code hiện tại | **A** (không coi `products` và `offers` là cùng 1 đại lượng) | Phép đo trong `usage-calculator.ts` | `Chờ tôi chốt` |
| `CD-07F` | Cách bán gói **`ENTERPRISE`** trong `"Chuyển đổi gói"` *(căn cứ `plans-config.ts` & `billing-service.ts#L42`: chưa có giá cố định, `createBillingOrder` bỏ qua `ENTERPRISE`)* | **A:** Cho tự mua *(chưa đủ thông tin)* · **B:** Hiển thị `"Liên hệ tư vấn"` · **C:** Chưa đưa vào luồng tự mua | **B** (hoặc **C**) — không tự đặt giá hay biến thành gói thanh toán cố định | UI đổi gói & tránh sinh phiếu `0đ` | `Chờ tôi chốt` |

---

## PHẦN III — TÓM TẮT 2 PAYLOAD GIẢ `CD-06A` & KẾT LUẬN `ENTERPRISE` (Bản đọc nhanh)

- **Payload có token hợp lệ (`QD-09` mức 2):** Trả `order_number`, `order_status`, `payment_status`, `items` (tên món, biến thể, SL, đơn giá, thành tiền), `pricing` (`subtotal`, `shipping_fee`, `total_amount`), `payment.active_instruction` (hướng dẫn chuyển khoản hiện hành theo `QD-08`), `timeline`, `public_note`, `public_attachments`, `customer.name` *(chờ chốt `CD-06B`)*, `customer.phone_masked` (`090***4567`), `customer.shipping_address_masked` (`Quận 1, TP. Hồ Chí Minh`). **Loại bỏ hoàn toàn** SĐT gốc, địa chỉ chi tiết gốc, ghi chú nội bộ và mọi ID nội bộ / `public_access_token`.
- **Payload không token (sau đối chiếu `Mã đơn + SĐT`):** Chỉ trả `order_number`, `order_status`, `payment_status`, `total_amount`, `updated_at`, `customer.name_masked` (`Nguyễn V** A`), `customer.phone_masked` (`090***4567`), `customer.shipping_address_masked` (`Quận 1, TP. Hồ Chí Minh`), `timeline_summary`. **Không trả** danh sách món, hướng dẫn chuyển khoản, ghi chú hay tệp đính kèm.
- **Kết luận `ENTERPRISE`:** Mã nguồn hiện tại (`plans-config.ts#L267-322` và `billing-service.ts#L42`) đặt `amount: 0 // Contact`, `cta_label: "LIÊN HỆ TƯ VẤN"` và bỏ qua `ENTERPRISE` khi tạo phiếu thanh toán → **chưa đủ thông tin để tạo yêu cầu thanh toán tự mua đúng**. Chi tiết đầy đủ 5 ví dụ `CD-03`, bảng hạ tầng `CD-01`, 5 tình huống `CD-04A` và 2 payload JSON đầy đủ xem tại [BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md](file:///E:/Ai/code/hinex-local/docs/BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md).
