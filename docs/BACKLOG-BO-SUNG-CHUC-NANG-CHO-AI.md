# Backlog Kỹ Thuật Cho AI — Lưu Trữ Lịch Sử Rà Soát (Hinex Local)

> **TÀI LIỆU ĐẦU MỐI HIỆN HÀNH:** Toàn bộ phương án nâng cấp chính thức, bảng `QD/CD` đã chốt kèm điều kiện, bảng tình huống, bảng quyền kết hợp, payload API và phương án hạ tầng đã được hợp nhất tại **[PHUONG-AN-NANG-CAP-CHINH-THUC.md](file:///E:/Ai/code/hinex-local/docs/PHUONG-AN-NANG-CAP-CHINH-THUC.md)**. File này được giữ lại để bảo toàn lịch sử 10 lượt rà soát; khi triển khai luôn căn cứ bản đầu mối duy nhất trên.

- **Cập nhật:** 2026-11-20 (Lần rà soát 11 — Hợp nhất sang tài liệu đầu mối `PHUONG-AN-NANG-CAP-CHINH-THUC.md`, giữ nguyên lịch sử)
- **Trạng thái thực thi:** **CHỈ CẬP NHẬT TÀI LIỆU MARKDOWN — CHƯA CÓ LỆNH TRIỂN KHAI.** Không sửa mã ứng dụng, không chạy dự án/kiểm thử, không cài dịch vụ, không thay đổi cấu hình hoặc dữ liệu và không đụng vào workspace/bằng chứng kiểm thử độc lập của Codex.

---

## 0. Quy ước Trạng thái & Chuẩn hóa Ngày Giờ

- **`Đã chốt chính sách`**: Các quyết định `QD-01`–`QD-11` đã được chủ dự án chốt rõ (**không hỏi lại**, không phải lệnh triển khai).
- **`Chờ tôi chốt`**: Toàn bộ các nhánh `CD-*` và Bảng quyền kết hợp. Khuyến nghị của Anti/Codex chỉ là **`Đề xuất`**, chưa phải quyết định đã duyệt.
- **Quy ước chuẩn hóa ngày & giờ:**
  1. Múi giờ **`UTC+7` (`+07:00`)** chỉ dùng cho ví dụ minh họa và hiển thị giao diện (lưu trữ hệ thống dùng timestamp chuẩn UTC). **Không** lấy ví dụ `00:00` làm quy tắc cắt giờ cho mọi thuê bao.
  2. Dùng khoảng nửa mở **`[start, end)`**: tại đúng thời điểm `end`, quyền lợi kỳ cũ hết hiệu lực.
  3. **Kỳ mới mở từ lúc duyệt** phải giữ đúng thời điểm duyệt thực tế (VD duyệt lúc `29/11 15:00 +07:00` → kỳ mới bắt đầu đúng `29/11 15:00 +07:00`, **không lùi về `00:00`**).
  4. **Các kỳ nối tiếp** giữ đúng mốc giờ của kỳ cũ theo chính sách đã chốt (VD kỳ cũ `[20/10 14:30, 20/11 14:30)` → kỳ nối tiếp `[20/11 14:30, 20/12 14:30)`).
  5. **Khoảng chờ 5 ngày (`B1`)** tính đủ `5 × 24 giờ` từ đúng thời điểm hết kỳ `end`: `[end, end + 5 ngày)`; tại đúng `end + 5 ngày`, nếu chưa duyệt tiền thì chuyển về `FREE`. Không đếm ngày lịch mơ hồ.
  6. **Ghi chú kỹ thuật (không phải câu hỏi mới):** `plans-config.ts#L14` hiện đang ghi `GRACE_PERIOD_DAYS: 7` — đây là **điểm kỹ thuật cần sửa về `5`** khi có lệnh triển khai (5 ngày đã chốt tại `QD-11`).

---

## PHẦN I — BẢNG A: CHÍNH SÁCH ĐÃ CHỐT (`Đã chốt chính sách` — KHÔNG hỏi lại)

| Mã QD | Chính sách đã chốt | Hệ quả áp dụng bắt buộc | Trạng thái |
| --- | --- | --- | --- |
| `QD-01` | Chọn **B:** PostgreSQL / Supabase ngay từ Đợt 1 (môi trường thử nghiệm riêng, tách Production) | Chưa tạo dịch vụ/cấu hình; trình duyệt hạ tầng chi tiết ở `CD-01` trước khi tạo. Không mặc định chọn Supabase là xong bảo mật & sao lưu. | `Đã chốt chính sách` |
| `QD-02` | Chọn **A:** Khởi tạo dữ liệu thử mới trong DB mới | Giữ nguyên DB hiện tại & toàn bộ backup; không tự gán dữ liệu cũ cho user đầu tiên; **không phải lệnh xóa/reset**. Chuyển dữ liệu cũ sau này cần phạm vi, bảng ánh xạ và lệnh riêng. | `Đã chốt chính sách` |
| `QD-03` | Chọn **A:** Admin hỗ trợ đặt lại mật khẩu (giai đoạn thử nghiệm) | Xác minh người yêu cầu trước khi cấp mã 1 lần có hạn; admin không xem mật khẩu; chưa tích hợp Email/SMS. | `Đã chốt chính sách` |
| `QD-04` | Chọn **A:** Nâng gói sau khi Hinex duyệt tiền, mở kỳ mới, không quy đổi ngày dư | Hiển thị rõ giá, kỳ cũ, kỳ mới và phần không quy đổi trước khi khách đồng ý; không tự `PAID`; chống xác nhận lặp (idempotency). | `Đã chốt chính sách` |
| `QD-05` | Chọn **A:** Giữ ngày neo ban đầu (`31/01 → 28/29/02 → 31/03`) | Kỳ nối tiếp giữ ngày neo và mốc giờ kỳ cũ; nếu một chính sách mở kỳ mới từ lúc duyệt tiền, thời điểm bắt đầu kỳ mới thành ngày neo mới và hiển thị rõ. | `Đã chốt chính sách` |
| `QD-06A` | Chọn **B:** Bảo lưu lượt `USAGE_PACK` chưa dùng | Tách lượt mua thêm với lượt gói nền; đổi gói/đổi kỳ không xóa; dùng được trên `FREE` nếu `FREE` hỗ trợ nghiệp vụ đó; không tự mở khóa tính năng ngoài gói. | `Đã chốt chính sách` |
| `QD-06B` | Chọn **B:** Add-on sức chứa có kỳ hạn độc lập đủ 1 tháng từ lúc kích hoạt sau duyệt tiền | Áp quy tắc ngày cuối tháng `QD-05`; hiển thị riêng ngày bắt đầu/hết hạn từng Add-on; đổi gói/về `FREE` không xóa Add-on còn hạn; hết hạn không xóa dữ liệu; không tự mở tính năng ngoài gói nền. | `Đã chốt chính sách` |
| `QD-06C` | Chọn **B:** Người dùng chủ động gửi yêu cầu gia hạn Add-on | Không tự gia hạn, không tự thu tiền, không tự `PAID`; chỉ gia hạn sau khi Hinex xác nhận tiền; xác nhận lặp không cộng thêm kỳ. | `Đã chốt chính sách` |
| `QD-07` | Chọn **A:** Chưa bật khóa mềm theo Usage trong đợt này | Usage chỉ hiển thị tham khảo, không chặn tạo mới/thu phí vượt ngưỡng; Add-on sức chứa chỉ thay đổi mức hạn mức ghi nhận & hiển thị (không mô tả/bán như đã thực thi chặn). Vẫn áp quyền tính năng & hết hạn tại `QD-11`. | `Đã chốt chính sách` |
| `QD-08` | Chọn **A:** Giữ bất biến `payment_snapshot` gốc; ẩn QR/copy TK ngừng dùng; cho cung cấp hướng dẫn thanh toán thay thế riêng có audit trail | Phân biệt rõ TK đang yêu cầu dùng với snapshot gốc; audit trail ghi người đổi, thời điểm, nội dung trước/sau; không bắt buộc hủy đơn; giữ đối chiếu nếu khách đã chuyển vào TK cũ. | `Đã chốt chính sách` |
| `QD-09` | Chọn **Mức 2:** Có token hợp lệ vẫn che bớt SĐT/địa chỉ; không token chỉ xem bản rút gọn sau đối chiếu `Mã đơn + SĐT` | API công khai lọc/che ngay tại server (không gửi PII đầy đủ xuống frontend rồi mới che); chủ shop xem qua kiểm tra quyền phía server. | `Đã chốt chính sách` |
| `QD-10` | Chọn **B:** Shop được cấp lại link sau khi đối chiếu đúng khách | Thu hồi ngay token cũ khi cấp token mới; token mới áp mức `QD-09`; kiểm tra quyền & ghi nhật ký; cấm đưa token hoặc PII đầy đủ vào log/bằng chứng chia sẻ. | `Đã chốt chính sách` |
| `QD-11` | Chọn **B (`B1`):** Chờ **5 ngày** giữ quyền lợi gói cũ, sau đó về `FREE` nếu chưa duyệt tiền | Mỗi kỳ 1 khoảng chờ `5 × 24 giờ`; khách tự báo không tự `PAID` & không kéo dài chờ. **Trả đúng hạn (đã đối chiếu) hoặc trả trong 5 ngày chờ → nối kỳ cũ & giữ ngày neo.** **Trả sau 5 ngày chờ khi đã về `FREE` → mở kỳ mới từ đúng thời điểm duyệt.** Hạ gói chỉ áp khi hết kỳ đã trả (không hạ sớm). Không xóa dữ liệu, không chặn xử lý đơn cũ. | `Đã chốt chính sách` |

---

## PHẦN II — BẢNG TÌNH HUỐNG `CD-04` ĐÃ CHUẨN HÓA THEO `QD` (`Chờ tôi chốt`)

*(Ví dụ dùng mốc giờ thực tế hiển thị theo `UTC+7` — không giả định cắt lúc `00:00`: đang ở `BUSINESS`, kỳ cũ `[20/10 14:30, 20/11 14:30) +07:00`, khoảng chờ 5 ngày là `[20/11 14:30, 25/11 14:30) +07:00`, gói đích `PRO`.)*

| Tình huống | Thời điểm trả tiền đã đối chiếu | Thời điểm duyệt | Gói/quyền thực tế theo từng khoảng *(mốc kích hoạt thực tế)* | Gói đích | Trạng thái lịch hạ / yêu cầu thanh toán | Kỳ tính phí & ngày neo | Điểm chờ tôi chốt (`Chờ tôi chốt`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1. Duyệt trước hết kỳ** | `14/11 10:00` | `15/11 09:00` | `[20/10 14:30, 20/11 14:30)`: giữ `BUSINESS` (**không hạ sớm**); từ `20/11 14:30`: kích hoạt `PRO` | `PRO` | Lịch hạ `SCHEDULED_PAID` → `APPLIED` lúc `20/11 14:30`; phiếu `PAID` | `[20/11 14:30, 20/12 14:30)`, giữ neo `20` (`QD-05`) | Xem tình huống `11` (`CD-04D`) nếu phát sinh yêu cầu hủy sau khi đã `PAID` |
| **2. Trả đúng hạn, duyệt TRONG thời gian chờ** | `19/11 16:00` *(`< 20/11 14:30`)* | `23/11 11:00` *(trong khoảng chờ)* | `[20/11 14:30, 23/11 11:00)`: quyền tạm `BUSINESS` (`B1`); từ `23/11 11:00`: kích hoạt `PRO` | `PRO` | Phiếu `PENDING_PAYMENT` → `PAID`; lịch hạ `APPLIED` lúc `23/11 11:00` | `[20/11 14:30, 20/12 14:30)`, giữ neo `20` *(đã chốt tại `QD-11`)* | Không còn câu hỏi tính kỳ |
| **3. Trả đúng hạn, duyệt SAU thời gian chờ** | `19/11 16:00` *(`< 20/11 14:30`)* | `28/11 10:00` *(`>= 25/11 14:30`)* | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 28/11 10:00)`: tạm về `FREE` (gián đoạn `2 ngày 19 giờ 30 phút`); từ `28/11 10:00`: kích hoạt `PRO` | `PRO` *(đề xuất giữ nguyên tại `CD-04A`)* | Phiếu giữ `PENDING_PAYMENT` → `PAID`; lịch hạ `APPLIED` lúc `28/11 10:00` | **Nối kỳ theo `QD-11`** (`[20/11 14:30, 20/12 14:30)`, neo `20`); **việc bù gián đoạn thực hiện theo `CD-05` sau khi được duyệt** | `CD-04A` (giữ gói đích khi tạm về `FREE`), `CD-05` (xử lý gián đoạn) |
| **4. Trả TRONG thời gian chờ, duyệt TRONG thời gian chờ** | `22/11 14:00` | `24/11 09:00` | `[20/11 14:30, 24/11 09:00)`: `BUSINESS` (`B1`); từ `24/11 09:00`: kích hoạt `PRO` | `PRO` | Phiếu `PENDING_PAYMENT` → `PAID`; lịch hạ `APPLIED` lúc `24/11 09:00` | `[20/11 14:30, 20/12 14:30)`, giữ neo `20` *(đã chốt tại `QD-11`)* | Không còn câu hỏi tính kỳ |
| **5. Trả TRONG thời gian chờ, duyệt SAU thời gian chờ** | `24/11 18:00` *(nằm trong `[20/11 14:30, 25/11 14:30)`)* | `27/11 10:00` *(`>= 25/11 14:30`)* | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 27/11 10:00)`: tạm về `FREE` (gián đoạn `1 ngày 19 giờ 30 phút`); từ `27/11 10:00`: kích hoạt lại `PRO` | `PRO` *(đề xuất giữ nguyên tại `CD-04A`)* | Phiếu giữ `PENDING_PAYMENT` → `PAID`; lịch hạ `APPLIED` lúc `27/11 10:00` | **Nối kỳ theo `QD-11`** (`[20/11 14:30, 20/12 14:30)`, giữ neo `20` vì thời điểm trả tiền đã đối chiếu nằm trong 5 ngày chờ); **chỉ việc bù gián đoạn chờ `CD-05`** | `CD-04A`, `CD-05` *(không hỏi lại cách tính kỳ đã chốt)* |
| **6. Trả và duyệt SAU thời gian chờ** *(đã về `FREE`)* | `29/11 09:00` *(`>= 25/11 14:30`)* | `29/11 15:00` | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); `[25/11 14:30, 29/11 15:00)`: `FREE`; từ **`29/11 15:00`**: kích hoạt `PRO` | `PRO` *(đề xuất giữ gói đích & phiếu tại `CD-04A`)* | Phiếu `PENDING_PAYMENT` → `PAID`; lịch hạ `APPLIED` lúc `29/11 15:00` | **`[29/11 15:00, 29/12 15:00)`** *(mở đúng lúc duyệt, không lùi về `00:00`)*, **ngày neo mới `29`** *(áp `QD-05`)* | `CD-04A` (giữ gói đích/phiếu cũ để trả tiếp hay đóng bắt chọn lại gói) |
| **7. Chưa thanh toán kỳ tiếp theo** *(có lịch hạ sang `PRO`)* | Chưa có | Chưa có | `[20/11 14:30, 25/11 14:30)`: `BUSINESS` (`B1`); từ `25/11 14:30`: tạm về `FREE` | `PRO` *(đề xuất giữ gói đích & lịch sử)* | Lịch hạ chờ thanh toán; phiếu `PENDING_PAYMENT` | Chưa mở kỳ trả phí mới | `CD-04A` (giữ hay đóng phiếu/gói đích khi quá 5 ngày; thời hạn giữ phiếu) |
| **8. Hủy lịch hạ gói** *(chưa trả tiền cho `PRO`)* | Không áp dụng | Không áp dụng | Tiếp tục giữ `BUSINESS` đến `20/11 14:30`; **KHÔNG đồng nghĩa hủy gia hạn hay chuyển về `FREE`** | Xóa gói đích *(ghi lịch sử `CANCELLED`)* | Lịch hạ → `CANCELLED`; xử lý phiếu `PENDING_PAYMENT` của `PRO` theo `CD-04B` | Theo chu kỳ gói `BUSINESS` hiện tại | `CD-04B` (có tự hủy phiếu chờ của `PRO` khi hủy lịch hạ không) |
| **9. Hủy gia hạn gói** *(chủ động không gia hạn kỳ sau)* | Không áp dụng | Không áp dụng | Giữ `BUSINESS` đến `20/11 14:30`; sau `20/11 14:30` **chờ chốt tại `CD-04C`**: chuyển thẳng `FREE` (không chờ 5 ngày) hay vẫn có 5 ngày chờ | `FREE` sau hết kỳ *(trừ khi kỳ tiếp theo đã `PAID`)* | Thuê bao `CANCEL_AT_PERIOD_END` *(tương tác lịch hạ gói / kỳ đã `PAID` xem `CD-04C`)* | Không mở kỳ trả phí mới *(nếu kỳ tiếp theo đã `PAID` thì hủy gia hạn áp cho kỳ sau nữa)* | `CD-04C` (có/không áp 5 ngày chờ; tương tác với lịch hạ gói & kỳ đã `PAID`) |
| **10. Chủ động chọn về `FREE`** | Không cần | Không cần | Giữ `BUSINESS` đến `20/11 14:30` (**không hạ sớm**); từ `20/11 14:30`: chuyển `FREE` | `FREE` | `SCHEDULED` → `APPLIED` lúc `20/11 14:30` *(có thể hủy lịch trước `20/11 14:30`)* | Không có kỳ trả phí tiếp theo | Xác nhận đồng bộ với `CD-04C` |
| **11. Yêu cầu hủy sau khi đã thanh toán trước hạn** *(VD duyệt `PRO` lúc `15/11 09:00`, ngày `17/11` gửi yêu cầu hủy)* | `14/11 10:00` | `15/11 09:00` *(đã `PAID`)* | Giữ `BUSINESS` đến `20/11 14:30`. **Nếu yêu cầu hủy chưa được giải quyết, KHÔNG tự hủy hoặc treo lịch chuyển gói `PRO` đã thanh toán** (vẫn áp `PRO` lúc `20/11 14:30`). Không tự hoàn tiền, tạo số dư hay sửa/xóa hóa đơn | `PRO` *(đã `PAID`)* | Phân biệt **ghi nhận yêu cầu hủy** (`CANCELLATION_REQUESTED`) với **đã chấp thuận hủy**; khóa tự hủy trên UI vẫn là đề xuất chờ duyệt | Theo kỳ `PRO` đã `PAID` cho tới khi có quyết định giải quyết chính thức | `CD-04D` (khóa tự hủy hay cho gửi ticket yêu cầu hủy; quy trình xử lý ngoại lệ với Admin) |

---

## PHẦN II-B — PHÂN TÍCH CHI TIẾT BỔ SUNG CHO `CD-01`, `CD-03`, `CD-04A`, `CD-06A` & `ENTERPRISE` (`Chờ tôi chốt`)

### 1. `CD-03` — Quy tắc gia hạn Add-on sức chứa (`Chờ tôi chốt`, không tự áp dụng máy móc `QD-11`)

- **Hai phương án xét mốc còn hạn / hết hạn (`Chờ tôi chốt`):**
  - **Phương án A:** Xét còn hạn / hết hạn tại **thời điểm khách trả tiền đã đối chiếu (`paid_at`)**.
  - **Phương án B *(Khuyến nghị — `Đề xuất`, chưa chọn)*:** Xét còn hạn / hết hạn tại **thời điểm Hinex duyệt và kích hoạt (`approved_at`)**:
    - Còn hạn lúc duyệt (`approved_at < addon_end`) → cộng nối đủ 1 tháng từ mốc hết hạn cũ `addon_end`.
    - Đã hết hạn lúc duyệt (`approved_at >= addon_end`) → mở kỳ mới đủ 1 tháng từ đúng thời điểm duyệt `approved_at`.
- **Bảng 5 ví dụ cụ thể** *(Mốc hiển thị `UTC+7`; giả sử Add-on `+100 SP` có hạn cũ `18/11 14:30`)*:

| Ví dụ | Ngày trả tiền (đã đối chiếu) | Ngày duyệt | Hạn cũ | Phương án A (xét theo `paid_at`) | Phương án B *(Đề xuất)* (xét theo `approved_at`) | Ảnh hưởng đến khách |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Trả và duyệt trước hạn** | `15/11 10:00` | `16/11 09:00` | `18/11 14:30` | Quyền nối tiếp `[18/11 14:30, 18/12 14:30)` | Giống A: `[18/11 14:30, 18/12 14:30)` | Không gián đoạn, đủ trọn 1 tháng nối tiếp ở cả 2 phương án |
| **2. Trả trước hạn nhưng duyệt sau hạn** | `17/11 10:00` | `22/11 15:00` | `18/11 14:30` | Gián đoạn `[18/11 14:30, 22/11 15:00)`; nối kỳ cũ `[18/11 14:30, 18/12 14:30)` → mất `4 ngày` sử dụng thực tế | Gián đoạn `[18/11 14:30, 22/11 15:00)`; mở kỳ mới `[22/11 15:00, 22/12 15:00)` → khách dùng đủ 1 tháng thực tế | Phương án B đảm bảo khách nhận đủ 1 tháng sử dụng từ lúc kích hoạt (đổi ngày neo Add-on sang `22`) |
| **3. Trả sau hạn** | `25/11 10:00` | `26/11 11:00` | `18/11 14:30` | Mở kỳ mới `[26/11 11:00, 26/12 11:00)` | Giống A: `[26/11 11:00, 26/12 11:00)` | Khách nhận đủ 1 tháng từ lúc duyệt ở cả 2 phương án |
| **4. Duyệt muộn đến mức kỳ nối từ hạn cũ đã hết hoặc gần hết** | `17/11 10:00` | `17/12 10:00` | `18/11 14:30` | Nếu nối máy móc `[18/11 14:30, 18/12 14:30)` → khách chỉ còn **`1 ngày 4 giờ`** dùng thực tế sau khi duyệt! | Mở kỳ mới `[17/12 10:00, 17/01 10:00)` → khách vẫn được dùng đủ trọn 1 tháng | Phương án A gây thiệt hại nghiêm trọng khi duyệt quá muộn; Phương án B tránh hoàn toàn lỗi này |
| **5. Duyệt lặp cùng giao dịch** | `15/11 10:00` | Duyệt lần 1 `16/11 09:00`; bấm lặp `16/11 09:05` | `18/11 14:30` | Idempotent: giữ nguyên `[18/11 14:30, 18/12 14:30)`, không cộng thêm kỳ, không tạo trùng hóa đơn | Giống A (idempotent) | An toàn tuyệt đối ở cả 2 phương án |

- *Lưu ý:* Không áp dụng máy móc `QD-11` của gói nền sang Add-on. Nếu muốn có cơ chế xử lý bù khi duyệt chậm Add-on, tách thành đề xuất riêng — **không tự cộng ngày hay tự hoàn tiền**.

---

### 2. `CD-01` — Đề xuất phương án hạ tầng thử nghiệm (`Chờ tôi chốt`, chưa tạo dịch vụ)

> **Phân biệt rõ:** Đã chốt hướng **PostgreSQL/Supabase (`QD-01`)**, nhưng **CHƯA duyệt gói dịch vụ và cấu hình cụ thể (`CD-01`)**. Không tự mua dịch vụ hay tạo tài nguyên cloud.

| Tiêu chí | Phương án A — Supabase Cloud (dự án thử nghiệm riêng) | Phương án B — PostgreSQL local / Docker (máy hiện tại) |
| --- | --- | --- |
| **Thành phần sử dụng / chưa sử dụng** | *Sử dụng:* PostgreSQL DB + connection pooling + SQL migration.<br>*Chưa sử dụng ở Đợt 1:* Supabase Auth (dùng cookie session riêng của app), Realtime, Edge Functions, Supabase Storage (lưu tệp/QR theo phương án riêng chờ chốt). | *Sử dụng:* PostgreSQL 16 local/Docker + SQL migration.<br>*Chưa sử dụng:* Dịch vụ cloud ngoài. |
| **Chi phí dự kiến, ngày & nguồn tham khảo** | Tham khảo ngày `20/11/2026` từ `supabase.com/pricing` *(chưa xác minh giá thực tế tại thời điểm mua — không tự mua)*:<br>• **Free Tier:** \$0/tháng (giới hạn 500 MB DB, tự tạm ngủ/pause sau 7 ngày không hoạt động, không có backup tự động hàng ngày).<br>• **Pro Plan:** từ \$25/tháng (8 GB DB, không tự ngủ, có daily backup giữ 7 ngày). | \$0/tháng (dùng tài nguyên máy local hiện tại). |
| **Điều kiện cần từ chủ dự án** | Tài khoản Supabase dưới email chủ dự án; chốt ngân sách (\$0 Free Tier hay \$25/tháng Pro); xác nhận region lưu dữ liệu (đề xuất Singapore `ap-southeast-1`). | Máy local cài PostgreSQL hoặc Docker Desktop; chấp nhận chỉ truy cập nội bộ trên máy/LAN. |
| **Tách môi trường thử nghiệm khỏi Production & DB hiện tại** | Tạo project riêng `hinex-staging` (tách hoàn toàn khỏi Production sau này); kết nối qua `.env.local` riêng; **tuyệt đối không chạm `E:\Ai\code\hinex-local\data\server-db.json` và thư mục `data\fixture-backups\`**. | Tạo database riêng `hinex_test`; **không chạm `server-db.json` và `fixture-backups`**. |
| **Phân quyền truy cập & quản lý secret** | Tách role DB cho ứng dụng (chỉ đọc/ghi bảng cần thiết) vs role chạy migration; bật SSL bắt buộc; khóa bí mật chỉ lưu ở `.env.local`/vault ngoài Git, không commit lên repo, không ghi vào log. | Tách user DB ứng dụng vs admin; mật khẩu lưu ở `.env.local` ngoài Git. |
| **Sao lưu DB & tệp riêng biệt; thời gian giữ backup** | *Nếu Free Tier:* chạy `pg_dump` thủ công/định kỳ lưu cục bộ (giữ 7–14 ngày). *Nếu Pro:* daily backup tự động giữ 7 ngày + xuất `pg_dump` trước mỗi đợt lớn. Tệp/ảnh QR lưu riêng phải sao lưu song song theo cùng mốc ngày. | Chạy `pg_dump` định kỳ lưu thư mục backup riêng (giữ 7–14 ngày) + sao lưu song song thư mục media/QR. |
| **Mục tiêu mất dữ liệu tối đa (RPO) & thời gian khôi phục (RTO)** | Giải thích dễ hiểu: với sao lưu 1 lần/ngày, **mất dữ liệu tối đa (RPO) là 24 giờ** (xấu nhất mất dữ liệu phát sinh từ lần sao lưu gần nhất); **thời gian khôi phục (RTO) dự kiến 30–60 phút** để nạp lại DB và kiểm tra hoạt động. | Tương tự: RPO = 24 giờ (theo lịch `pg_dump`), RTO dự kiến 15–30 phút trên máy local. |
| **Kế hoạch kiểm tra khôi phục (sau khi triển khai)** | Tạo bản `pg_dump` thật → khôi phục sang 1 database trống thứ 2 → đối chiếu số bản ghi (`users`, `stores`, `orders`, `ledger`, `subscriptions`) và chạy thử 1 lượt đăng nhập/xem đơn để chứng minh bản sao lưu dùng được thật. | Tương tự: dump → restore sang DB `hinex_restore_verify` → đối chiếu số bản ghi. |

---

### 3. `CD-04A` — Tách giữ gói đích khỏi hạn hiệu lực phiếu thanh toán (`Chờ tôi chốt`)

- **Tách rõ 2 quyết định độc lập:**
  - **`CD-04A1` — Giữ lựa chọn gói đích & lịch sử:** Khi quyền sử dụng tạm rơi về `FREE`, đề xuất giữ nguyên gói đích & lịch sử yêu cầu hạ gói (không tự xóa ý định của khách).
  - **`CD-04A2` — Thời hạn hiệu lực của phiếu thanh toán (`PENDING_PAYMENT`):** Giá & điều kiện trên phiếu chỉ có hiệu lực trong khoảng thời gian nhất định *(trình 3 lựa chọn, không tự chốt số ngày)*:
    - **7 ngày:** *Ưu:* giảm tối đa rủi ro giữ giá cũ khi đổi bảng giá, gọn hàng đợi duyệt. *Nhược:* ngắn với khách chuyển khoản chậm.
    - **14 ngày *(Khuyến nghị — `Đề xuất`, chưa chọn)*:** *Ưu:* đủ rộng cho khách chuyển khoản & Hinex duyệt tay (vượt 5 ngày chờ), đồng thời không treo giá cũ quá lâu. *Nhược:* vẫn phải quản lý phiếu quá 14 ngày.
    - **30 ngày:** *Ưu:* khách ít phải tạo lại phiếu. *Nhược:* treo giá cũ tới 1 tháng, dễ phát sinh chuyển nhầm vào phiếu cũ.
- **Quy tắc xử lý 5 tình huống quanh phiếu thanh toán (tách rõ chính sách tự xử lý vs Admin đối chiếu):**
  1. **Phiếu hết hạn nhưng khách vẫn muốn mua:** Giữ nguyên phiếu cũ ở trạng thái `EXPIRED` (không xóa lịch sử, không mở lại phiếu cũ) → tạo **phiếu thanh toán mới** theo giá & điều kiện hiện hành.
  2. **Giá gói thay đổi:** Nếu phiếu **còn hiệu lực** → giữ đúng giá đã chốt trên phiếu đó; nếu phiếu **đã hết hạn** → phiếu mới áp theo giá mới.
  3. **Khách chuyển tiền TRƯỚC hạn phiếu nhưng Hinex duyệt SAU hạn phiếu** *(cần Admin đối chiếu)*: Admin đối chiếu sao kê xác nhận `paid_at < invoice_expires_at` → cho phép duyệt ngoại lệ có audit log (không bỏ sót tiền đã nhận, không tự `PAID`).
  4. **Khách chuyển tiền SAU hạn phiếu hoặc vào phiếu ĐÃ HỦY** *(cần Admin đối chiếu)*: **Không tự kích hoạt gói**, đưa vào hàng đợi đối chiếu ngoại lệ để Admin liên hệ khách (tạo phiếu mới + thu/xử lý chênh lệch nếu giá đổi, hoặc hoàn tiền ngoài hệ thống — **không tự hoàn tiền, không tự tạo số dư**).
  5. **Chống kích hoạt nhầm, ghi nhận tiền 2 lần & bỏ sót tiền:** Mỗi phiếu có mã tham chiếu duy nhất (`payment_reference`), khóa idempotency trên `(billing_order_id)` và `(bank_tx_ref)` khi Admin duyệt, cấm xóa/sửa lịch sử phiếu cũ.

---

### 4. `CD-06A` — Hai mẫu payload API công khai giả & Bảng trường dữ liệu (`Chờ tôi chốt`)

> **Nguyên tắc bắt buộc:** Lọc và che ngay tại **server** (không gửi SĐT/địa chỉ đầy đủ xuống frontend rồi mới che); quyền xem đầy đủ của chủ shop đi qua endpoint riêng kiểm tra quyền phía server; không để lộ PII trong trường lồng nhau, URL tệp hay ghi chú; chỉ dùng token giả minh họa (`tok_demo_redacted_example`).

#### A. Mẫu phản hồi API — Có token hợp lệ (`QD-09` mức 2, dữ liệu giả)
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
      "qr_image_url": "/api/media/public/qr_demo_001.png",
      "transfer_content": "ORD-20261120-0042"
    }
  },
  "timeline": [
    { "status": "PENDING", "at": "2026-11-20T03:15:00Z", "label": "Đã đặt hàng" },
    { "status": "PREPARING", "at": "2026-11-20T04:00:00Z", "label": "Shop đang chuẩn bị hàng" }
  ],
  "public_note": "Giao giờ hành chính",
  "public_attachments": [
    { "file_name": "huong-dan-su-dung.pdf", "public_url": "/api/media/public/att_demo_001.pdf" }
  ]
}
```

#### B. Mẫu phản hồi API — Không có token (sau khi đối chiếu `Mã đơn + SĐT`, bản rút gọn, dữ liệu giả)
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
    "current_label": "Shop đang chuẩn bị hàng",
    "updated_at": "2026-11-20T04:00:00Z"
  }
}
```

#### C. Bảng đối chiếu trường dữ liệu API công khai (`Chờ tôi chốt`)

| Trường dữ liệu | Có token (`QD-09` mức 2) | Không token (đối chiếu `Mã đơn + SĐT`) | Mức che / lược bỏ | Lý do |
| --- | :---: | :---: | --- | --- |
| Mã đơn (`order_number`) & Trạng thái (`order_status`) | Có | Có | Không che | Thông tin cốt lõi để khách theo dõi đơn |
| Sản phẩm, số lượng, đơn giá (`items`) | Có | **Không trả** | Lược bỏ hoàn toàn khi không token | Giữ bản không token ở mức rút gọn theo `QD-09` |
| Tổng tiền (`subtotal`, `shipping_fee`, `total_amount`) | Có đầy đủ | Chỉ `total_amount` | Rút gọn khi không token | Đủ để khách đối chiếu tổng giá trị đơn |
| Trạng thái thanh toán (`payment_status`) | Có | Có | Không che | Khách biết đơn đã thanh toán hay chưa |
| Hướng dẫn thanh toán hiện hành (`active_instruction` / QR) | Có *(ẩn QR/copy nếu TK ngừng dùng theo `QD-08`)* | **Không trả** | Lược bỏ khi không token | Tránh lộ thông tin chuyển khoản chi tiết qua tra cứu không token |
| Tiến độ / lịch sử xử lý (`timeline`) | Có danh sách mốc | Chỉ mốc hiện tại (`timeline_summary`) | Rút gọn khi không token | Tránh lộ chi tiết thao tác nội bộ |
| Tên khách hàng | Đề xuất hiện đủ *(chờ chốt ở `CD-06B`)* | `name_masked` (`Nguyễn V** A`) | Che tên khi không token | Bảo vệ PII khi chưa có token |
| SĐT khách hàng | `phone_masked` (`090***4567`) | `phone_masked` (`090***4567`) | **Che ở cả 2 chế độ** (không trả `customer_phone` gốc) | Tuân thủ `QD-09` mức 2 |
| Địa chỉ giao hàng | `shipping_address_masked` (`Quận/Huyện, Tỉnh/Thành`) | `shipping_address_masked` | **Che số nhà/đường ở cả 2 chế độ** (không trả địa chỉ gốc) | Tuân thủ `QD-09` mức 2 |
| Ghi chú khách (`public_note`) & Tệp đính kèm (`public_attachments`) | Có *(chỉ trả tệp công khai, không chứa PII/đường dẫn nội bộ)* | **Không trả** | Lược bỏ khi không token; loại bỏ `internal_notes` ở cả 2 chế độ | Tránh rò rỉ PII lồng trong ghi chú hoặc URL tệp |
| Các ID nội bộ (`id`, `owner_user_id`, `actor_id`, `organization_id`, `store_id`, `payment_account_id`, `public_access_token`, `payment_snapshot` gốc) | **Loại bỏ hoàn toàn** | **Loại bỏ hoàn toàn** | Không xuất ra API công khai | Chống lộ cấu trúc DB, token bí mật và thông tin nội bộ |

---

### 5. Xác minh gói `ENTERPRISE` trước khi đưa vào `"Chuyển đổi gói"` (`CD-07F` — `Chờ tôi chốt`)

- **Căn cứ đọc trực tiếp từ mã nguồn (chỉ đọc):**
  - `lib/billing/plans-config.ts#L267-322`: `prices.MONTHLY.amount: 0 // Contact`, `prices.ANNUAL.amount: 0 // Contact`, `cta_label: "LIÊN HỆ TƯ VẤN"`, toàn bộ 5 `limits` là `null` (`"Không giới hạn"`), `features.api_access: "CUSTOM"`, mô tả *"Hạ tầng riêng biệt, SLA cam kết 99.99%, Private Cloud / On-Premise"*.
  - `lib/billing/billing-service.ts#L42`: `if (planCode && planCode !== "FREE" && planCode !== "ENTERPRISE")` — hàm tạo phiếu thanh toán **chủ động bỏ qua `ENTERPRISE`**, không tạo dòng `PLAN`, sinh `totalAmount = 0`.
- **Kết luận có căn cứ:**
  1. **Giá:** Là **giá tùy chỉnh theo thỏa thuận / chưa xác định giá cố định** (`amount: 0 // Contact`).
  2. **Cách bán:** Hiện chỉ thiết kế để **liên hệ tư vấn**, **không hỗ trợ tự mua/đổi gói**.
  3. **Quyền lợi / hạn mức / chu kỳ:** Mới có mô tả định tính (`null` = không giới hạn, `api_access: "CUSTOM"`, SLA 99.99%), chưa có điều khoản chu kỳ/giá cố định.
  4. **Đủ thông tin tạo yêu cầu thanh toán chưa?** **CHƯA ĐỦ** — nếu đưa vào luồng tự mua hiện tại sẽ tạo phiếu `0đ` sai nghiệp vụ.
- **3 lựa chọn cho chủ dự án (`CD-07F` — `Chờ tôi chốt`):**
  - **A:** Hiển thị và cho tự mua *(chỉ khả thi nếu sau này chủ dự án duyệt đầy đủ bảng giá cố định, quyền lợi & chu kỳ — hiện chưa đủ thông tin)*.
  - **B *(Khuyến nghị — `Đề xuất`, chưa chọn)*:** Hiển thị thẻ `ENTERPRISE` với nút **`"Liên hệ tư vấn"`** (không mở luồng tạo phiếu tự thanh toán).
  - **C:** Chưa đưa `ENTERPRISE` vào luồng tự mua/đổi gói cho tới khi có cấu hình đầy đủ.

---

## PHẦN III — BẢNG B: CÁC `CD` THỰC SỰ CÒN CẦN QUYẾT ĐỊNH (`Chờ tôi chốt`)

> **Mỗi dòng chỉ chứa 1 câu hỏi / lựa chọn cụ thể.** Giữ tham chiếu mã gốc `CD-01`–`CD-07`; mọi khuyến nghị của Anti/Codex đều chỉ là **`Đề xuất`**, chưa phải quyết định đã duyệt.

| Mã nhánh | Câu hỏi cần chốt | Các lựa chọn | Anti khuyến nghị *(Đề xuất)* | Ảnh hưởng | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `CD-01` | Thiết kế triển khai PostgreSQL/Supabase cho môi trường thử nghiệm (`QD-01`) | **A:** Supabase Cloud (region Singapore, dự án thử nghiệm riêng)<br>**B:** PostgreSQL tự chạy local/Docker cho giai đoạn thử nghiệm<br>*(Kèm chi tiết chi phí, phân quyền/RLS, quản lý secret, lịch backup & kiểm thử restore — chưa đủ thông tin tài khoản/ngân sách cloud để chốt ngay)* | Trình bản đề xuất hạ tầng chi tiết riêng (gồm báo giá/hạn mức free tier, phân quyền, backup/restore) để duyệt trước khi tạo dịch vụ. | Chi phí, bảo mật, vận hành & khôi phục dữ liệu | `Chờ tôi chốt` |
| `CD-02` | Thứ tự trừ lượt giữa lượt gói nền và lượt `USAGE_PACK` bảo lưu (`QD-06A`) | **A:** Trừ lượt định kỳ trong gói nền trước, hết mới trừ sang `USAGE_PACK` bảo lưu<br>**B:** Trừ `USAGE_PACK` trước | **A** — không tiêu hao lượt bảo lưu khi lượt định kỳ theo kỳ của gói nền vẫn còn. | Logic trừ lượt & số dư hiển thị | `Chờ tôi chốt` |
| `CD-03` | Quy tắc gia hạn Add-on sức chứa: xét còn hạn/hết hạn tại mốc `paid_at` (Phương án A) hay tại mốc `approved_at` (Phương án B)? *(Xem 5 ví dụ ở Phần II-B.1)* | **A:** Xét theo thời điểm trả tiền đã đối chiếu (`paid_at`)<br>**B:** Xét theo thời điểm Hinex duyệt (`approved_at` — còn hạn nối `addon_end`, hết hạn mở kỳ mới từ `approved_at`) | **B** — tránh tình huống duyệt muộn làm khách mất gần hết kỳ nối (xem Ví dụ 4); xác nhận lặp luôn idempotent. | Ngày bắt đầu/hết hạn thực tế của Add-on & tránh thiệt khách khi duyệt chậm | `Chờ tôi chốt` |
| `CD-04A1` *(từ `CD-04A`)* | Khi hết 5 ngày chờ và quyền tạm về `FREE`, giữ hay đóng **gói đích & lịch sử yêu cầu hạ gói**? | **A:** Giữ nguyên gói đích & lịch sử yêu cầu (không tự xóa ý định hạ gói)<br>**B:** Đóng ý định hạ gói cũ, bắt khách chọn lại từ màn Chuyển đổi gói | **A** — tách bạch ý định hạ gói khỏi trạng thái quyền tạm về `FREE`. | Lịch sử yêu cầu hạ gói & trải nghiệm tiếp tục thanh toán | `Chờ tôi chốt` |
| `CD-04A2` *(từ `CD-04A`)* | **Thời hạn hiệu lực của phiếu thanh toán (`PENDING_PAYMENT`)** giữ giá & điều kiện trong bao lâu? *(Xem 5 tình huống ở Phần II-B.3)* | **A:** 7 ngày · **B:** 14 ngày · **C:** 30 ngày *(tiền chuyển sau hạn phiếu / vào phiếu hủy chuyển sang hàng đợi Admin đối chiếu, không tự `PAID`/hoàn tiền/tạo số dư)* | **B (14 ngày)** — đủ rộng cho chuyển khoản + duyệt tay, không treo giá cũ quá lâu. | Khóa giá trên phiếu, xử lý phiếu hết hạn & tiền đến muộn | `Chờ tôi chốt` |
| `CD-04B` *(từ `CD-04`)* | Khi khách **hủy lịch hạ gói chưa trả tiền**, có tự động hủy phiếu `PENDING_PAYMENT` của gói đích không? | **A:** Tự động chuyển phiếu `PENDING_PAYMENT` tương ứng sang `CANCELLED` (tránh duyệt nhầm phiếu cũ)<br>**B:** Giữ phiếu chờ khách/Admin hủy riêng | **A** — ngăn rủi ro Admin duyệt nhầm phiếu của lịch hạ đã hủy. | An toàn hàng đợi duyệt tiền của `PLATFORM_ADMIN` | `Chờ tôi chốt` |
| `CD-04C` *(từ `CD-04`)* | Khi khách **chủ động hủy gia hạn gói**, có áp dụng 5 ngày chờ `B1` không & xử lý tương tác với lịch hạ gói / kỳ đã `PAID` thế nào? | **Thời gian chờ:** (1) Không áp dụng 5 ngày chờ (hết kỳ về `FREE` ngay), hay (2) Vẫn áp dụng 5 ngày chờ<br>**Tương tác:** Nếu kỳ sau đã `PAID`, hủy gia hạn áp cho kỳ *sau nữa*; nếu có lịch hạ chưa trả → tự hủy lịch hạ kèm hay hỏi xác nhận | **(1)** không áp 5 ngày chờ vì khách đã chủ động dừng gia hạn; không hủy kỳ đã `PAID`. | Quyền lợi sau mốc hết kỳ khi hủy gia hạn | `Chờ tôi chốt` |
| `CD-04D` *(từ `CD-04`)* | Khi khách muốn **hủy lịch chuyển gói sau khi đã thanh toán trước hạn (`PAID`)**, UI & quy trình xử lý thế nào? | **A:** Khóa nút tự hủy trên UI, cho phép gửi **yêu cầu hủy (`CANCELLATION_REQUESTED`)** để `PLATFORM_ADMIN` xem xét thủ công ngoài hệ thống (lịch đã `PAID` vẫn giữ hiệu lực khi chưa giải quyết)<br>**B:** Không cho hủy sau khi đã `PAID` (dùng hết kỳ đã mua) | **A** — tách rõ ghi nhận yêu cầu hủy với chấp thuận hủy; không tự hoàn tiền, không tự tạo số dư, không sửa hóa đơn. | Quy trình ngoại lệ & kế toán hóa đơn đã phát hành | `Chờ tôi chốt` |
| `CD-05` | Phương án bù gián đoạn khi Hinex duyệt chậm vượt quá 5 ngày chờ dù khách trả đúng hạn/trong 5 ngày chờ (`QD-11`) | **1:** Nối kỳ cũ, giữ ngày neo, không bù ngày<br>**2A:** Cộng bù thời gian gián đoạn & đổi ngày neo<br>**2B:** Cộng bù riêng kỳ này, kỳ sau co lại về ngày neo cũ<br>**3:** Giữ kỳ nối & ngày neo cũ, xử lý bù riêng ngoài chu kỳ khi được duyệt *(chưa xây cơ chế ưu đãi/hoàn tiền tự động)* | **Phương án 3** — giữ sạch ngày neo theo `QD-05`/`QD-11`, không tự sửa hóa đơn hay tự tạo số dư; mọi bù thực hiện có audit log & chống bù trùng. | Chu kỳ thanh toán, ngày neo & trải nghiệm khi duyệt chậm | `Chờ tôi chốt` |
| `CD-06A` *(từ `CD-06`)* | Danh sách trường chính xác API công khai trả về (lọc/che ngay tại server, không gửi PII đầy đủ xuống frontend) | **Có token (`QD-09` mức 2):** `order_number`, `order_status`, `payment_status`, `items`, `subtotal`, `shipping_fee`, `total`, `active_payment_instruction`, `customer_name` *(đủ hay che — chọn tại `CD-06B`)*, `customer_phone_masked`, `shipping_address_masked` (không trả `customer_phone`, `shipping_address` gốc)<br>**Không token (sau đối chiếu `Mã đơn + SĐT`):** `order_number`, `order_status`, `payment_status`, `total`, `customer_name_masked`, `customer_phone_masked`, `shipping_address_masked` | Duyệt đúng 2 danh sách trường trên; tách endpoint riêng cho chủ shop có kiểm tra quyền phía server. | Schema JSON của API tra cứu công khai & bảo mật PII | `Chờ tôi chốt` |
| `CD-06B` *(từ `CD-06`)* | Mẫu che (Masking) cụ thể cho từng trường PII | **SĐT:** `090***4567` (giữ 3 đầu + 4 cuối) hay `*******567`<br>**Địa chỉ:** Chỉ hiện `Quận/Huyện, Tỉnh/Thành` (ẩn số nhà, đường, phường/xã) hay giữ cả `Phường/Xã`<br>**Tên (khi có token mức 2):** Hiện đủ tên để nhận hàng hay che `Nguyễn V** A`? *(Không token luôn che `Nguyễn V** A`)* | SĐT `090***4567`; địa chỉ giữ `Quận/Huyện, Tỉnh/Thành`; có token mức 2 giữ đủ tên, không token che `Nguyễn V** A`. | Hàm masking dùng chung & mức bảo vệ thông tin khách | `Chờ tôi chốt` |
| `CD-07A` *(từ `CD-07`)* | **Quyền MUA MỚI `USAGE_PACK` (`TX_*`) trên gói `FREE`** *(tách biệt với quyền sử dụng lượt dư đã chốt ở `QD-06A`)* | **A:** Giữ `min_plan_required: "STARTER"` như `addons-config.ts` (gói `FREE` không mua mới `USAGE_PACK`, nhưng vẫn dùng lượt dư đã mua từ trước)<br>**B:** Cho phép gói `FREE` mua mới `USAGE_PACK` | Chưa mặc định sửa mã cấu hình — trình rõ 2 lựa chọn để chủ dự án quyết định theo chiến lược giá. | Điều kiện hiển thị/mua `TX_*` trên màn Billing cho user `FREE` | `Chờ tôi chốt` |
| `CD-07B` *(từ `CD-07`)* | **Quyền MUA MỚI Add-on sức chứa (`PROD_*`, `STORAGE_*`, `USER_*`, `STORE_*`) theo từng gói** *(tách biệt với quyền giữ Add-on còn hạn tại `QD-06B`)* | **A:** Giữ cấu hình hiện tại (`PROD_*`/`STORAGE_*`/`USER_*` không khóa gói; `STORE_*` yêu cầu `STARTER` — lưu ý `STARTER` đang có `multi_store: false`)<br>**B:** Chỉ cho mua `STORE_*` từ gói có `multi_store: true` (`PRO+`) và `USER_*` từ gói có phân quyền (`STARTER+`) | **B** — tránh bán Add-on mở rộng tính năng mà gói nền không hỗ trợ (`STORE_*` trên `STARTER`/`FREE`, `USER_*` trên `FREE`). | Điều kiện mua mới Add-on sức chứa trên màn Billing | `Chờ tôi chốt` |
| `CD-07C` *(từ `CD-07`)* | Quyền tính năng **Tải tệp (`file_upload`)** cho từng gói (`FREE / STARTER / PRO / BUSINESS`) | **A:** Mọi gói có `storage_bytes > 0` (kể cả `FREE` 500 MB) đều có quyền tải ảnh sản phẩm/QR/tệp<br>**B:** `FREE` chỉ được tải ảnh sản phẩm & QR thanh toán, không tải tệp đính kèm khác | **A** — khớp với việc `plans-config.ts` cấp `500 MB` cho `FREE` và luồng tải ảnh QR cá nhân ở Đợt 2. | Hoàn thiện cột **Tải tệp** trong Bảng quyền kết hợp | `Chờ tôi chốt` |
| `CD-07D` *(từ `CD-07`)* | Danh mục gói hiển thị trên màn `"Chuyển đổi gói"` (`plans-config.ts` hiện có 5 gói: `FREE`, `STARTER`, `PRO`, `BUSINESS`, `ENTERPRISE`) | **A:** Giữ nguyên đủ 5 gói như `plans-config.ts` (`ENTERPRISE` là nút liên hệ tư vấn)<br>**B:** Chỉ hiển thị một tập con (do chủ dự án chỉ định) | **A** — không tự bỏ `STARTER`/`ENTERPRISE`, không tự đổi giá hay đổi quyền. | Danh sách gói trên UI `/pricing` & modal `"Chuyển đổi gói"` | `Chờ tôi chốt` |
| `CD-07E` *(từ `CD-07`)* | Cách đo hạn mức sản phẩm — **Phân biệt "Sản phẩm trong kho (`products`)" với "Offer/Menu (`offers`)"** | **A:** Đếm theo **`products` đang hoạt động** (khớp tên `active_products` trong `plans-config.ts` — tách bạch với `offers_unlimited: true`)<br>**B:** Đếm theo **`offers` đang hoạt động** như `usage-calculator.ts#L86-89` hiện tại (cần đổi nhãn hiển thị tương ứng) | **A** — vì `plans-config.ts` đã khai báo `offers_unlimited: true` (Offer không giới hạn) và `limits.active_products` là giới hạn sản phẩm; không coi `products` và `offers` là cùng 1 đại lượng. | Sửa nguồn đếm trong `usage-calculator.ts` & nhãn hiển thị Usage | `Chờ tôi chốt` |
| `CD-07F` *(từ `CD-07`)* | Cách bán & hiển thị gói **`ENTERPRISE`** trong luồng `"Chuyển đổi gói"` *(đã xác minh `plans-config.ts` & `billing-service.ts#L42`: chưa có giá cố định, `createBillingOrder` bỏ qua `ENTERPRISE`)* | **A:** Hiển thị & cho tự mua *(hiện chưa đủ cấu hình giá/chu kỳ)*<br>**B:** Hiển thị nút `"Liên hệ tư vấn"` (không tự tạo phiếu thanh toán)<br>**C:** Chưa đưa vào luồng tự mua khi chưa đủ thông tin | **B** (hoặc **C**) — không tự đặt giá, không biến gói liên hệ thành gói thanh toán cố định, không tự bỏ gói. | UI `"Chuyển đổi gói"` & tránh sinh phiếu `0đ` sai nghiệp vụ | `Chờ tôi chốt` |

---

## PHẦN IV — BẢNG QUYỀN KẾT HỢP (`Chờ tôi chốt` — Xét quyền tính năng trước, hạn mức sau)

| Trạng thái kết hợp | Quyền tính năng/sức chứa hiệu lực | Xem dữ liệu | Xử lý đơn cũ | Nhận đơn mới | Tạo sản phẩm | Tải tệp | Dùng Add-on/lượt | Giải thích/căn cứ QD | Điểm cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1. Gói còn hạn + Usage vượt ngưỡng** | Tính năng theo gói hiện tại (`plans-config.ts`); cảnh báo Usage vượt ngưỡng (tham khảo). | Được | Được | Được | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | Cộng hạn mức hiển thị; dùng lượt `USAGE_PACK` theo `QD-06A` | `plans-config.ts` + `QD-07 = A` | `CD-07C`, `CD-07E`, `CD-02` |
| **2. Đang chờ 5 ngày (`B1`) + Usage vượt ngưỡng** | Giữ tạm đầy đủ tính năng gói cũ trong `5 × 24 giờ` chờ + cảnh báo hạn & Usage. | Được | Được | Được | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | Giữ bình thường trong 5 ngày chờ | `QD-11 = B (B1)` + `QD-07 = A` | `CD-07C`, `CD-02` |
| **3. Về `FREE` + Add-on sức chứa còn hạn** | Tính năng về **`FREE`** (`multi_store: false`, `roles_permissions: NONE`); sức chứa hiển thị = `FREE` + Add-on còn hạn *(không mở tính năng ngoài `FREE`)*. | Được | Được | Được *(mức `FREE`)* | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | `PROD_*`/`STORAGE_*` tiếp tục tính sức chứa hiển thị; `STORE_*`/`USER_*` không tự mở `multi_store`/`roles_permissions` ngoài `FREE` | `QD-11` + `QD-06B` + `QD-07 = A` | `CD-07C`, `CD-07B` (quyền mua mới `STORE_*`/`USER_*`) |
| **4. Về `FREE` + `USAGE_PACK` còn dư** | Tính năng về **`FREE`**; bảo lưu lượt `USAGE_PACK` *(không mở tính năng ngoài `FREE`)*. | Được | Được | Được *(mức `FREE`)* | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | **Được dùng trên `FREE`** cho nghiệp vụ `FREE` hỗ trợ (`QD-06A`); **quyền mua mới trên `FREE`** tách riêng tại `CD-07A` | `QD-06A` + `QD-11` | `CD-07A`, `CD-07C`, `CD-02` |
| **5. Về `FREE` + vượt ngưỡng + Add-on/lượt còn hiệu lực** | Tính năng về **`FREE`**; sức chứa hiển thị = `FREE` + Add-on còn hạn; cảnh báo vượt ngưỡng; bảo lưu `USAGE_PACK`. | Được | Được | Được *(mức `FREE`)* | Được *(chưa chặn theo `QD-07 = A`, chỉ cảnh báo)* | `Chờ chốt quyền gói` (`CD-07C`) | Lượt `USAGE_PACK` dư dùng được cho nghiệp vụ `FREE` hỗ trợ; `PROD_*`/`STORAGE_*` tính sức chứa hiển thị; quyền mua mới theo `CD-07A/B` | Tổ hợp `QD-11` + `QD-06A` + `QD-06B` + `QD-07 = A` | `CD-07A/B/C`, `CD-02` |
| **6. Add-on hết hạn nhưng dữ liệu hiện có vượt sức chứa** | Tính năng theo gói nền; sức chứa hiển thị về gói nền; **không xóa dữ liệu**; cảnh báo vượt ngưỡng. | Được | Được | Được | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | Add-on hết hạn dừng cộng sức chứa hiển thị; **người dùng chủ động gửi yêu cầu gia hạn; chỉ gia hạn sau khi Hinex xác nhận tiền** | `QD-06B` + `QD-06C` + `QD-07 = A` | `CD-03A/B`, `CD-07C` |
| **7. Có lịch hạ gói + Add-on còn hạn** | Trước hết kỳ: giữ gói cũ (không hạ sớm) + Add-on còn hạn. Sau hết kỳ: theo bảng `CD-04` + giữ nguyên Add-on còn hạn trong phạm vi gói hiệu lực. | Được | Được | Được | Được *(chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | Add-on sức chứa & `USAGE_PACK` còn hạn không bị xóa khi hạ gói | Chính sách hạ gói cuối kỳ + `CD-04` + `QD-06A/B` | `CD-04A/B/C/D`, `CD-07C` |
| **8. Thanh toán đúng hạn nhưng Hinex chưa duyệt — Trong 5 ngày chờ** | Giữ tạm đầy đủ tính năng gói cũ theo `B1` + nhãn *"Chờ Hinex đối chiếu"* (không tự `PAID`, không kéo dài chờ). | Được | Được | Được | Được | `Chờ chốt quyền gói` (`CD-07C`) | Được *(giữ bình thường trong 5 ngày chờ)* | `QD-11 = B (B1)` | Bằng chứng đối chiếu `customer_paid_at` |
| **9. Thanh toán đúng hạn nhưng Hinex chưa duyệt — Vượt quá 5 ngày chờ** | Tại đúng `end + 5 ngày`, chuyển về **`FREE`** → khách chịu gián đoạn tính năng trả phí tới lúc Admin duyệt; duyệt xong nối kỳ cũ & giữ ngày neo (`QD-11`); xử lý gián đoạn chờ `CD-05`. | Được | Được | Được *(mức `FREE`)* | Được *(mức `FREE`; chưa chặn theo `QD-07 = A`)* | `Chờ chốt quyền gói` (`CD-07C`) | Theo dòng 3 & 4 khi đang tạm ở `FREE` | `QD-11` (mỗi kỳ 1 khoảng chờ `5 × 24 giờ`; tự báo không tự `PAID`) | `CD-05`, `CD-07C` |

---

## PHẦN V — NGOÀI PHẠM VI HIỆN TẠI (`Đề xuất — chưa triển khai`), ĐÃ CHỐT BỎ & LỊCH SỬ

- **Đề xuất — chưa triển khai:** Hạ tầng Production chính thức, UI nhập Giá vốn (`M06-UI`), Upload tệp thật RFQ (`M04-UI`), Mời & phân quyền Nhân viên (`F01`), bật chặn Usage sau này.
- **Đã chốt bỏ:** Chế độ Guest vào khu quản trị; Cổng thanh toán / Webhook ngân hàng thật; API xác minh tài khoản ngân hàng thật.
- **Lịch sử cập nhật:**
  - *19–20/11/2026:* Hoàn tất sửa 10 lỗi bộ 58 ca + 3 lỗi bổ sung (`tsc` 0 lỗi, `105/105` unit test PASS, bộ 58 ca cô lập `M0–M10` PASS 100%).
  - *20/11/2026 (Rà soát 2–8):* Chuẩn hóa trạng thái quyết định, chốt `QD-01`–`QD-11`, lập Bảng quyền kết hợp, đọc cấu hình thực tế `lib/billing/*` & `lib/templates/entitlement.ts`.
  - *20/11/2026 (Rà soát 9):* Sửa tình huống 5/6/9/11 theo đúng `QD`, chuẩn hóa giờ thực tế `[start, end)`, tách bảng Chính sách đã chốt và bảng `CD` nhánh nguyên tử.
  - *20/11/2026 (Rà soát 10 — lượt này):* Làm rõ `CD-03` (trình 2 phương án A theo `paid_at` vs B theo `approved_at` kèm 5 ví dụ cụ thể), bổ sung bảng so sánh hạ tầng chi tiết cho `CD-01`, tách `CD-04A` thành `CD-04A1` (giữ gói đích) & `CD-04A2` (hạn phiếu thanh toán + 5 tình huống tiền đến muộn/đổi giá), bổ sung 2 payload JSON giả & bảng trường 5 cột cho `CD-06A`, và xác minh căn cứ mã nguồn cho gói `ENTERPRISE` (`CD-07F`).
