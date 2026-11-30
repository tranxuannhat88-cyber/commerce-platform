# Hinex F02/F03/F10 — local V2.5 workspace

Workspace triển khai local: `E:\Ai\code\hinex-local`. Source snapshot tham chiếu trên Drive nằm tại `G:\My Drive\VIDEO-WORKSPACE\05-DU-AN-WEB-VA-CODE\hinex-2026-11-09\ma-nguon`; snapshot này được giữ nguyên.

## Chạy với fixture local

PowerShell từ thư mục workspace:

```powershell
npm ci
if (-not (Test-Path -LiteralPath 'data/api-test/server-db.json')) {
  New-Item -ItemType Directory -Path 'data/api-test' -Force | Out-Null
  Copy-Item -LiteralPath 'data/server-db.json' -Destination 'data/api-test/server-db.json'
}
$env:HINEX_LOCAL_DATA_FILE = (Join-Path $PWD 'data/api-test/server-db.json')
npm run dev
```

App dev bind loopback `127.0.0.1:3000`. Seller QA cần local bootstrap secret được đặt trong `.env.local`; không đưa secret vào source, log, screenshot hay tài liệu. Mở `/local-qa` và dùng secret chỉ trong phiên local này. Guest checkout không cần seller identity.

`data/server-db.json` là fixture tổng hợp ban đầu; khi file làm việc `data/api-test/server-db.json` đã tồn tại, lệnh chạy bình thường giữ nguyên dữ liệu hiện có. Không trỏ `HINEX_LOCAL_DATA_FILE` vào QA, production, Drive source hoặc dữ liệu legacy. Không dùng production host từ local browser.

### Reset fixture có chủ đích

Chỉ reset khi cần một lượt test sạch. Dừng server Hinex từ terminal khởi chạy bằng `Ctrl+C`; xác minh listener `127.0.0.1:3000` thuộc command line trong workspace này. Không dừng process khác đang nghe `::`:3000. Sau đó backup file fixture hiện tại bằng tên có timestamp rồi mới chép seed:

```powershell
$fixture = Join-Path $PWD 'data/api-test/server-db.json'
$backupDir = Join-Path $PWD 'data/fixture-backups'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (Test-Path -LiteralPath $fixture) {
  Copy-Item -LiteralPath $fixture -Destination (Join-Path $backupDir "server-db-$stamp.json")
}
Copy-Item -LiteralPath 'data/server-db.json' -Destination $fixture -Force
```

Đây là bước riêng, không chạy tự động khi khởi động app. Khởi động lại với `$env:HINEX_LOCAL_DATA_FILE` như phía trên sau khi fixture đã được reset.

## Kiểm tra local

```powershell
npm run test:local
npx tsc --noEmit --pretty false
npm run build
node tests/integration/local-api-smoke.mjs
python tests/browser/physical-order-flow.py
python tests/browser/rfq-physical-ui-flow.py
python tests/browser/operation-recovery-flow.py
```

Các browser scripts dùng Python Playwright và Chrome cài sẵn trên máy. Chúng ghi evidence vào `docs/evidence/`. Lưu ý `local-api-smoke.mjs` cần app local chạy và cookie/DB fixture riêng; reset fixture trước các lượt test có ghi.

## Trạng thái và giới hạn

Checkpoint mới nhất, kết quả và file thay đổi nằm ở [implementation plan](docs/implementation-f02-f03-f10-v25.md) và [source verification](docs/evidence/source-verification-20261117.md). Local unit, typecheck, build, API smoke, browser physical/RFQ flow và timeout/reload recovery cho transition/restock/RFQ acceptance đã được chạy; chưa kiểm chứng production/runtime hay migration với JSON cũ. Người dùng đã cho phép sửa và test local theo V2.5, nhưng phạm vi không bao gồm ghi dữ liệu QA/production, migration/merge dữ liệu cũ, push, merge hay deploy.
