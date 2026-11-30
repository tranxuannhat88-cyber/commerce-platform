# Implementation plan — F02/F03/F10 theo V2.5

**Ngày:** 2026-11-17. **Trạng thái:** đang triển khai local theo ủy quyền hiện hành; không push/deploy.

## Baseline và cô lập

- Source snapshot: `G:\My Drive\VIDEO-WORKSPACE\05-DU-AN-WEB-VA-CODE\hinex-2026-11-09\ma-nguon`; không có `.git`. Copy local: `E:\Ai\code\hinex-local`.
- Copy có 244 file; hash so nguồn/copy: 0 mismatch. Bỏ `.env*`, `data/server-db*.json*`, `uploads`, `.git` (không có), dependencies và cache. Giữ ảnh/source assets. Baseline manifest: `BASELINE-SHA256.txt`. Không đọc/chép secrets hay legacy DB.
- `npm ci` hoàn tất. Node v24.21.0/npm 11.19.0; audit báo 12 vulnerabilities (7 moderate, 4 high, 1 critical); chưa chạy `npm audit fix`.
- DB fixture mới chỉ chứa IDs/products synthetic `local-test`; test/app chỉ bind loopback. Không migrate/merge dữ liệu cũ.

## Thứ tự thực hiện

1. RED tests cho resolver/reservation đa dòng, canonical product variant, shortage all-or-nothing và service/untracked; sau đó viết pure engine nhỏ.
2. Transaction/persistence local: clone/stage trước write, one-process serialization cho toàn bộ JSON writers, atomic replace, rollback khi lỗi; idempotency tuple scoped + business event dedupe.
3. Thêm local-only server auth/CSRF boundary; server routes cho create/RFQ accept, seller transition, restock và payment. Buyer/guest chỉ tạo đơn; seller role riêng.
4. Migrate checkout/RFQ/orders/restock/Test Pay clients sang routes; chặn POST sync order/status/stock và bảo vệ offer/full-state allowlist; giữ GET polling đọc.
5. Integration tests cho routes + concurrency, timeout/replay, stale sync, cancel/pickup/delivery, payment late/cancel/Test Pay, disk failure; typecheck/build/lint phù hợp.

## Quy tắc release/test

Fixture cô lập; ghi pre/post IDs và kết quả thật. Không đưa ID/DB production hoặc QA vào test. Production không nằm trong phạm vi, không deploy.