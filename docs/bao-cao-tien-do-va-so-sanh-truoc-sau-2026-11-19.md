# Báo cáo tiến độ Hinex — Kết quả sửa logic, so sánh trước–sau và đề xuất tính năng

> **Tài liệu tham khảo/lịch sử review.** Theo lựa chọn của người dùng ngày 19/11/2026, báo cáo dùng chính cho họp và chuẩn bị trình diễn là [BAO-CAO-TONG-HOP-VA-SO-SANH-DEMO.md](/E:/Ai/code/hinex-local/docs/BAO-CAO-TONG-HOP-VA-SO-SANH-DEMO.md). Giữ tài liệu này để tra chi tiết nghiệm thu và lịch sử hai phát hiện đã đóng.

Ngày tổng hợp: 19/11/2026. Workspace: `E:\Ai\code\hinex-local`.

**Cập nhật hiện hành — Đợt 3, Round 2 (19/11/2026):** Đã đọc lại mã, các ca kiểm thử bổ sung và log hiện hành. Hai phát hiện của lần review trước ở mục 3 đã được khép kín. Có thể chốt nghiệm thu local cho sáu hạng mục logic Đợt 3 dựa trên mã và bằng chứng đã lưu; chưa phát hiện điểm chặn mới trong phần được kiểm tra. Không chạy lại kiểm thử hoặc mở ứng dụng trong lượt review này.

## 1. Tình trạng dùng để báo cáo

| Phần việc | Trạng thái | Phạm vi xác nhận |
| --- | --- | --- |
| Đợt 1 — Round 4 | Đã nghiệm thu local | Logic đơn–kho–tiền, vận chuyển, sản phẩm, chi phí và phục hồi thao tác. |
| Đợt 2 — Round 5 | Đã nghiệm thu local | Biến thể Offer, lưu cài đặt, mẫu giao diện, logic thuê bao/Add-on và cô lập đúng chủ thể. |
| Đợt 3 — Round 2, ngày 19/11 | Đã nghiệm thu local | Sáu hạng mục sửa logic; hai phát hiện trước đã đóng. Log hiện hành ghi 86/86 unit test, TypeScript, build 58/58, API smoke và 5 lượt trình duyệt đạt. Chi tiết đóng phát hiện ở mục 3. |
| Tính năng đề xuất | Chưa triển khai | Chỉ dùng để thảo luận với trưởng nhóm, xem mục 6. |

Đây là kết quả trong môi trường local. Chưa xác nhận các thay đổi đã xuất hiện trên web thật. Lượt review ngày 19/11 chỉ đọc mã, bài kiểm thử và log; không khởi động ứng dụng, chạy lại kiểm thử hoặc sửa mã ứng dụng. Các bước trình diễn dưới đây là hướng dẫn chuẩn bị, chưa được thực hiện trong lượt review này.

## 2. Đã sửa những gì và người dùng thấy khác ở đâu?

“Trước đây” dựa trên hồ sơ lỗi và mã trước sửa đã đối chiếu. Không khẳng định web thật hiện vẫn còn nguyên các lỗi đó.

| Hạng mục | Trước đây | Sau sửa trên local | Nơi xem / tình trạng |
| --- | --- | --- | --- |
| Đơn hàng và tồn kho | Một số thao tác đổi trạng thái/hủy chỉ lưu ở trình duyệt; tải lại có thể quay về trạng thái cũ, tồn kho không khớp. | Trạng thái và biến động kho được lưu server. Đặt đơn giữ chỗ; xuất giao/bàn giao tại cửa hàng mới trừ tồn thực. Hủy trước xuất giải phóng giữ chỗ. | `/sell/orders`, `/inventory` — đã nghiệm thu Đợt 1/cốt lõi v2.5. |
| Công nợ và tiền đã thu | Tiền đã thu của đơn hủy có thể bị trừ vào công nợ đơn khác. | Giữ nguyên tiền đã thu; tính phải thu trên các đơn còn hiệu lực; tách khoản đơn hủy đã trả tiền để đối soát. | `/finance` — đã nghiệm thu. Không tự hoàn tiền. |
| Chi phí vận hành | Khoản chi/bút toán có thể biến mất sau đồng bộ hoặc tải lại. | Lưu đồng thời khoản chi và bút toán. Phục hồi thao tác khi mất phản hồi tránh ghi thêm ngoài ý muốn. | `/finance` — đã nghiệm thu. |
| Báo phí vận chuyển sau | Phí mới có thể mất sau polling; thanh toán lệch tổng tiền; có thể giao khi chưa chốt phí. | Phí lưu bền, phí 0đ hợp lệ; chặn thanh toán/xuất giao khi còn chờ báo phí. RFQ đã có phí không bị tính thêm lần nữa. | `/sell/orders` — đã nghiệm thu. |
| Miễn phí vận chuyển | Hai bộ tính phí có thể áp ngưỡng khác nhau. | Thống nhất cờ bật/tắt ngưỡng và tính theo tiền hàng; tổng tiền và thông tin giao nhận khớp nhau. | `/store-settings`, checkout — đã nghiệm thu. |
| Sản phẩm ẩn và tồn cho khách | Sản phẩm ẩn có thể vẫn mua được; tồn 0/thiếu dữ liệu có thể hiện 99; một dòng hết hàng có thể khóa cả catalog. | Chặn sản phẩm không khả dụng; chiếu tồn từ server theo từng dòng/biến thể; catalog còn dòng khả dụng vẫn mở. | `/inventory`, Offer công khai — đã nghiệm thu. |
| Thêm phiên bản Offer | Bấm một lần có thể sinh hai dòng trong môi trường phát triển. | Một lần thêm đúng một dòng; sửa/xóa ảnh, tệp, phiên bản không sửa trực tiếp dữ liệu cũ. | `/sell/offers` — đã nghiệm thu Đợt 2. |
| Cài đặt công khai và mẫu giao diện | Có thể mất cài đặt sau F5; mẫu đã chọn quay về mặc định; polling đè bản nháp. | Cài đặt lưu server; F5 giữ mẫu/màu/phần hiển thị. Khóa khi lưu, báo lỗi và giữ nháp khi thất bại. Lưu logo không xóa dấu nháp chưa lưu. | `/store/public-settings`, `/my-store` — đã nghiệm thu Đợt 2. |
| Gói dịch vụ và Add-on | Mua Add-on có thể đổi nhầm gói nền/kỳ hạn; xác nhận lặp hoặc dùng nhầm dữ liệu chủ thể. | Đã bảo toàn gói, kỳ hạn, lịch hủy; xác nhận lặp không cộng thêm; chặn nhầm chủ thể. Đợt 3 bổ sung giữ Add-on khi đổi gói nền. | `/settings/billing`, `/billing/checkout` — Đợt 2 đã nghiệm thu; phần bổ sung Đợt 3 có unit test đạt. Thanh toán vẫn mô phỏng. |
| Usage/thành viên | Có số cứng 3 thành viên, 12.4GB/0.8GB; bỏ sót đơn đang giao. | Đếm theo dữ liệu trong phạm vi đang mở, thống kê tháng lịch có nhãn tham khảo; dung lượng thiếu nguồn đo ghi “Chưa xác định”. Danh sách thành viên dùng bản ghi đang có, nút mời ghi rõ chưa hỗ trợ. | `/settings`, `/settings/billing` — đã triển khai Đợt 3, có bằng chứng kiểm thử. Chưa phải đã làm chức năng mời nhân viên. |
| Tệp RFQ | Tự gắn một PDF mẫu dù người dùng không tải tệp. | Không có tệp thật thì lưu danh sách đính kèm rỗng. | `/buy/requests` — đã triển khai Đợt 3, có bằng chứng kiểm thử. |
| Giá vốn | Tự lấy 50% giá bán hoặc gán 0; lợi nhuận có thể dựa trên số liệu giả. | Hàng vật lý lấy giá vốn từ sản phẩm/biến thể chuẩn; 0đ hợp lệ khác với chưa khai báo; dịch vụ/sản phẩm số thiếu nguồn giá vốn cũng giữ cảnh báo. Không sửa đơn cũ. | `/finance` — đã nghiệm thu local tại Đợt 3 Round 2. Chưa bổ sung UI nhập giá vốn. |
| Tài khoản nhận tiền | Tự đánh dấu đã xác minh; có thao tác lưu/xóa chưa phản ánh đúng server. | Tài khoản mới chưa xác minh; chờ server xác nhận; xóa tài khoản mặc định tự chọn tài khoản còn lại; xóa hết có xác nhận rõ. Sửa thông tin và đặt mặc định trong Offer được hợp nhất một lần lưu. | `/store-settings`, phần tài khoản tại `/sell/offers` — đã nghiệm thu local tại Đợt 3 Round 2. |

## 3. Lịch sử hai phát hiện và kết quả khép kín ở Round 2

Các mô tả nguyên nhân bên dưới là **lịch sử của bản trước Round 2**, không phải lỗi còn mở của mã đã đọc lại. Mỗi điểm có kết quả khép kín riêng để người nhận không nhầm trạng thái.

### 3.1. Sửa tài khoản ngân hàng mặc định có thể bị ghi đè bằng dữ liệu cũ

- Vị trí: `app/(dashboard)/sell/offers/page.tsx:460–470` và `lib/db/store.ts:1203–1233`.
- Tình huống: trong màn hình Offer, sửa số tài khoản hoặc tên chủ tài khoản, giữ/chọn cờ mặc định rồi lưu. Handler gửi `updatePaymentAccount`, sau đó gửi tiếp `setDefaultPaymentAccount`.
- Hàm thứ hai vẫn có thể giữ danh sách tài khoản từ lần render trước, nên request tiếp theo thay lại danh sách bằng thông tin cũ. Giao diện có thể báo lưu thành công trong khi thay đổi vừa nhập bị mất.
- Cần sửa: hợp nhất cập nhật thông tin + mặc định vào một lần lưu; hoặc đọc dữ liệu mới nhất trước thao tác tiếp theo, đồng thời dùng danh sách chuẩn hóa server trả về để cập nhật client.
- Ca nghiệm thu: có A mặc định và B phụ; sửa thông tin A rồi lưu, sau đó sửa thông tin B và chọn B mặc định. Kiểm tra dữ liệu mới, chỉ một mặc định, server và F5 đều khớp.

**ĐÃ ĐÓNG — Round 2:** `handleSaveBankAccountForm` đã bỏ lần gọi đặt mặc định thừa; `updatePaymentAccount` gộp cập nhật thông tin và đổi mặc định trong một lần lưu. Bốn thao tác tài khoản đều đọc dữ liệu mới nhất từ localStorage. Bài `tests/browser/batch3-logic-fixes-flow.py` bổ sung tình huống sửa `777666555` thành `777666999`, đổi tên chủ thành `NGUYEN VAN C UPDATED` và chọn mặc định; đếm đúng **1 POST `/api/sync/store`**, sau F5 kiểm tra localStorage và `/api/sync/full-state` cùng giữ thông tin mới và tài khoản mặc định trên cửa hàng. Log hiện hành ghi PASS.

### 3.2. Dịch vụ/sản phẩm số bị tự coi là đã khai báo giá vốn 0đ

- Vị trí: `lib/server/order-engine.ts:175–176`.
- `resolveCanonicalCostPrice` hiện trả `{ cost_price: 0, cost_price_declared: true }` cho mọi dòng không phải `PRODUCT`, dù không có dữ liệu xác nhận giá vốn bằng 0.
- Hệ quả: đơn SERVICE/DIGITAL_PRODUCT có thể hiện COGS 0 và lợi nhuận đủ dữ liệu mà không có cảnh báo. Chưa có quy tắc đã duyệt cho phép coi mọi dịch vụ/sản phẩm số là không có chi phí.
- Cần sửa logic tối thiểu: thiếu nguồn giá vốn được xác nhận thì giữ trạng thái chưa khai báo; không cần xây thêm form nhập giá vốn trong đợt này.
- Ca nghiệm thu: tạo đơn dịch vụ chưa khai báo chi phí, qua Offer và RFQ; kiểm tra dấu chưa khai báo từ server tới `/finance`. Giá vốn 0 được xác nhận hợp lệ vẫn là một trường hợp khác.

**ĐÃ ĐÓNG — Round 2:** helper chung `resolveCanonicalCostPrice` đã trả `cost_price_declared: false` cho dòng không phải `PRODUCT`; cả đường Offer và RFQ dùng helper này. Ca unit trong `financial-metrics.test.mts` tạo đơn SERVICE qua `createOfferOrder`, xác nhận dấu chưa khai báo và `hasUndeclaredCost === true`. Ca trình duyệt xác nhận cảnh báo SERVICE trên `/finance`. Chưa tuyên bố có một ca trình duyệt riêng tạo RFQ SERVICE để kiểm tra giá vốn; phần RFQ được đối chiếu đường gọi helper chung và có regression RFQ hiện hành.

Các phát hiện ban đầu được suy ra trực tiếp từ mã và đường gọi. Review Round 2 đã đọc mã sửa, bài kiểm thử bổ sung và log mới để đóng hai điểm; không chạy lại. Phần trình duyệt kiểm tra cảnh báo giá vốn vẫn dùng dữ liệu UI được chuẩn bị trong localStorage; bằng chứng tạo SERVICE qua command và truyền vào hàm tính tài chính nằm ở unit test, không đánh đồng hai mức kiểm chứng.

## 4. Cách chuẩn bị hai bản để so sánh trực tiếp

1. Dùng hai bản local độc lập: bản trước sửa từ nguồn gốc được bảo toàn và bản sau sửa từ `hinex-local`. Mỗi bản có thư mục dữ liệu riêng và cửa sổ/hồ sơ trình duyệt riêng.
2. Chuẩn bị dữ liệu thử tương đương: cùng sản phẩm, tồn kho, mẫu cửa hàng, trạng thái đơn và khoản tiền. Khác dữ liệu không tự chứng minh khác logic.
3. Ghi rõ trên màn hình hoặc ghi chú trình bày: **TRƯỚC SỬA** và **SAU SỬA**, kèm ngày/mốc mã. Các địa chỉ mở sẽ được xác định khi chuẩn bị môi trường; tài liệu này không xác nhận máy chủ nào đang chạy.
4. Với lỗi nhân đôi do StrictMode, cần điều kiện môi trường phát triển tương đương. Không cam kết lỗi sẽ xuất hiện trên bản Production.
5. Có thể mở web thật cạnh local để xem giao diện, nhưng chưa xác minh web thật còn ở mốc trước sửa. Các thao tác tạo đơn, chi phí, thay ngân hàng và thanh toán trong kịch bản này chỉ dùng dữ liệu thử ở local, không thao tác dữ liệu thật.

## 5. Kịch bản trình bày trước–sau

### Demo A — Thêm phiên bản Offer (khoảng 1 phút)

- Mở `/sell/offers` ở hai bản, mở bản nháp Offer tương đương có phiên bản.
- Ghi số dòng ban đầu; bấm “+ Thêm phiên bản” đúng một lần.
- Bản sau: tăng đúng một dòng. Bản trước: đối chiếu lỗi đã ghi nhận nếu tái hiện trong môi trường tương đương.
- Câu trình bày: “Đã sửa việc thao tác một lần tạo dữ liệu hai lần.”

### Demo B — Giữ mẫu và màu sau F5 (khoảng 2 phút)

- Mở `/my-store`, chọn mẫu miễn phí Minimal, đổi màu thành đỏ, tắt phần Giới thiệu; bấm “Lưu thay đổi”.
- Chờ hết trạng thái lưu, chờ thêm ít nhất một chu kỳ đồng bộ rồi F5.
- Bản sau: mẫu, màu đỏ và lựa chọn ẩn Giới thiệu còn nguyên. Đối chiếu hành vi bản trước và ghi đúng những gì quan sát được.
- Câu trình bày: “Cài đặt hiện được giữ sau tải lại, thay vì chỉ thay đổi tạm trên màn hình.”

### Demo C — Cài đặt công khai/chính sách (khoảng 1 phút)

- Mở `/store/public-settings`; đổi một tùy chọn và nhập một dòng chính sách thử.
- Lưu, chờ đồng bộ và F5. Kiểm tra cả ô nhập và phần công khai tương ứng.
- Bản sau: dữ liệu đã lưu còn nguyên; nếu lưu thất bại phải báo lỗi thay vì báo thành công.

### Demo D — Thông tin thật thay số liệu mẫu (khoảng 1 phút)

- Mở `/settings`: bản sau chỉ liệt kê thành viên đang có trong dữ liệu tổ chức và ghi rõ nút mời chưa hỗ trợ.
- Mở `/settings/billing`: chỉ ra nhãn tháng thống kê và “Chưa xác định” ở dung lượng chưa đo.
- Câu trình bày: “Đã bỏ số liệu trình diễn dễ gây hiểu nhầm; chưa có dữ liệu thì thể hiện rõ, không tự điền một con số.”

### Demo E — RFQ không tự có PDF (khoảng 1 phút)

- Mở `/buy/requests`, tạo một yêu cầu thử không tải tệp, rồi mở chi tiết.
- Bản sau không xuất hiện PDF mẫu. Đây là sửa dữ liệu tự sinh, không phải đã bổ sung chức năng upload.

### Demo F — Giá vốn và tài khoản ngân hàng (đã khép mục 3 tại Round 2)

- Giá vốn: chuẩn bị hai đơn vật lý mới: một đơn từ sản phẩm có giá vốn 0 đã khai báo, một đơn từ sản phẩm chưa khai báo. Mở `/finance` để chỉ ra sự khác nhau về cảnh báo. Cần bộ dữ liệu thử phù hợp; không tự sửa đơn lịch sử để dựng demo.
- Tài khoản: trên `/store-settings`, dùng hai tài khoản thử A/B; xóa A mặc định, F5 xác nhận B trở thành mặc định và A không quay lại. Trên `/sell/offers`, sửa số/tên một tài khoản và chọn mặc định trong cùng lần lưu; F5 xác nhận thông tin mới còn nguyên. Ca này đã có bằng chứng trình duyệt đạt tại Round 2; buổi trình diễn trực tiếp vẫn cần chuẩn bị hai môi trường như mục 4.

Mỗi demo nên ghi lại: mốc bản trước/bản sau, dữ liệu đầu vào, thao tác, kết quả quan sát thực tế, ảnh trước và ảnh sau. Chưa thực hiện thì ghi “Chưa trình diễn”, không ghi PASS từ mô tả dự kiến.

## 6. Đề xuất bổ sung tính năng để trưởng nhóm bàn bạc

Toàn bộ danh sách sau **chưa triển khai trong phạm vi sửa logic**:

| Đề xuất | Lợi ích / quyết định cần bàn |
| --- | --- |
| Mời và quản lý thành viên tổ chức | Mời/nhận lời mời, tài khoản nhân viên và quyền theo vai trò; cần chốt cách xác nhận, quyền và hạn mức. |
| Luồng mua/tiếp tục thanh toán Add-on và chứng từ chi tiết | Người dùng đi hết luồng từ đơn chờ tới xác nhận; xem/in chứng từ từ dữ liệu thực, tránh nút chỉ hiện mã. |
| UI lên lịch hạ gói | Chọn gói đích, ngày hiệu lực và cách xử lý quyền lợi Add-on. |
| Lưu toàn bộ Billing trên server | Lịch sử gói, Add-on, đơn Billing và chứng từ không phụ thuộc một trình duyệt. |
| Thanh toán và Webhook thật | Cần chọn đơn vị tích hợp, cách xác thực giao dịch, xử lý lặp/thất bại và đối soát. Tách quyết định này khỏi lưu Billing server. |
| Xác minh tài khoản ngân hàng thật | Có nguồn xác minh trước khi hiển thị VERIFIED. |
| Upload tài liệu RFQ | Chọn định dạng, dung lượng, quyền xem/tải và cách tính dung lượng. |
| Nhập và quản lý giá vốn | Chốt giá khai báo cố định hay phương pháp theo các lần nhập kho; dịch vụ/sản phẩm số cũng cần nguồn chi phí rõ ràng nếu quản lý. |
| Quy tắc USAGE_PACK và kỳ hạn mức | Chốt hết hạn/chuyển kỳ và tháng lịch/tháng theo ngày kích hoạt trước khi dùng để thu phí hoặc chặn hạn mức. |
| Hạ tầng vận hành thật; xác thực Review; tùy chọn Blockchain | Cần thiết kế và phê duyệt riêng. Blockchain không mặc định là điều kiện cho mọi chức năng website. |

## 7. Hồ sơ bằng chứng để người nhận kiểm tra

- Đợt 1: `docs/implementation-f02-f03-f10-v25.md`, log `docs/evidence/batch1-*-20261118.log`.
- Đợt 2: `docs/implementation-batch2-f12-f05-f11-f13.md`, log hiện hành `logs/batch2-*-20261118.log` (79/79); các log 75/75 trong `docs/evidence` là mốc cũ.
- Đợt 3 Round 2: `docs/specification-batch3-logic-fixes.md`, `docs/implementation-batch3-logic-fixes.md`, log hiện hành `logs/batch3-*-20261118.log` (86/86). Tên log vẫn giữ ngày 18/11, nội dung đã được cập nhật cho Round 2 theo hồ sơ; không suy ra ngày chạy chỉ từ tên file.
- Backup fixture Round 2 được kiểm tra có tồn tại: `data/fixture-backups/server-db-20261119-001216.json`. Bản `server-db-20261118-234947.json` là mốc trước Round 2.
- Hồ sơ tiến độ/handoff hiện có trên Drive: `G:\My Drive\VIDEO-WORKSPACE\05-DU-AN-WEB-VA-CODE\hinex-2026-11-09\02-TRANG-THAI.md` và `03-BAN-GIAO.md`.

Khi lập/cập nhật báo cáo này chỉ sửa tài liệu báo cáo, không thay đổi log, checkpoint nghiệm thu trước hoặc mã ứng dụng. Lịch sử nhận xét ở mục 3 được giữ lại kèm kết quả khép kín. Phạm vi nghiệm thu vẫn là local; các đề xuất mục 6 chưa triển khai, chưa xác minh Production hoặc trình diễn trực tiếp hai bản.
