# PHƯƠNG ÁN CHUYỂN ĐỔI SANG TÀI KHOẢN NGƯỜI MUA BẮT BUỘC KHI ĐẶT HÀNG (HINEX)

- **Ngày cập nhật:** 26/11/2026 (Rà soát 5 — Đổi sang mô hình **Giỏ hàng lưu trên Server theo tài khoản**: bắt buộc đăng nhập khi bấm *"Thêm vào giỏ"* / *"Mua ngay"* / vào Checkout để giỏ hàng đồng bộ xuyên thiết bị; chờ duyệt kế hoạch bổ sung)
- **Trạng thái thực thi:** **ĐÃ CẬP NHẬT PHƯƠNG ÁN GIỎ HÀNG SERVER — CHỜ DUYỆT KẾ HOẠCH BỔ SUNG ĐỂ TRIỂN KHAI.**
- **Phạm vi thay thế:** Khách chưa đăng nhập **chỉ được xem** cửa hàng, sản phẩm/Menu và giá bán công khai. Để **thêm sản phẩm vào giỏ, vào Checkout hoặc đặt hàng**, khách bắt buộc phải **đăng nhập hoặc đăng ký tài khoản**; giỏ hàng được lưu trên Database server theo `user_id` + `store_id` để đăng nhập trên máy khác vẫn còn nguyên sản phẩm đã chọn.

### Quy ước 3 trạng thái sử dụng trong tài liệu
| Trạng thái | Ý nghĩa |
| --- | --- |
| **`Đã chốt`** / **`Đã chốt (thử nghiệm nội bộ)`** | Quyết định đã được chủ dự án chốt chính thức. |
| **`Đề xuất kỹ thuật`** | Thiết kế chi tiết bám sát các quyết định đã chốt; chưa sửa mã. |
| **`Chờ bàn riêng trước khi mở khách thật`** | Mục ngoài phạm vi thử nghiệm nội bộ, chưa chọn nhà cung cấp hay triển khai lúc này. |

---

## 1. BẢNG TỔNG HỢP CÁC QUYẾT ĐỊNH ĐÃ CHỐT

| Mã | Lựa chọn đã chốt | Trạng thái | Điều kiện & Ranh giới bắt buộc |
| --- | --- | --- | --- |
| **`DEC-MUA-01`** | **Cập nhật 26/11 (Giỏ hàng gắn tài khoản):** Khách chưa đăng nhập **chỉ được xem** cửa hàng, sản phẩm/Menu và giá; khi bấm **"Thêm vào giỏ"**, **"Mua ngay"** hoặc mở **Checkout** sẽ yêu cầu đăng nhập/đăng ký ngay. | **`Đã chốt (26/11)`** | Sau khi đăng nhập xong quay lại đúng sản phẩm/cửa hàng đó (và có thể tự thêm món vừa bấm vào giỏ). |
| **`DEC-MUA-02`** | **Cập nhật 26/11 (Lưu giỏ trên Server DB):** Giỏ hàng được lưu trên **Database server** (`buyer_carts` trên PostgreSQL + JSON local) theo `user_id` + `store_id`. | **`Đã chốt (26/11)`** | Đăng nhập cùng tài khoản trên **thiết bị khác** vẫn còn nguyên sản phẩm đã thêm nhưng chưa đặt. |
| **`DEC-MUA-02B`** | **Đơn giản hóa (26/11):** Vì giỏ hàng luôn gắn theo tài khoản trên server, đăng xuất hoặc đổi tài khoản sẽ tự tải đúng giỏ của tài khoản mới, **không còn giỏ tạm ẩn danh bị lẫn giữa 2 người trên cùng máy**. | **`Đã chốt (26/11)`** | Không tự mang tên, SĐT, địa chỉ, ghi chú của tài khoản trước sang tài khoản sau. |
| **`DEC-MUA-02C`** | **3 quy tắc giỏ hàng & xác nhận lại khi đổi giá:** (1) Gộp giỏ cộng dồn số lượng, vượt tồn thì báo rõ để chỉnh; (2) Món hết hàng/ngừng bán giữ trong giỏ kèm cảnh báo + nút chỉnh/xóa, không tự xóa âm thầm; (3) Đổi giá trước khi đặt phải hiện giá/tổng tiền mới để khách đồng ý; đổi giá **sau khi khách bấm xác nhận nhưng trước khi máy chủ tạo đơn** thì server trả `409 PRICE_CHANGED`, không âm thầm tạo đơn theo giá mới. | **`Đã chốt`** | Server luôn tính tiền theo giá DB và đối chiếu với giá khách vừa xác nhận; mất phản hồi sau khi đơn đã tạo thành công vẫn khôi phục đúng đơn cũ qua `idempotency_records`, không tạo trùng và không bắt đặt lại. |
| **`DEC-MUA-03`** | **A:** Tự điền sẵn Tên + SĐT người nhận từ tài khoản nhưng cho phép sửa để đặt hộ. | **`Đã chốt`** | Quyền xem/theo dõi/đánh giá đơn gắn cứng với `buyer_user_id` của người đặt, không tự chuyển theo SĐT người nhận. |
| **`DEC-MUA-04`** | **A:** Giữ nguyên dữ liệu và quyền xem phù hợp qua link có token hợp lệ của đơn ẩn danh cũ (`buyer_user_id IS NULL`); không xóa, không tự gắn đơn cũ vào tài khoản mới theo SĐT. | **`Đã chốt`** | Giữ nguyên quy tắc che PII `QD-09`, `QD-10`, `CD-06A/B` và kiểm tra quyền QR tại server (`QD-08`). |
| **`DEC-MUA-04B`** | **A:** Đơn mới có `buyer_user_id` **chỉ xem qua đăng nhập** tại *"Đơn hàng của tôi"*; không bổ sung link token công khai để chia sẻ đơn mới trong phạm vi này. | **`Đã chốt`** | Đơn ẩn danh cũ vẫn giữ link token hợp lệ theo `DEC-MUA-04A`. |
| **`DEC-MUA-05`** | **A:** Cho chủ shop tự mua hàng tại shop của mình kèm cảnh báo nhẹ. | **`Đã chốt`** | Chặn cứng phía server không cho tài khoản tự đánh giá cửa hàng của chính mình. |
| **`DEC-MUA-06`** | **A:** Đăng nhập từ luồng mua hàng thì quay lại đúng bước; người chỉ mua (chưa có cửa hàng) đăng nhập trực tiếp thì vào **"Đơn hàng của tôi"** (`/my-orders`) kèm lựa chọn mở cửa hàng. | **`Đã chốt`** | 1 tài khoản hợp nhất cho cả mua và bán. |
| **`DEC-MUA-07`** | **A (chỉ thử nghiệm nội bộ):** Tạm dùng Admin hỗ trợ khôi phục mật khẩu (`QD-03`, mã dùng 1 lần hạn 15 phút, có audit log). | **`Đã chốt (thử nghiệm nội bộ)`** | **Giải pháp cho khách hàng thật vẫn `Chờ bàn riêng trước khi mở khách thật`** (chưa chọn nhà cung cấp SMS/Email hay làm OTP). |
| **`DEC-MUA-08`** | **A:** Thống nhất yêu cầu tài khoản người mua cho đơn mới ở **cả môi trường Supabase (`HINEX_LOCAL_MODE=0`) lẫn local cũ (`HINEX_LOCAL_MODE=1`)**. | **`Đã chốt`** | Không tạo ngoại lệ đặt đơn ẩn danh trong luồng sử dụng thông thường (**Mục 4**). |

---

## 2. TÓM TẮT PHƯƠNG ÁN TỔNG THỂ (TRƯỚC ĐÂY VS SAU THAY ĐỔI)

| Bước / Tình huống | Trước đây (Hiện trạng mã nguồn) | Sau thay đổi (Theo phương án đã chốt) |
| --- | --- | --- |
| **Xem cửa hàng / Menu / Checkout** | Công khai qua `/api/storefront/store`, `/api/storefront/offer` (riêng `checkout/page.tsx` đang gọi nhầm `/api/sync/store`). | Khách chưa đăng nhập vẫn xem cửa hàng, sản phẩm, phí ship và tổng tiền ở Checkout bình thường (`DEC-MUA-01 = A`); đổi `checkout/page.tsx` sang `/api/storefront/store`. |
| **Chọn hàng / Giỏ hàng** | 1 khóa `localStorage` chung `commerce_guest_cart` ([cart-drawer.tsx#L31](file:///E:/Ai/code/hinex-local/components/storefront/cart-drawer.tsx#L31)); modal đặt nhanh ở [offer-page-client.tsx](file:///E:/Ai/code/hinex-local/components/storefront/offer-page-client.tsx#L601-L672) giữ số lượng trong state tạm. | Tách giỏ theo `store_slug` + `user_id`; lưu nháp cả 2 luồng (Giỏ hàng & Modal Offer) để không mất món khi sang `/login`. |
| **Bấm đặt hàng** | Gửi thẳng `POST /api/orders/create` (server cho fallback `guest: "public"`). | Bắt buộc đăng nhập hoặc đăng ký tài khoản ở **cả Supabase và local cũ** (`DEC-MUA-08A`); server chặn `401` nếu chưa có phiên thật. |
| **Gắn đơn & "Đơn hàng của tôi"** | `orders.buyer_user_id` đã có cột ở SQL ([20261120_001_dot1_core_schema.sql#L427](file:///E:/Ai/code/hinex-local/supabase/migrations/20261120_001_dot1_core_schema.sql#L427)) nhưng `pg-db-adapter.ts` chưa đọc/ghi; chưa có trang "Đơn hàng của tôi". | Server gắn `buyer_user_id = user.id`; bổ sung API & trang **"Đơn hàng của tôi"** (`/my-orders`) lọc `buyer_user_id === user.id`, loại sạch `cost_price` và trường nội bộ shop. |
| **1 tài khoản vừa mua vừa bán** | Data model hỗ trợ 1 `users` + `actor_id`, nhưng `createOfferOrder` chặn non-guest và dashboard mặc định hiện giao diện Seller. | 1 tài khoản hợp nhất: mua được ngay, vào `/my-orders` khi chưa mở shop (`DEC-MUA-06 = A`), mở cửa hàng bán bất cứ lúc nào. |

### Phần tận dụng lại & phần cần sửa/dọn khi triển khai (`Đề xuất kỹ thuật`)
- **Tận dụng lại:** Hệ thống Auth server (`users`, `auth_sessions`, `scrypt`, cookie `HttpOnly`, `requireAuthUser`, `assertActorAccess`, rate-limit), `?next=` chống open-redirect tại `/login`, cột `orders.buyer_user_id`, `idempotency_records` + khóa tồn kho `SELECT ... FOR UPDATE` (`3A`), `lib/client/draft-namespace.ts`, serializer lọc PII/giá vốn.
- **Cần sửa / bổ sung:**
  1. Đổi nguồn tải cấu hình shop trên [checkout/page.tsx#L43](file:///E:/Ai/code/hinex-local/app/(storefront)/[store_slug]/checkout/page.tsx#L43) từ `/api/sync/store` sang `/api/storefront/store`.
  2. Cập nhật `/login` (hỗ trợ `?mode=register&next=...`, câu chữ trung lập cho cả mua & bán) và `/register` (giữ nguyên `?next=` khi chuyển hướng).
  3. Cập nhật `types/index.ts`, `order-commands.ts` (bỏ chặn `GUEST_ROLE_REQUIRED`, gán `buyer_user_id`, `buyer_participant_type: "REGISTERED"`), `pg-db-adapter.ts` (đọc/ghi `buyer_user_id`), và `app/api/orders/create/route.ts` (bắt buộc `requireAuthUser`).
  4. Bổ sung `GET /api/buyer/orders`, `GET /api/buyer/orders/[orderNumber]` (dùng `serializeBuyerOrder` loại `cost_price`, `cost_price_declared`, `internal_notes`), và trang `/my-orders`.
  5. Bổ sung quyền đọc cho `order.buyer_user_id === user.id` tại `GET /api/orders/[orderId]/payment-qr` và `POST/PUT /api/reviews` (kèm chặn chủ shop tự đánh giá shop mình theo `DEC-MUA-05 = A`).
  6. Gỡ/vô hiệu hóa modal OTP giả `686868` trên [order/[order_number]/page.tsx](file:///E:/Ai/code/hinex-local/app/(storefront)/[store_slug]/order/[order_number]/page.tsx#L788-L1089) và đóng/khóa lỗ hổng không xác thực tại [api/guest/claim/route.ts](file:///E:/Ai/code/hinex-local/app/api/guest/claim/route.ts).

---

## 3. CHI TIẾT KỸ THUẬT & ĐIỀU KIỆN AN TOÀN CHO 4 ĐIỂM TRỌNG TÂM

### 3.1. Giỏ hàng và thông tin người nhận khi đổi tài khoản (`DEC-MUA-02A` & `DEC-MUA-02B-C`)

1. **Tách giỏ theo cửa hàng & tài khoản (`Đề xuất kỹ thuật`):**
   - Chưa đăng nhập: `hinex_cart:guest:<store_slug>` (và nháp modal Offer: `hinex_offer_draft:guest:<store_slug>:<offer_slug>`).
   - Đã đăng nhập: `hinex_cart:user:<user_id>:<store_slug>`.
   - Hàng của cửa hàng này tuyệt đối không hiển thị hoặc gửi nhầm sang cửa hàng khác.
2. **Phân biệt "Đăng xuất thông thường" vs "Chủ động Đổi tài khoản tại Checkout":**
   - **Đăng xuất thông thường** *(từ Header/Menu tài khoản)*: Thu hồi phiên server (`POST /api/auth/logout`), xóa cache dùng chung (`clearSharedAuthState()`), **không** mang giỏ hay nháp của tài khoản A sang tài khoản sau.
   - **Chủ động bấm *"Đổi tài khoản"* trên đầu trang Checkout:**
     - Hỏi khách: *"Bạn muốn đổi sang tài khoản khác để đặt đơn tại [Tên cửa hàng]. Có giữ lại danh sách món và số lượng đang chọn không?"* (**"Giữ danh sách món & Đổi tài khoản"** / **"Xóa giỏ & Đổi tài khoản"**).
     - Nếu chọn giữ: chỉ chuyển **duy nhất `{ offer_id, offer_item_id, variant_id, quantity }` của đúng `store_slug` hiện tại** vào khóa tạm chuyển tiếp dùng 1 lần.
     - **Tuyệt đối không mang** tên, SĐT, email, địa chỉ, tọa độ GPS, ghi chú đơn hàng hay `pending_operation` của tài khoản trước sang tài khoản sau.
3. **Xử lý khi tài khoản mới (B) quay lại Checkout (`DEC-MUA-02B-C`):**
   - Nếu tài khoản B **chưa có giỏ** tại cửa hàng đó: áp dụng ngay danh sách vừa chọn, **không hỏi thêm**.
   - Nếu tài khoản B **đã có giỏ** tại cùng cửa hàng: hiển thị hộp thoại cho khách chọn **"Gộp giỏ"** hoặc **"Chỉ dùng các món vừa chọn"**.
4. **Xử lý món trùng, đổi giá và hết hàng (`DEC-MUA-02C` — `Đã chốt`):**
   - **Món bị trùng khi chọn *"Gộp giỏ"*:** Cộng dồn số lượng (`qty_mới = qty_cũ + qty_vừa_chọn`) cho cùng `offer_id + offer_item_id + variant_id`. Nếu tổng số lượng vượt tồn kho khả dụng hiện tại, hiển thị cảnh báo rõ *"Vượt số lượng có thể bán (còn X)"* và khóa nút đặt hàng cho tới khi khách chỉnh về mức hợp lệ.
   - **Món hết hàng / ngừng kinh doanh:** **Không tự xóa âm thầm** khỏi giỏ; giữ hiển thị dòng sản phẩm kèm thông báo rõ *"Tạm hết hàng / Ngừng bán"*, cho phép khách chỉnh hoặc bấm **"Xóa"**, và khóa nút đặt hàng cho tới khi giỏ hợp lệ.
   - **Món thay đổi giá trước khi đặt:** Khi tải lại Checkout/giỏ hàng, client đồng bộ giá hiện hành từ server (`/api/storefront/store` & `/api/storefront/offer`). Nếu giá thay đổi, hiển thị rõ đơn giá mới và tổng tiền mới để khách xem và đồng ý trước khi bấm đặt hàng.
   - **Món thay đổi giá SAU khi khách xác nhận nhưng TRƯỚC khi máy chủ tạo đơn:** Trình duyệt gửi kèm giá/tổng tiền mà khách vừa thấy (`expected_unit_prices` / `expected_subtotal`); máy chủ **luôn đọc giá chuẩn từ DB** (tuyệt đối không tin giá trình duyệt để tính tiền) và **đối chiếu giá DB hiện tại với giá khách vừa xác nhận**. Nếu lệch giá: máy chủ **không âm thầm tạo đơn theo giá mới**, trả về lỗi `409 PRICE_CHANGED` kèm bảng giá mới nhất để client giữ nguyên giỏ, cập nhật giao diện và yêu cầu khách xác nhận lại (tạo `client_operation_id` mới khi khách đồng ý đặt theo giá mới).
   - **Giữ giỏ & mất phản hồi sau khi khách đã xác nhận:** Nếu máy chủ **đã tạo đơn thành công** theo đúng giá tại thời điểm xác nhận nhưng trình duyệt mất phản hồi, khi mạng hồi phục hoặc đăng nhập lại đúng tài khoản, client kiểm tra/khôi phục `pending_operation` bằng `client_operation_id` cũ -> máy chủ đối chiếu `idempotency_records` và trả lại đúng đơn đã tạo (**không tạo trùng đơn và không yêu cầu khách đặt lại một đơn đã tạo thành công**, kể cả khi shop đổi giá sau thời điểm đơn đó đã commit).

### 3.2. Đơn ẩn danh cũ vs Đơn mới có tài khoản (`DEC-MUA-04A` & `DEC-MUA-04B-A`)

| Tiêu chí | Đơn ẩn danh cũ (`buyer_user_id IS NULL`) | Đơn mới có tài khoản (`buyer_user_id IS NOT NULL`) |
| --- | --- | --- |
| **Dữ liệu hiện có** | Giữ nguyên 100%, **không xóa, không tự gán hàng loạt** sang tài khoản mới theo SĐT. | Gắn cứng `buyer_user_id = user.id` lúc tạo đơn ở server. |
| **Cách người mua xem đơn** | Qua link có `?token=` hợp lệ (`GET /api/orders/[id]/public`) hoặc tra cứu rút gọn `Mã đơn + SĐT` (`POST /api/orders/lookup`) nếu còn mở. | Đăng nhập vào **"Đơn hàng của tôi"** (`/my-orders` -> `GET /api/buyer/orders/[orderNumber]`) trên mọi thiết bị. **Không cấp link token công khai chia sẻ đơn mới (`DEC-MUA-04B-A`).** |
| **Mức hiển thị & Che PII** | **Giữ nguyên đúng `QD-09`, `QD-10`, `CD-06A/B`:** Có token (Mức 2) giữ tên khách, che SĐT (`090***4567`), che địa chỉ còn Quận/Tỉnh, loại ghi chú tự do/nội bộ, tệp riêng, ID nội bộ và `cost_price`. Không token (`lookup`) che thêm tên, không trả `items`/QR. | Chính chủ (`buyer_user_id === user.id`) xem đầy đủ chi tiết đơn của mình; **vẫn loại bỏ tuyệt đối `cost_price`, `cost_price_declared`, `internal_notes`** của shop. |
| **Thu hồi / Cấp lại link (`QD-10`)** | Chủ shop xoay token mới (`POST /api/orders/[id]/public`) -> vô hiệu ngay link cũ và ghi `audit_logs`. | Không áp dụng link token công khai cho đơn mới. |
| **Quyền xem QR (`GET /api/orders/[id]/payment-qr`)** | Máy chủ kiểm tra mỗi lượt tải (`Cache-Control: private, no-store`): chỉ cho phép **chủ shop** hoặc **token hợp lệ chưa bị thu hồi**, kèm kiểm tra trạng thái TK thanh toán `active` (`QD-08`). Không token bị chặn `401/403`. | Máy chủ kiểm tra mỗi lượt tải (`Cache-Control: private, no-store`): chỉ cho phép **chủ shop** hoặc **chính tài khoản `buyer_user_id === user.id`**, kèm kiểm tra trạng thái TK thanh toán `active` (`QD-08`). Người khác bị chặn `403`. |

### 3.3. Hết phiên hoặc mất phản hồi khi đặt hàng (`Đề xuất kỹ thuật`)

Mọi `pending_operation` lưu tại `localStorage` gắn namespace theo `user_id + store_slug` (`hinex_pending_op:<user_id>:order-create:<store_slug>`), còn trên server `idempotency_records` khóa theo `actor_scope = user:<user_id>:order` + `client_operation_id`.

1. **Phiên hết hạn TRƯỚC khi máy chủ tạo đơn:** Server trả `401` (0 đơn tạo mới, tồn kho không đổi). Client giữ nguyên giỏ & nháp biểu mẫu, thông báo hết phiên và chuyển `/login?next=/[store_slug]/checkout`.
2. **Máy chủ ĐÃ tạo đơn nhưng trình duyệt mất phản hồi:** Client giữ `pending_operation` gắn `user_id`; khi thử lại gửi đúng `client_operation_id` cũ -> server đối chiếu `idempotency_records` và trả đúng đơn đã tạo, không tạo trùng, không trừ tồn lần 2.
3. **Khách đăng nhập lại ĐÚNG tài khoản A rồi tiếp tục:** Khi quay lại Checkout, hệ thống kiểm tra/khôi phục `pending_operation` của chính `user_id = A` trước; nếu đơn cũ đã commit -> mở thẳng đơn đó, tránh gửi trùng.
4. **Khách đăng nhập bằng TÀI KHOẢN KHÁC (B) sau khi thao tác của A đang dở:** Do tách namespace theo `user_id` ở cả client lẫn server, tài khoản B **tuyệt đối không** đọc, không khôi phục và không tiếp tục được thao tác/đơn dở của tài khoản A.

### 3.4. Khôi phục tài khoản (`DEC-MUA-07 = A` cho thử nghiệm nội bộ)
- **Giai đoạn thử nghiệm nội bộ (`Đã chốt`):** Giữ quy trình `QD-03` — Admin xác minh ngoài hệ thống (đối chiếu SĐT + tên hiển thị + ngữ cảnh phụ như mã đơn/tên cửa hàng gần nhất), cấp mã đặt lại MK dùng 1 lần hạn 15 phút (`password_reset_tokens`, có `audit_logs`, Admin không xem mật khẩu); đặt lại MK xong thu hồi toàn bộ phiên cũ. Nếu không đủ căn cứ xác minh (do SĐT chưa xác minh OTP), Admin từ chối cấp mã.
- **Giai đoạn mở cho khách hàng thật (`Chờ bàn riêng trước khi mở khách thật`):** Chưa chọn nhà cung cấp SMS/Email hay triển khai OTP trong phạm vi này.

---

## 4. KHẢO SÁT CHẾ ĐỘ LOCAL CŨ & CÁCH THỰC HIỆN `DEC-MUA-08A`

### 4.1. Kết quả kiểm tra mã nguồn chế độ local cũ (`HINEX_LOCAL_MODE=1` / `json`)
- Qua kiểm tra trực tiếp [lib/server/auth-store.ts#L499-L514](file:///E:/Ai/code/hinex-local/lib/server/auth-store.ts#L499-L514):
  - **Chế độ local cũ ĐÃ HỖ TRỢ SẴN đăng ký, đăng nhập, đăng xuất và phiên cookie `hinex_auth_session` thật** thông qua `MemoryAuthStore` lưu bền vững vào tệp `data/auth-local-store.json` (có thể cô lập qua biến môi trường `HINEX_AUTH_LOCAL_FILE`, và chạy trong bộ nhớ khi `NODE_ENV=test`).
  - Các API `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/reset-password`, `requireAuthUser`, `assertActorAccess` và `middleware.ts` đều đã chạy được trên chế độ local cũ.
- **Phần cần bổ sung & giới hạn cần lưu ý để đạt `DEC-MUA-08A`:**
  1. **Sửa đường tạo đơn (`app/api/orders/create/route.ts` & `lib/server/order-commands.ts`):** Bỏ nhánh `local_guest` và fallback `guest: "public"`, bắt buộc `requireAuthUser` và gán `buyer_user_id = user.id` cho cả `postgres` lẫn `json`.
  2. **Lưu `buyer_user_id` trên JSON store:** Bảo đảm `ServerDbManager` (tệp `data/server-db.json` / `HINEX_LOCAL_DATA_FILE`) lưu và đọc nhất quán `order.buyer_user_id` giống `pg-db-adapter.ts`.
  3. **Giới hạn cần biết khi chạy local:** Dữ liệu tài khoản lưu ở `data/auth-local-store.json` tách khỏi `data/server-db.json` (không có foreign key SQL giữa 2 file như PostgreSQL). Khi chạy kiểm thử tự động trên local cần cô lập đồng thời cả `HINEX_LOCAL_DATA_FILE` và `HINEX_AUTH_LOCAL_FILE`.
- **Đường phục vụ kiểm thử kỹ thuật (tách biệt hoàn toàn khỏi luồng sử dụng thông thường):**
  - Các bài unit test hàm lõi (trong `NODE_ENV=test`) gọi trực tiếp hàm nghiệp vụ với `MemoryAuthStore` in-memory và user test tạo trong test — **tuyệt đối không** mở ngoại lệ đặt đơn ẩn danh qua HTTP `POST /api/orders/create` trong luồng sử dụng thông thường.

---

## 5. TIÊU CHÍ NGHIỆM THU & KỊCH BẢN KIỂM THỬ SAU NÀY *(Chưa triển khai)*

1. **Xem cửa hàng & Checkout trước đăng nhập (`DEC-MUA-01A`):** Khách chưa đăng nhập xem shop, thêm giỏ, mở Checkout xem phí ship/tổng tiền bình thường; API công khai không lộ `cost_price`, tồn kho nội bộ hay PII.
2. **Bắt buộc đăng nhập ở cả Supabase và local cũ (`DEC-MUA-08A`):**
   - Bấm đặt hàng từ Checkout hoặc Modal Offer khi chưa đăng nhập -> chuyển `/login?next=...` -> đăng nhập/đăng ký xong quay về đúng trang, giữ nguyên món/biến thể/số lượng; hàng Shop A không lẫn sang Shop B.
   - Gọi trực tiếp `POST /api/orders/create` không có `hinex_auth_session` bị từ chối **`401 UNAUTHORIZED`** ở **cả Supabase lẫn local cũ**.
3. **Đổi tài khoản, trùng giỏ, đổi giá & hết hàng (`DEC-MUA-02A`, `DEC-MUA-02B-C`):**
   - Đăng xuất thông thường: tài khoản sau không thấy giỏ/nháp của tài khoản trước.
   - Chủ động *"Đổi tài khoản"* tại Checkout + chọn giữ món: nếu tài khoản mới chưa có giỏ tại shop đó thì tiếp tục luôn; nếu đã có giỏ thì hỏi *"Gộp giỏ"* vs *"Chỉ dùng các món vừa chọn"*; kiểm chứng cộng dồn món trùng, cảnh báo đổi giá/hết hàng, và **không** mang tên/SĐT/địa chỉ/ghi chú của tài khoản trước.
4. **Đặt hộ & "Đơn hàng của tôi" xuyên thiết bị (`DEC-MUA-03A`, `DEC-MUA-06A`, `DEC-MUA-04B-A`):**
   - Đặt hộ SĐT người nhận khác SĐT tài khoản -> đơn vẫn gắn `buyer_user_id` người đặt.
   - Đăng nhập thiết bị thứ 2 vào `/my-orders` thấy đủ đơn, trạng thái cập nhật, tải được QR của chính đơn đó, phản hồi API không chứa `cost_price`, và không phát sinh link token công khai cho đơn mới.
   - Người chỉ mua đăng nhập trực tiếp không có `?next=` vào `/my-orders` kèm nút mở cửa hàng.
5. **Cách ly quyền riêng tư & Tự mua tại shop mình (`DEC-MUA-05A`):**
   - Khách A không đọc được đơn, QR hoặc đánh giá đơn của Khách B (`403`/`404`).
   - Chủ shop mua tại shop mình có cảnh báo nhẹ, tạo được đơn nhưng bị server chặn **`403`** nếu cố tự đánh giá cửa hàng của chính mình.
   - Người bán Shop 1 không xem/xử lý được đơn của Shop 2 (`403`).
6. **Hết phiên & mất phản hồi (Mục 3.3):** Đủ 4 kịch bản (hết phiên trước tạo đơn `401`; server commit nhưng mất phản hồi -> retry không trùng; đăng nhập lại đúng tài khoản A -> khôi phục đúng đơn cũ; đăng nhập tài khoản khác B -> B không đọc/tiếp tục được thao tác của A).
7. **Đơn ẩn danh cũ & Khôi phục mật khẩu (`DEC-MUA-04A`, `DEC-MUA-07A`):**
   - Đơn cũ `buyer_user_id IS NULL` không bị xóa hay tự gán theo SĐT; link token hợp lệ xem đúng mức che PII `QD-09`; xoay token vô hiệu link cũ; QR kiểm tra quyền và trạng thái TK thanh toán `QD-08`.
   - Admin cấp mã đặt lại MK 1 lần (hạn 15 phút, có audit log), đặt lại MK xong thu hồi toàn bộ phiên cũ.

---

## 6. CÁC ĐIỂM CÒN CẦN CHỦ DỰ ÁN QUYẾT ĐỊNH TRƯỚC KHI TRIỂN KHAI

- **Toàn bộ quyết định cho giai đoạn thử nghiệm nội bộ (`DEC-MUA-01` .. `DEC-MUA-08`, `DEC-MUA-02B-C`, `DEC-MUA-02C`, `DEC-MUA-04B-A`) ĐÃ ĐƯỢC CHỐT ĐẦY ĐỦ.**
- **Hai việc cần chủ dự án chốt/duyệt:**
  1. **Duyệt kế hoạch triển khai 6 phần** tại [KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md](file:///E:/Ai/code/hinex-local/docs/KE-HOACH-TRIEN-KHAI-TAI-KHOAN-NGUOI-MUA.md) và ra lệnh triển khai riêng.
  2. **`DEC-MUA-07` (Giai đoạn mở cho khách hàng thật — chưa làm ngay):** Chốt riêng phương án tự khôi phục mật khẩu (SMS/ZNS/Email OTP), nhà cung cấp và chi phí trước khi mở rộng cho người dùng thật.
