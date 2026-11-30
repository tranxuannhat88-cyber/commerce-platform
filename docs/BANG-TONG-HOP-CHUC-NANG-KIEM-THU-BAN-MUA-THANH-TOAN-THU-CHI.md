# Bảng Tổng Hợp Chức Năng Kiểm Thử (Tạo Cửa Hàng • Bán Hàng • Mua Hàng • Đặt Hàng • Thanh Toán • Thu Chi)

- **Ngày lập:** 2026-11-19
- **Ứng dụng:** `E:\Ai\code\hinex-local` (môi trường local `http://127.0.0.1:3000`)
- **Mục đích:** Làm **bảng checklist chuẩn** để kiểm thử lặp lại (thủ công hoặc tự động) sau mỗi lần sửa lỗi / thêm tính năng ở 6 nhóm cốt lõi.
- **Lưu ý chuẩn bị phiên khi test trên bản local hiện tại:**
  - **Cửa sổ 1 — Người bán (`Seller`):** Mở `/local-qa` -> nhập `HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET` (trong `.env.local`) -> bấm **Mở phiên seller**.
  - **Cửa sổ 2 (Ẩn danh / Profile riêng) — Người mua (`Buyer`):** Mở `/local-qa` -> bấm **Mở phiên guest**.
  - *(Ghi chú: Luồng Đăng ký/Đăng nhập/Đăng xuất đa tài khoản tự cấp cookie server đang nằm trong backlog `docs/BACKLOG-BO-SUNG-CHUC-NANG-CHO-AI.md` — khi làm xong phần đó sẽ bỏ bước `/local-qa`.)*

---

## 1. Nhóm Tạo & Thiết Lập Cửa Hàng

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **CH-01** | Tạo cửa hàng mới từ dữ liệu trống | `/` -> `/store-settings` | Seller | Từ trạng thái chưa có cửa hàng, nhập Tên cửa hàng + đường dẫn `/s/<slug>` -> bấm **Lưu** -> nhấn **F5**. | Lưu thành công (`HTTP 200`), không báo `STORE_NOT_FOUND`, F5 giữ nguyên tên và slug. | Đã đạt (`TD05`) | `[ ] PASS` / `[ ] FAIL` |
| **CH-02** | Kiểm tra dữ liệu sai & trùng slug | `/store-settings` | Seller | Để trống tên hoặc nhập slug sai ký tự (`!!!`), thử dùng slug đã thuộc chủ khác, bấm lưu lặp. | Báo lỗi rõ ràng, chặn trùng slug (`409`), không tạo trùng hoặc ghi đè cửa hàng khác. | Đã đạt (`TD06`) | `[ ] PASS` / `[ ] FAIL` |
| **CH-03** | Sao chép link & Mã QR cửa hàng | `/store-settings` -> `/s/<slug>` | Seller + Buyer | Bấm **Copy Link Cửa Hàng**, mở **Mã QR**; Buyer mở đúng link và thử 1 slug không tồn tại. | Link & QR đúng đường dẫn hiện tại; Buyer vào đúng storefront; slug sai báo không tìm thấy. | Đã đạt (`TD07`) | `[ ] PASS` / `[ ] FAIL` |
| **CH-04** | Hiển thị công khai & Ẩn thông tin nhạy cảm | `/store/public-settings` -> `/s/<slug>` | Seller + Buyer | Tắt hiển thị Email và tắt hiển thị Hotline/SĐT -> Lưu -> F5 -> mở storefront phía Buyer. | Thông tin đã bật hiển thị đúng; Email và SĐT đã tắt bị ẩn hoàn toàn kể cả ở nút **Chat Zalo**. | Đã sửa sau QA (`TD08` + Zalo) | `[ ] PASS` / `[ ] FAIL` |
| **CH-05** | Tùy chỉnh giao diện, màu, bố cục & khóa mẫu trả phí | `/my-store` -> `/s/<slug>` | Seller + Buyer | Chọn mẫu miễn phí, đổi màu thương hiệu, tắt 1 section (vd: Giới thiệu), thử áp mẫu trả phí chưa mua -> Lưu -> F5. | Giữ màu/section sau F5, section đã tắt ẩn trên storefront; mẫu trả phí bị chặn (`403`). | Đã đạt (`TD09`) | `[ ] PASS` / `[ ] FAIL` |
| **CH-06** | Độ bền lưu cấu hình khi mạng chậm / lỗi 500 / rớt mạng | `/store-settings` | Seller | Lưu khi bật Slow 3G, mô phỏng HTTP 500 hoặc Offline. | Khóa nút chống bấm lặp khi đang lưu; khi lỗi báo rõ và giữ nguyên nội dung đang gõ (không mất nháp). | Đã đạt (`TD10`) | `[ ] PASS` / `[ ] FAIL` |
| **CH-07** | Tách cửa hàng khi đổi ngữ cảnh Cá nhân / Tổ chức | `ContextSwitcher` -> `/store-settings` | Seller | Tạo Tổ chức mới -> chuyển sang Tổ chức xem `/store-settings` -> chuyển lại Cá nhân. | Tổ chức mới không lộ nhầm slug/tên cửa hàng của Cá nhân; quay về Cá nhân vẫn còn nguyên shop cũ. | Đã sửa sau QA (`TD04`) | `[ ] PASS` / `[ ] FAIL` |

---

## 2. Nhóm Bán Hàng (Sản Phẩm, Kho, Menu/Offer & Báo Giá)

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **BH-01** | Tạo sản phẩm gốc (vật lý / dịch vụ) | `/sell/offers` (Tab Thư Viện Sản Phẩm Gốc) | Seller | Tạo sản phẩm vật lý và dịch vụ, điền tên/giá/đơn vị -> Lưu -> F5. | Lưu bền sau F5, không tự bịa giá vốn 50% giá bán. | Đã đạt (`TD11`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-02** | Biến thể, ảnh đại diện & tệp đính kèm sản phẩm | `/sell/offers` (Tab Thư Viện) | Seller | Bật biến thể, bấm `+ Thêm phiên bản` (tạo Size S/M giá khác nhau), tải ảnh + tải 1 file đính kèm -> Lưu -> F5. | Mỗi lần bấm chỉ thêm đúng 1 dòng biến thể; ảnh, biến thể và tệp đính kèm còn nguyên sau F5. | Đã sửa sau QA (`TD12`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-03** | Nhập kho & Lịch sử biến động kho | `/inventory` | Seller | Nhập tồn ban đầu (vd: A=10, B=10) -> F5 -> mở tab **Lịch Sử Biến Động**. | Hiển thị đúng 3 cột `Tồn thực / Đang giữ / Có thể bán` (`10 / 0 / 10`), có đủ dòng lịch sử nhập kho. | Đã đạt (`TD13`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-04** | Tạo & Phát hành Menu / Offer bán hàng | `/sell/offers` -> `/<slug>/o/<offer_slug>` | Seller + Buyer | Tạo Offer liên kết sản phẩm chuẩn (đơn lẻ hoặc Menu nhiều món) -> Buyer mở link Offer -> F5. | Giá, tên, tồn kho khớp sản phẩm gốc; Buyer thấy đúng nội dung sau mở mới và F5. | Đã đạt (`TD14`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-05** | Ẩn / Ngừng bán / Hết tồn / Bản nháp | `/inventory`, `/sell/offers` -> `/s/<slug>` | Seller + Buyer | Đổi sản phẩm sang `HIDDEN`, `DISCONTINUED`, để tồn `0` hoặc Offer `DRAFT` -> kiểm storefront & thử đặt. | Ẩn sản phẩm và ẩn luôn thẻ Offer chỉ chứa hàng ẩn/ngừng bán trên storefront; không hiện tồn giả `99`; API chặn đặt (`404/409`). | Đã sửa sau QA (`TD15`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-06** | Sửa giá Menu không làm sai đơn cũ | `/sell/offers` -> `/sell/orders` | Seller | Sau khi đã có đơn cũ, sửa giá món trong Menu -> Lưu -> F5 -> mở lại đơn cũ. | Menu hiện giá mới sau F5; đơn lịch sử vẫn giữ nguyên đơn giá và tổng tiền lúc đặt. | Đã đạt (`TD17`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-07** | Xóa Offer khi đã có đơn lịch sử | `/sell/offers` | Seller | Xóa 1 Offer -> F5 -> kiểm tra danh sách đơn và sổ cái. | Offer đã xóa không tự quay lại sau F5; không làm mất đơn lịch sử hay số liệu tài chính. | Đã đạt (`TD18`) | `[ ] PASS` / `[ ] FAIL` |
| **BH-08** | Gửi báo giá bán cho Yêu cầu mua (RFQ) | `/r/<ma-rfq>` -> `/sell/quotations` | Seller | Mở link RFQ của Buyer -> chọn sản phẩm chuẩn -> điền giá -> gửi báo giá -> F5 trên `/sell/quotations`. | Báo giá lưu đúng vai trò Seller, hiển thị bền trên danh sách báo giá đã gửi sau F5. | Đã đạt (`TD50–TD51`) | `[ ] PASS` / `[ ] FAIL` |

---

## 3. Nhóm Mua Hàng (Trang Cửa Hàng, Tìm Kiếm, Giỏ Hàng & RFQ)

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **MH-01** | Tìm kiếm theo tên Sản phẩm và tên Menu/Offer | `/s/<slug>` | Buyer | Gõ tên sản phẩm và gõ tên Menu/Offer vào ô tìm kiếm trên trang cửa hàng. | Tìm ra đúng cả sản phẩm lẫn khối Menu/Offer khớp từ khóa (không bị ẩn Offer khi gõ tìm kiếm). | Đã sửa sau QA (`TD19`) | `[ ] PASS` / `[ ] FAIL` |
| **MH-02** | Chọn món lẻ, chọn biến thể & khóa món hết hàng | `/<slug>/o/<offer_slug>` | Buyer | Mở Menu có 1 món còn tồn + 1 món hết tồn (`0`); mở Offer có biến thể (1 còn, 1 hết); thử nhập số lượng vượt tồn (vd: `99`). | Khóa đúng món/biến thể hết hàng; cho đặt lẻ món còn tồn; số lượng tự giới hạn không vượt tồn khả dụng. | Đã đạt (`TD16`, `TD20`) | `[ ] PASS` / `[ ] FAIL` |
| **MH-03** | Giỏ hàng chung trên trang cửa hàng | `/s/<slug>` -> `CartDrawer` -> `/<slug>/checkout` | Buyer | Bấm nút **Thêm vào giỏ** trên thẻ sản phẩm -> mở biểu tượng Giỏ hàng -> chỉnh số lượng -> sang `/checkout` -> F5. | Thêm được vào giỏ chung, tổng tiền cập nhật đúng, sang trang checkout và giữ giỏ qua F5. | Đã sửa sau QA (`TD21`) | `[ ] PASS` / `[ ] FAIL` |
| **MH-04** | Đăng Yêu cầu mua (RFQ) & Chấp nhận báo giá | `/buy/requests` -> `/buy/quotations` | Buyer | Tạo RFQ mới (không đính tệp) -> nhận báo giá từ Seller -> bấm **Chấp nhận** -> F5. | Không tự gắn file PDF mẫu giả; chấp nhận tạo đơn `NEW`, giá/phí đúng (không cộng ship 2 lần), giữ đúng tồn kho bên bán. | Đã đạt (`TD49–TD51`) | `[ ] PASS` / `[ ] FAIL` |
| **MH-05** | Hiển thị Mobile & Desktop | `/<slug>/o/<offer_slug>` | Buyer | Kiểm chọn món và modal đặt hàng ở màn hình điện thoại (`390x844`) và máy tính (`1440x900`). | Nút **Tiếp tục đặt hàng**, form nhập thông tin và nút **Xác nhận đặt hàng** thấy rõ, bấm được, không bị che. | Đã đạt (`TD25`) | `[ ] PASS` / `[ ] FAIL` |

---

## 4. Nhóm Đặt Hàng, Xử Lý & Theo Dõi Đơn Hàng

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **DH-01** | Kiểm tra dữ liệu bắt buộc khi đặt hàng | Modal Checkout trên Offer | Buyer | Bỏ trống họ tên / địa chỉ (với hàng vật lý) hoặc nhập SĐT sai -> bấm **Xác nhận đặt hàng**. | Chặn gửi đơn, báo lỗi rõ ràng, không tạo đơn rỗng trên server. | Đã đạt (`TD22`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-02** | Đặt đơn hàng vật lý (Giao tận nơi / Nhận tại cửa hàng) | `/<slug>/o/<offer_slug>` -> `/<slug>/order/<ma-don>` | Buyer | Đặt đơn giao tận nơi (`DELIVERY`) và đơn nhận tại quầy (`STORE_PICKUP`, ship `0đ`). | Tạo đúng 1 mã đơn, đúng số lượng/tổng tiền/phí ship, chuyển ngay tới trang theo dõi đơn; kho chuyển sang **Đang giữ**. | Đã đạt (`TD23`, `TD42`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-03** | Đặt đơn Dịch vụ / Sản phẩm số | `/<slug>/o/<offer_slug>` | Buyer | Đặt Offer dịch vụ (không cần giao hàng vật lý) -> F5. | Tự chọn `ON_SITE_SERVICE`, không bắt nhập địa chỉ giao, phí ship `0đ`, không ảnh hưởng kho hàng vật lý. | Đã đạt (`TD41`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-04** | Chống gửi lặp / Phục hồi khi rớt mạng lúc đặt đơn | Modal Checkout | Buyer | Ngắt mạng ở lần bấm đặt đầu tiên -> nối mạng bấm đặt lại. | Lần đầu báo lỗi và giữ nguyên form/modal; gửi lại chỉ sinh đúng **1 đơn** và giữ tồn **1 lần**. | Đã đạt (`TD24`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-05** | Tranh chấp tồn kho cuối (`available = 1`) | 2 phiên Buyer song song | 2 Buyer | Còn đúng 1 sản phẩm khả dụng; 2 khách bấm đặt đồng thời cùng lúc. | Không bán âm kho: đúng **1 khách thành công (`201`)**, **1 khách bị từ chối hết hàng (`409`)**, kho còn `[1, 1, 0]`. | Đã đạt (`TD57`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-06** | Xử lý vòng đời đơn chuẩn & xuất kho đúng lúc | `/sell/orders` <-> `/<slug>/order/<ma-don>` | Seller + Buyer | Chuyển đơn `NEW -> CONFIRMED -> PREPARING -> DELIVERING -> COMPLETED`, thử gửi lặp bước giao hàng; Buyer F5 mỗi bước. | Chỉ trừ **Tồn thực** và xuất kho 1 lần tại bước `DELIVERING` (gửi lặp không trừ 2 lần); hoàn tất COD chưa thu giữ `COD_PENDING`; 2 phía khớp trạng thái sau F5. | Đã đạt (`TD26–TD29`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-07** | Chặn chuyển trạng thái nhảy cóc & hủy sau xuất kho | `/sell/orders` | Seller | Thử nhảy thẳng `NEW -> DELIVERING/COMPLETED`, và khi đã `DELIVERING` thử hủy đơn. | Từ chối toàn bộ (`409`); khi đã xuất giao, UI ẩn nút Hủy và không tự trả kho. | Đã đạt (`TD30`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-08** | Hủy đơn trước giao (chưa thu & đã thu) + Banner đồng nhất | `/sell/orders` <-> `/<slug>/order/<ma-don>` | Seller + Buyer | Hủy đơn COD chưa thu và hủy đơn VietQR đã thu trước bước giao hàng -> Buyer F5 trong cùng phiên gốc. | Nhả phần **Đang giữ** về khả dụng (không tăng tồn thực); trang Buyer hiện rõ **ĐÃ HỦY** (hoặc **ĐÃ HỦY – ĐÃ GHI NHẬN THANH TOÁN**), không còn banner hẹn thu COD hay mã QR chờ trả; hàng đơn hủy ngoài `/sell/orders` ẩn nút `Thu COD`. | Đã sửa sau QA (`TD36–TD39` + nút Thu COD) | `[ ] PASS` / `[ ] FAIL` |
| **DH-09** | Bảo vệ quyền xem đơn của khách khác | `/<slug>/order/<ma-don>` | Buyer khác | Dùng trình duyệt/cookie khách khác mở trực tiếp link đơn của người khác. | Chặn xem dữ liệu nhạy cảm (`404` trên `/api/orders/lookup`, `403` trên `/api/sync/orders`), không lộ tên/SĐT/địa chỉ khách. | Đã đạt (`TD40`) | `[ ] PASS` / `[ ] FAIL` |
| **DH-10** | Đánh giá 2 chiều (Double-blind), Passport & Danh bạ khách | `/<slug>/order/<ma-don>`, `/sell/orders`, `/parties`, `/transaction/<id>/verify` | Seller + Buyer | Đơn `NEW` không cho đánh giá; đơn `COMPLETED` gửi đánh giá từ Buyer (ẩn) rồi Seller (hiện cả 2); mở `/parties` và Passport. | Đủ 2 bên mới `PUBLISHED`; Passport hiện đúng đơn/shop; `/parties` tự đồng bộ khách đã đặt đơn (bền qua F5). *(Lưu ý: `/verify/document` vẫn là mô phỏng local.)* | Đã sửa sau QA (`TD52–TD53`) | `[ ] PASS` / `[ ] FAIL` |

---

## 5. Nhóm Thanh Toán & Vận Chuyển (COD, VietQR, STK, Freeship, Báo Phí Sau)

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **TT-01** | Ghi nhận thu tiền COD sau giao & chống thu trùng | `/sell/orders` | Seller | Trên đơn COD đã hoàn tất (`COD_PENDING`), bấm **Ghi nhận đã thu COD** -> F5 -> thử gọi lặp. | Đơn chuyển `PAID`, sinh đúng 1 bút toán thu trên sổ cái, UI ẩn nút thu; gửi lặp trả `409 ALREADY_PAID`, không cộng tiền 2 lần. | Đã đạt (`TD31–TD32`) | `[ ] PASS` / `[ ] FAIL` |
| **TT-02** | Quản lý Tài khoản Ngân hàng nhận tiền | `/store-settings` (Tab 3) | Seller | Thêm 2 STK mới -> kiểm nhãn xác minh -> bấm **Sửa** đổi tên/số TK -> đổi mặc định -> xóa STK phụ -> F5. | STK mới hiện **"Chưa xác minh"** (chỉ `VERIFIED` mới hiện *"Đã Xác Thực"*); nút **Sửa** lưu bền qua F5; đổi mặc định & xóa đồng bộ đúng. *(Chưa có xác minh ngân hàng thật.)* | Đã sửa sau QA (`TD33`) | `[ ] PASS` / `[ ] FAIL` |
| **TT-03** | Thanh toán chuyển khoản VietQR (mô phỏng local) | `/<slug>/order/<ma-don>` | Buyer + Seller | Đặt đơn chọn VietQR -> kiểm ảnh QR (đúng số tiền, STK mặc định, nội dung mã đơn) -> bấm **Giả Lập Thanh Toán Ngay** -> F5 cả 2 phía. | Ảnh QR hiển thị đúng thông tin đơn & STK; sau thanh toán `payment_status = PAID` nhưng `order_status` vẫn giữ `NEW` chờ Seller xử lý; sinh 1 bút toán thu. *(Local chỉ mô phỏng, chưa có webhook ngân hàng thật.)* | Đã đạt (`TD34–TD35`) | `[ ] PASS` / `[ ] FAIL` |
| **TT-04** | Miễn phí vận chuyển (Freeship) cấp Cửa hàng & cấp Offer | `/store-settings` (Tab 4), `/sell/offers` -> Checkout | Seller + Buyer | Đặt ship `30.000đ`, Freeship từ `200.000đ` ở Cửa hàng (cho Offer kế thừa) và ở Offer override -> thử đặt `<200k`, `=200k`, `>200k` -> tắt Freeship (dù còn số `200.000` hoặc đặt `0`) -> thử đặt `300k`. | Cả cấp Cửa hàng kế thừa lẫn Offer override đều tính đúng **`30.000 / 0 / 0`**; khi tắt công tắc Freeship dù còn số ngưỡng vẫn tính lại **`30.000đ`**. | Đã sửa sau QA (`TD43`) | `[ ] PASS` / `[ ] FAIL` |
| **TT-05** | Báo phí vận chuyển sau (`Quote Later`) | `/store-settings` (Tab 4), `/sell/orders` <-> Buyer | Seller + Buyer | Đặt đơn chọn **Báo Phí Giao Sau** -> kiểm chặn thanh toán khi `QUOTING` -> báo phí `0đ` -> đặt đơn khác báo `25.000đ` -> thanh toán -> thử sửa lại phí. | Khi `QUOTING` chặn thanh toán (`409`); báo `0đ` hợp lệ (`QUOTED`); báo `25k` cập nhật đúng tổng tiền & QR (`125k`); đã thanh toán thì khóa không cho sửa lại phí (`409`). | Đã đạt (`TD44`) | `[ ] PASS` / `[ ] FAIL` |

---

## 6. Nhóm Thu – Chi, Sổ Cái & Báo Cáo Tài Chính

| Mã | Chức năng | Màn hình / Đường dẫn | Vai trò | Thao tác kiểm thử chính | Kết quả phải đạt | Trạng thái hiện tại | Kết quả test lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **TC-01** | Đối chiếu Doanh số / Đã thu (Cash) / Phải thu qua chuỗi đơn chuẩn A–D | `/` (Dashboard) & `/finance` | Seller | Chạy lần lượt 4 đơn chuẩn `A` (280k COD), `B` (130k COD hủy), `C` (130k VietQR đã thu rồi hủy), `D` (300k dịch vụ chưa thu) và kiểm số sau mỗi mốc `M0–M10`. | Khớp 100% bảng chuẩn mục 7 bên dưới: cuối cùng **Doanh số 580.000 / Đã thu 410.000 / Phải thu 300.000**; không lấy tiền đã thu của đơn hủy C bù vào phải thu của đơn D. | Đã đạt (`TD45`) | `[ ] PASS` / `[ ] FAIL` |
| **TC-02** | Đơn hủy chờ đối soát & Nhật ký sổ cái | `/finance` | Seller | Sau khi hủy đơn C đã thu (`130.000đ`), kiểm thẻ **Đơn Hủy Chờ Đối Soát** và danh sách **Nhật Ký Sổ Cái**. | Hiện đúng **130.000đ (1 đơn hủy đã ghi nhận thu)**, không tự trừ/tự hoàn tiền; sổ cái có đúng **2 bút toán thu** (`280k` + `130k` = `410.000đ`). | Đã đạt (`TD46`) | `[ ] PASS` / `[ ] FAIL` |
| **TC-03** | Giá vốn (COGS), Lãi gộp & Cảnh báo thiếu giá vốn | `/` & `/finance` | Seller | Xem báo cáo với sản phẩm/dịch vụ chưa khai báo giá vốn (`cost_price` trống). | Cả `/` và `/finance` đồng nhất hiện cảnh báo **"Chưa đủ dữ liệu giá vốn"** (nêu rõ số đơn chưa khai báo), không tự nhân `50%` giá bán làm giá vốn giả. | Đã đạt (`TD47`) | `[ ] PASS` / `[ ] FAIL` |
| **TC-04** | Ghi nhận Chi phí vận hành & chống ghi trùng | `/finance` | Seller | Thêm khoản chi `10.000đ` -> gửi lặp cùng thao tác -> F5 -> mở tab **Quản Lý Chi Phí**. | Sinh đúng **1 khoản chi** + **1 bút toán `DEBIT` 10.000đ**; Chi phí vận hành tăng `10.000đ`, Lợi nhuận ước tính giảm `10.000đ`; F5 giữ bền, không nhân đôi. *(Chạy trên dữ liệu riêng hoặc tách sau khi chốt bảng A–D.)* | Đã đạt (`TD48`) | `[ ] PASS` / `[ ] FAIL` |

---

## 7. Bảng Đáp Án Chuẩn Tiền & Kho (Dùng Đối Chiếu Nhanh Khi Kiểm Thử Lại)

> **Dữ liệu chuẩn:** Phí giao `30.000đ`, không freeship; Sản phẩm **A** giá `100.000đ` (nhập 10), Sản phẩm **B** giá `50.000đ` (nhập 10); Dịch vụ **D** `200.000 + 100.000 = 300.000đ`.
> - **Đơn A:** 2 A + 1 B + 30k ship = `280.000đ` (COD) -> giao hoàn tất -> thu COD.
> - **Đơn B:** 1 A + 30k ship = `130.000đ` (COD) -> hủy trước giao.
> - **Đơn C:** 1 A + 30k ship = `130.000đ` (VietQR) -> thanh toán -> hủy trước giao.
> - **Đơn D:** Dịch vụ `300.000đ`, ship `0đ`, chưa thu.

| Mốc | Sự kiện | Doanh số | Đã thu (Cash) | Phải thu | Đối soát đơn hủy | Số bút toán thu | Kho A (`Thực/Giữ/Khả dụng`) | Kho B (`Thực/Giữ/Khả dụng`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: |
| **M0** | Ban đầu (nhập kho A=10, B=10) | 0 | 0 | 0 | 0 | 0 | `10 / 0 / 10` | `10 / 0 / 10` |
| **M1–M2** | Đặt A -> Xác nhận -> Chuẩn bị | 280.000 | 0 | 280.000 | 0 | 0 | `10 / 2 / 8` | `10 / 1 / 9` |
| **M3** | Giao & Hoàn tất A (chưa thu COD) | 280.000 | 0 | 280.000 | 0 | 0 | `8 / 0 / 8` | `9 / 0 / 9` |
| **M4** | Thu COD Đơn A | 280.000 | 280.000 | 0 | 0 | 1 | `8 / 0 / 8` | `9 / 0 / 9` |
| **M5** | Đặt Đơn B (COD) | 410.000 | 280.000 | 130.000 | 0 | 1 | `8 / 1 / 7` | `9 / 0 / 9` |
| **M6** | Hủy Đơn B trước giao | 280.000 | 280.000 | 0 | 0 | 1 | `8 / 0 / 8` | `9 / 0 / 9` |
| **M7** | Đặt Đơn C (VietQR, chưa thu) | 410.000 | 280.000 | 130.000 | 0 | 1 | `8 / 1 / 7` | `9 / 0 / 9` |
| **M8** | Thanh toán Đơn C | 410.000 | 410.000 | 0 | 0 | 2 | `8 / 1 / 7` | `9 / 0 / 9` |
| **M9** | Hủy Đơn C (đã thu trước giao) | 280.000 | 410.000 | 0 | 130.000 | 2 | `8 / 0 / 8` | `9 / 0 / 9` |
| **M10** | Đặt Đơn D (Dịch vụ, chưa thu) | **580.000** | **410.000** | **300.000** | **130.000** | **2** | **`8 / 0 / 8`** | **`9 / 0 / 9`** |
