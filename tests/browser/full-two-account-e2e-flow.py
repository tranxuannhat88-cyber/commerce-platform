import pathlib
import re
import sys
from playwright.sync_api import sync_playwright, expect

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = pathlib.Path(__file__).resolve().parents[2]
env = {}
for line in (ROOT / ".env.local").read_text(encoding="utf-8").splitlines():
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        env[key] = value.strip()

secret = env["HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET"]
base = "http://127.0.0.1:3000"
evidence = ROOT / "docs" / "evidence"
evidence.mkdir(parents=True, exist_ok=True)

page_errors: list[str] = []
unexpected_dialogs: list[str] = []
server_500s: list[str] = []

STORE_NAME = "Hinex QA Store Clean"
STORE_SLUG = "hinex-qa-store-clean"


def attach_listeners(page, label: str, allow_dialogs: bool = False):
    page.on("pageerror", lambda err: page_errors.append(f"{label} pageerror: {err}"))
    if allow_dialogs:
        page.on("dialog", lambda d: d.accept())
    else:
        page.on("dialog", lambda d: (unexpected_dialogs.append(f"{label} dialog: {d.message}"), d.dismiss()))
    page.on(
        "response",
        lambda r: server_500s.append(f"{label} HTTP {r.status} {r.url}") if r.status >= 500 else None,
    )


def vnd_regex(amount: int) -> re.Pattern[str]:
    formatted = f"{amount:,}".replace(",", ".")
    return re.compile(rf"(?:^|\D){re.escape(formatted)}[\s\xa0]*₫")


def get_full_state(page) -> dict:
    return page.evaluate("async () => { const r = await fetch('/api/sync/full-state', { cache: 'no-store' }); return { status: r.status, body: await r.json() }; }")


def stock_for(page, product_id: str) -> list[int]:
    state = get_full_state(page)["body"]
    row = next(item for item in state["inventory"] if item["offer_id"] == product_id)
    return [row["on_hand"], row["reserved"], row["available"]]


def assert_milestone(
    seller,
    label: str,
    exp_sales: int,
    exp_cash: int,
    exp_recv: int,
    exp_recon: int,
    exp_ledger_cnt: int,
    prod_a_id: str | None = None,
    exp_a: list[int] | None = None,
    prod_b_id: str | None = None,
    exp_b: list[int] | None = None,
):
    # 1. Verify Dashboard (/) UI KPI cards & undeclared cost warning
    seller.goto(base + "/", wait_until="domcontentloaded")
    sales_card = seller.locator("div.rounded-2xl").filter(has_text="Tổng Doanh Số").first
    cash_card = seller.locator("div.rounded-2xl").filter(has_text="Tiền Đã Thu (Cash)").first
    gross_card = seller.locator("div.rounded-2xl").filter(has_text="Lãi Gộp").first
    net_card = seller.locator("div.rounded-2xl").filter(has_text="Lợi Nhuận Ước Tính").first

    expect(sales_card.get_by_text(vnd_regex(exp_sales)).first).to_be_visible(timeout=15000)
    expect(cash_card.get_by_text(vnd_regex(exp_cash)).first).to_be_visible(timeout=15000)
    expect(cash_card.get_by_text(vnd_regex(exp_recv)).first).to_be_visible(timeout=15000)
    if exp_recon > 0:
        expect(cash_card.get_by_text(re.compile(r"Đơn hủy chờ đối soát"))).to_be_visible(timeout=10000)
        expect(cash_card.get_by_text(vnd_regex(exp_recon)).first).to_be_visible(timeout=10000)
    if exp_sales > 0:
        expect(gross_card.get_by_text(re.compile(r"Chưa đủ dữ liệu giá vốn"))).to_be_visible(timeout=10000)
        expect(net_card.get_by_text(re.compile(r"Chưa đủ dữ liệu giá vốn"))).to_be_visible(timeout=10000)

    # 2. Verify /finance UI KPI cards & Ledger entry count
    seller.goto(base + "/finance", wait_until="domcontentloaded")
    f_sales = seller.locator("div.rounded-2xl").filter(has_text="Doanh Số (Sales)").first
    f_cash = seller.locator("div.rounded-2xl").filter(has_text="Tiền Đã Thu (Cash)").first
    f_recv = seller.locator("div.rounded-2xl").filter(has_text="Còn Phải Thu").first
    f_recon = seller.locator("div.rounded-2xl").filter(has_text="Đơn Hủy Chờ Đối Soát").first

    expect(f_sales.get_by_text(vnd_regex(exp_sales)).first).to_be_visible(timeout=15000)
    expect(f_cash.get_by_text(vnd_regex(exp_cash)).first).to_be_visible(timeout=15000)
    expect(f_recv.get_by_text(vnd_regex(exp_recv)).first).to_be_visible(timeout=15000)
    expect(f_recon.get_by_text(vnd_regex(exp_recon)).first).to_be_visible(timeout=15000)
    if exp_sales > 0:
        expect(seller.get_by_text(re.compile(r"Chưa đủ dữ liệu giá vốn")).first).to_be_visible(timeout=10000)

    payment_rows = seller.locator("tbody tr").filter(has_text="PAYMENT_RECEIVED")
    assert payment_rows.count() == exp_ledger_cnt, (
        f"[{label}] Expected {exp_ledger_cnt} PAYMENT_RECEIVED rows, got {payment_rows.count()}"
    )

    # 3. Verify Stock counters via authoritative full-state
    if prod_a_id and exp_a is not None:
        got_a = stock_for(seller, prod_a_id)
        assert got_a == exp_a, f"[{label}] Product A stock mismatch: expected {exp_a}, got {got_a}"
    if prod_b_id and exp_b is not None:
        got_b = stock_for(seller, prod_b_id)
        assert got_b == exp_b, f"[{label}] Product B stock mismatch: expected {exp_b}, got {got_b}"


with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        args=["--no-sandbox"],
    )

    seller_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    seller = seller_ctx.new_page()
    attach_listeners(seller, "seller", allow_dialogs=True)

    buyer_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    buyer = buyer_ctx.new_page()
    attach_listeners(buyer, "buyer", allow_dialogs=False)

    # ------------------------------------------------------------------
    # Isolation Proof + Empty-Store Precondition Verification
    # ------------------------------------------------------------------
    buyer.goto(base + "/local-qa", wait_until="networkidle")
    buyer.get_by_role("button", name="Mở phiên guest").click()
    buyer.get_by_role("status").wait_for(timeout=15000)
    probe = buyer.evaluate(
        """async () => {
          const o = await fetch('/api/sync/orders', { cache: 'no-store' });
          const f = await fetch('/api/sync/full-state', { cache: 'no-store' });
          return { ordersStatus: o.status, fullStateStatus: f.status };
        }"""
    )
    assert probe["ordersStatus"] in (401, 403)
    assert probe["fullStateStatus"] in (401, 403)

    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for(timeout=15000)

    initial_state = get_full_state(seller)
    assert initial_state["status"] == 200 and initial_state["body"]["store"] is None, (
        f"Expected empty-store precondition (store=null), got {initial_state}"
    )

    # ------------------------------------------------------------------
    # NT01–NT02: Create Store from Empty Subject -> Validate -> Reload -> Buyer Storefront
    # ------------------------------------------------------------------
    with seller.expect_response(lambda r: "/api/sync/full-state" in r.url and r.status == 200):
        seller.goto(base + "/", wait_until="domcontentloaded")
    create_store_cta = seller.get_by_role("link", name=re.compile("Tạo Cửa Hàng Đầu Tiên"))
    expect(create_store_cta).to_be_visible(timeout=15000)
    create_store_cta.click()
    seller.wait_for_url("**/store", timeout=10000)

    store_name_input = seller.locator("label:has-text('Tên cửa hàng / thương hiệu *') ~ input").first
    store_slug_input = seller.locator("label:has-text('Đường dẫn trang cửa hàng *') ~ div input").first
    store_name_input.wait_for(timeout=10000)
    expect(store_name_input).to_have_value("")
    expect(store_slug_input).to_have_value("")

    # TD06: invalid slug must fail validation and NOT create a store
    store_name_input.fill("Invalid Test")
    store_slug_input.fill("!!!")
    seller.get_by_role("button", name=re.compile("LƯU CẤU HÌNH CỬA HÀNG")).click()
    expect(seller.get_by_role("alert").filter(has_text=re.compile("Vui lòng nhập đầy đủ Tên cửa hàng")).first).to_be_visible(timeout=5000)
    assert get_full_state(seller)["body"]["store"] is None, "Invalid store validation must not persist store"

    # Valid store creation with fixed 30.000đ shipping and freeship disabled (0)
    store_name_input.fill(STORE_NAME)
    store_slug_input.fill(STORE_SLUG)

    seller.get_by_role("button", name=re.compile("2\\. Phương Thức Thanh Toán")).click()
    for method_title in (
        "Chuyển Khoản Ngân Hàng / VietQR Tự Động",
        "Thanh Toán Khi Nhận Hàng (COD)",
        "Thanh Toán Tại Cửa Hàng / Showroom",
    ):
        row = seller.locator("div.p-4").filter(has_text=method_title).first
        cb = row.locator("input[type='checkbox']")
        if not cb.is_checked():
            cb.check()

    seller.get_by_role("button", name=re.compile("4\\. Vận Chuyển & Giao Hàng")).click()
    seller.locator("label:has-text('Phí giao hàng (VND)') ~ input").fill("30000")
    seller.locator("label:has-text('Miễn phí giao hàng từ (VND)') ~ input").fill("0")
    ql_cb = seller.locator("label:has-text('Báo Phí Giao Hàng Sau (Quote Later)') input[type='checkbox']")
    if ql_cb.is_checked():
        ql_cb.uncheck()

    with seller.expect_response(lambda r: "/api/sync/store" in r.url and r.request.method == "POST") as store_create_resp:
        seller.get_by_role("button", name=re.compile("LƯU CẤU HÌNH CỬA HÀNG")).click()
    assert store_create_resp.value.status == 200, f"Create store failed: {store_create_resp.value.status} {store_create_resp.value.text()}"
    created_store = store_create_resp.value.json()["store"]
    assert created_store["store_name"] == STORE_NAME and created_store["slug"] == STORE_SLUG

    seller.reload(wait_until="domcontentloaded")
    seller.wait_for_timeout(400)
    expect(seller.locator("label:has-text('Tên cửa hàng / thương hiệu *') ~ input").first).to_have_value(STORE_NAME, timeout=15000)
    expect(seller.locator("label:has-text('Đường dẫn trang cửa hàng *') ~ div input").first).to_have_value(STORE_SLUG, timeout=15000)

    # Add VietQR bank account to newly created store
    seller.get_by_role("button", name=re.compile("3\\. Tài Khoản Nhận Tiền")).click()
    seller.get_by_role("button", name=re.compile("Thêm Tài Khoản Ngân Hàng")).click()
    acc_modal = seller.locator("div.fixed.inset-0").last
    acc_modal.locator("select").select_option("970436")
    acc_modal.locator("label:has-text('Số Tài Khoản Ngân Hàng *') ~ input").fill("9988776655")
    acc_modal.locator("label:has-text('Tên Chủ Tài Khoản (Không Dấu) *') ~ input").fill("NGUYEN VAN SELLER")
    acc_default_cb = acc_modal.locator("input[type='checkbox']")
    if not acc_default_cb.is_checked():
        acc_default_cb.check()
    with seller.expect_response(lambda r: "/api/sync/store" in r.url and r.request.method == "POST") as acc_resp:
        acc_modal.get_by_role("button", name="Lưu Tài Khoản").click()
    assert acc_resp.value.status == 200

    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("3\\. Tài Khoản Nhận Tiền")).click()
    expect(seller.get_by_text("9988776655")).to_be_visible(timeout=15000)
    seller.screenshot(path=str(evidence / "nt01-store-created.png"), full_page=True)

    # NT02: Buyer sees created store and invalid slug stays blocked
    buyer.goto(base + "/s/cua-hang-khong-ton-tai-qa", wait_until="domcontentloaded")
    expect(buyer.get_by_role("heading", name="Cửa hàng không tồn tại")).to_be_visible(timeout=15000)
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    expect(buyer.get_by_role("heading", name=STORE_NAME)).to_be_visible(timeout=15000)

    # Milestone 0: Initial (0 / 0 / 0 / 0 / 0)
    assert_milestone(seller, "M0_Initial", 0, 0, 0, 0, 0)

    # ------------------------------------------------------------------
    # NT03: Create Product A (100k) & B (50k), Restock 10/10, Create Menu
    # ------------------------------------------------------------------
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.wait_for_timeout(400)
    seller.get_by_role("button", name=re.compile("Thư Viện Sản Phẩm Gốc")).click()

    created_products = []
    for p_name, p_price in [("San Pham A QA", "100000"), ("San Pham B QA", "50000")]:
        seller.get_by_role("button", name="+ Thêm Sản Phẩm Vào Thư Viện").click()
        seller.locator("input[placeholder='Tên sản phẩm / dịch vụ *']").fill(p_name)
        seller.locator("input[placeholder='3.500.000']").fill(p_price)
        with seller.expect_response(lambda r: "/api/inventory/products" in r.url and r.request.method == "POST") as prod_resp:
            seller.get_by_role("button", name="Lưu Vào Thư Viện").click()
        assert prod_resp.value.status == 200
        created_products.append(prod_resp.value.json()["product"])
    prod_a, prod_b = created_products

    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    for p_name in ("San Pham A QA", "San Pham B QA"):
        row = seller.get_by_role("row").filter(has_text=p_name)
        row.wait_for(timeout=15000)
        row.get_by_role("button", name="Nhập kho").click()
        seller.locator("input[type='number']").last.fill("10")
        with seller.expect_response(lambda r: "/api/inventory/restock" in r.url and r.request.method == "POST") as rs_resp:
            seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
        assert rs_resp.value.status == 200

    assert stock_for(seller, prod_a["id"]) == [10, 0, 10]
    assert stock_for(seller, prod_b["id"]) == [10, 0, 10]

    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.wait_for_timeout(400)
    seller.get_by_role("button", name="+ Tạo Offer Mới").click()
    seller.get_by_role("heading", name="Tạo Offer Thương Mại Mới").wait_for()
    seller.locator("label:has-text('Tên Offer / Sản Phẩm / Bảng Giá *') ~ input").fill("Menu Chuan QA")
    seller.get_by_role("button", name="+ Thêm Sản Phẩm Mới").click()
    product_selects = seller.locator("label:has-text('Liên kết sản phẩm chuẩn') select")
    product_selects.nth(0).select_option(prod_a["id"])
    product_selects.nth(1).select_option(prod_b["id"])
    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as menu_resp:
        seller.get_by_role("button", name="Tạo Offer & Phát Hành Ngay").click()
    assert menu_resp.value.status == 200

    seller.reload(wait_until="domcontentloaded")
    expect(seller.get_by_text("Menu Chuan QA").first).to_be_visible(timeout=15000)

    # Seller Live Editor preview check
    seller.goto(base + "/my-store", wait_until="domcontentloaded")
    expect(seller.get_by_text(STORE_NAME).first).to_be_visible(timeout=15000)
    expect(seller.get_by_text("Menu Chuan QA").first).to_be_visible(timeout=15000)

    # ------------------------------------------------------------------
    # NT04–NT09: Order A (2A + 1B + 30k = 280k COD) -> Deliver -> Complete -> Collect COD
    # ------------------------------------------------------------------
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    menu_card = buyer.locator("a").filter(has_text="Menu Chuan QA").first
    expect(menu_card.get_by_text(re.compile(r"Từ\s+50\.000"))).to_be_visible(timeout=15000)
    menu_card.click()
    buyer.get_by_text("San Pham A QA").first.wait_for(timeout=15000)

    card_a = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="San Pham A QA")).first
    card_a.get_by_role("button", name="Chọn Mua").click()
    card_a.locator("input[type='number'] + button").click()  # 2x A = 200.000
    card_b = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="San Pham B QA")).first
    card_b.get_by_role("button", name="Chọn Mua").click()  # 1x B = 50.000

    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    m_a = buyer.locator("div.fixed.inset-0").last
    expect(m_a.get_by_text(vnd_regex(250000)).first).to_be_visible()
    expect(m_a.get_by_text(vnd_regex(30000)).first).to_be_visible()
    expect(m_a.get_by_text(vnd_regex(280000)).first).to_be_visible()
    m_a.locator("textarea[required]").fill("10 Nguyen Hue, Q1")
    m_a.locator("label:has-text('Thanh toán khi nhận (COD)') input[type='radio']").check()
    m_a.locator("input[placeholder='Nguyễn Văn A']").fill("Khach A COD")
    m_a.locator("input[placeholder='0912345678']").fill("0901000001")
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord_a_resp:
        m_a.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord_a_resp.value.status == 201
    order_a = ord_a_resp.value.json()["order"]
    assert order_a["subtotal"] == 250000 and order_a["shipping_fee"] == 30000 and order_a["total_amount"] == 280000
    buyer.wait_for_url(f"**/{STORE_SLUG}/order/{order_a['order_number']}", timeout=10000)
    expect(buyer.get_by_test_id("buyer-order-status")).to_have_text("Chờ người bán xác nhận", timeout=10000)

    # Milestone 1: A NEW -> 280k / 0 / 280k / 0 / 0, Stock A [10,2,8], B [10,1,9]
    assert_milestone(seller, "M1_A_NEW", 280000, 0, 280000, 0, 0, prod_a["id"], [10, 2, 8], prod_b["id"], [10, 1, 9])

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_a["order_number"], exact=True).click()
    o_a_modal = seller.locator("div.fixed.inset-0").last
    for btn_label, exp_st, buyer_label in [
        ("Xác nhận đơn", "CONFIRMED", "Người bán đã xác nhận"),
        ("Đang chuẩn bị", "PREPARING", "Đang chuẩn bị"),
    ]:
        with seller.expect_response(lambda r: f"/api/orders/{order_a['id']}/transition" in r.url and r.request.method == "POST") as tr:
            o_a_modal.get_by_role("button", name=btn_label).click()
        assert tr.value.status == 200 and tr.value.json()["order"]["order_status"] == exp_st
        buyer.reload(wait_until="domcontentloaded")
        expect(buyer.get_by_test_id("buyer-order-status")).to_have_text(buyer_label, timeout=10000)

    # Milestone 2: A CONFIRMED/PREPARING -> 280k / 0 / 280k / 0 / 0, Stock STILL A [10,2,8], B [10,1,9]
    assert_milestone(seller, "M2_A_PREPARING", 280000, 0, 280000, 0, 0, prod_a["id"], [10, 2, 8], prod_b["id"], [10, 1, 9])

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_a["order_number"], exact=True).click()
    o_a_modal = seller.locator("div.fixed.inset-0").last
    for btn_label, exp_st, buyer_label in [
        ("Bàn giao cho đơn vị giao", "DELIVERING", "Đang giao hàng"),
        ("✓ Giao hoàn tất", "COMPLETED", "Hoàn tất"),
    ]:
        with seller.expect_response(lambda r: f"/api/orders/{order_a['id']}/transition" in r.url and r.request.method == "POST") as tr:
            o_a_modal.get_by_role("button", name=btn_label).click()
        assert tr.value.status == 200 and tr.value.json()["order"]["order_status"] == exp_st
        buyer.reload(wait_until="domcontentloaded")
        expect(buyer.get_by_test_id("buyer-order-status")).to_have_text(buyer_label, timeout=10000)

    # Milestone 3: A COMPLETED (unpaid COD) -> 280k / 0 / 280k / 0 / 0, Stock A [8,0,8], B [9,0,9]
    assert_milestone(seller, "M3_A_COMPLETED_UNPAID", 280000, 0, 280000, 0, 0, prod_a["id"], [8, 0, 8], prod_b["id"], [9, 0, 9])

    # NT09: Seller clicks UI "Ghi nhận đã thu COD" on Order A + idempotent replay check
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_a["order_number"], exact=True).click()
    o_a_modal = seller.locator("div.fixed.inset-0").last
    cod_btn = o_a_modal.get_by_role("button", name="Ghi nhận đã thu COD")
    expect(cod_btn).to_be_visible(timeout=10000)
    with seller.expect_response(lambda r: "/api/orders/confirm-payment" in r.url and r.request.method == "POST") as cod_resp:
        cod_btn.click()
    assert cod_resp.value.status == 200
    assert cod_resp.value.json()["order"]["payment_status"] == "PAID"
    expect(o_a_modal.get_by_role("button", name="Ghi nhận đã thu COD")).to_have_count(0)

    # Reload /sell/orders and verify PAID persists + repeat/idempotency check cannot add duplicate entry
    seller.reload(wait_until="domcontentloaded")
    order_a_row = seller.get_by_role("row").filter(has_text=order_a["order_number"])
    expect(order_a_row.get_by_text("✓ Đã thanh toán")).to_be_visible(timeout=15000)
    expect(order_a_row.get_by_role("button", name=re.compile("Thu COD|Test Pay"))).to_have_count(0)
    replay_probe = seller.evaluate(
        """async (o) => {
          const r1 = await fetch('/api/orders/confirm-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order_id: o.id, amount: o.total_amount, payment_method: 'COD', provider_reference: 'test-pay:' + o.id, client_operation_id: 're-cod-1', is_simulation: true })
          });
          const r2 = await fetch('/api/orders/confirm-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order_id: o.id, amount: o.total_amount, payment_method: 'COD', provider_reference: 'other-ref:' + o.id, client_operation_id: 're-cod-2', is_simulation: true })
          });
          return { s1: r1.status, s2: r2.status };
        }""",
        order_a,
    )
    assert replay_probe["s1"] == 200 and replay_probe["s2"] == 409, f"Unexpected replay probe: {replay_probe}"

    # Milestone 4: A collected COD -> 280k / 280k / 0 / 0 / 1, Stock A [8,0,8], B [9,0,9]
    assert_milestone(seller, "M4_A_COD_COLLECTED", 280000, 280000, 0, 0, 1, prod_a["id"], [8, 0, 8], prod_b["id"], [9, 0, 9])

    # ------------------------------------------------------------------
    # NT10–NT11: Order B (1A + 30k = 130k COD) -> Cancel unpaid -> Banner consistency
    # ------------------------------------------------------------------
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    buyer.get_by_text("Menu Chuan QA").first.click()
    card_a = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="San Pham A QA")).first
    card_a.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    m_b = buyer.locator("div.fixed.inset-0").last
    m_b.locator("textarea[required]").fill("20 Le Loi, Q1")
    m_b.locator("label:has-text('Thanh toán khi nhận (COD)') input[type='radio']").check()
    m_b.locator("input[placeholder='Nguyễn Văn A']").fill("Khach B Huy")
    m_b.locator("input[placeholder='0912345678']").fill("0902000002")
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord_b_resp:
        m_b.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord_b_resp.value.status == 201
    order_b = ord_b_resp.value.json()["order"]
    assert order_b["total_amount"] == 130000

    # Milestone 5: B placed unpaid -> 410k / 280k / 130k / 0 / 1, Stock A [8,1,7], B [9,0,9]
    assert_milestone(seller, "M5_B_NEW", 410000, 280000, 130000, 0, 1, prod_a["id"], [8, 1, 7], prod_b["id"], [9, 0, 9])

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_b["order_number"], exact=True).click()
    o_b_modal = seller.locator("div.fixed.inset-0").last
    with seller.expect_response(lambda r: f"/api/orders/{order_b['id']}/transition" in r.url and r.request.method == "POST") as cancel_b_resp:
        o_b_modal.get_by_role("button", name="Hủy đơn (Nhả giữ chỗ)").click()
    assert cancel_b_resp.value.status == 200 and cancel_b_resp.value.json()["order"]["order_status"] == "CANCELLED"

    # Milestone 6: B cancelled unpaid -> 280k / 280k / 0 / 0 / 1, Stock A [8,0,8], B [9,0,9]
    assert_milestone(seller, "M6_B_CANCELLED", 280000, 280000, 0, 0, 1, prod_a["id"], [8, 0, 8], prod_b["id"], [9, 0, 9])

    # NT11: Buyer opens Order B -> heading & badge show Cancelled, NO COD success / payment promise
    buyer.goto(base + f"/{STORE_SLUG}/order/{order_b['order_number']}", wait_until="domcontentloaded")
    expect(buyer.get_by_test_id("buyer-order-status")).to_have_text("Đã hủy", timeout=10000)
    expect(buyer.get_by_role("heading", name="ĐƠN HÀNG ĐÃ HỦY")).to_be_visible(timeout=10000)
    b_body_text = buyer.locator("main").inner_text()
    assert "ĐẶT HÀNG THÀNH CÔNG" not in b_body_text, f"Cancelled Order B still shows success banner: {b_body_text}"
    assert "khi nhận hàng" not in b_body_text.lower(), f"Cancelled Order B still promises COD on delivery: {b_body_text}"
    assert buyer.get_by_role("button", name="Giả Lập Thanh Toán Ngay").count() == 0
    buyer.screenshot(path=str(evidence / "nt11-orderB-cancelled-clean.png"), full_page=True)

    # ------------------------------------------------------------------
    # NT12–NT13: Order C (1A + 30k = 130k VietQR) -> Pay -> Cancel -> Same-session F5
    # ------------------------------------------------------------------
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    buyer.get_by_text("Menu Chuan QA").first.click()
    card_a = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="San Pham A QA")).first
    card_a.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    m_c = buyer.locator("div.fixed.inset-0").last
    m_c.locator("textarea[required]").fill("30 Pasteur, Q1")
    m_c.locator("label:has-text('Chuyển khoản VietQR') input[type='radio']").check()
    m_c.locator("input[placeholder='Nguyễn Văn A']").fill("Khach C VietQR")
    m_c.locator("input[placeholder='0912345678']").fill("0903000003")
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord_c_resp:
        m_c.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord_c_resp.value.status == 201
    order_c = ord_c_resp.value.json()["order"]
    assert order_c["total_amount"] == 130000
    buyer.wait_for_url(f"**/{STORE_SLUG}/order/{order_c['order_number']}", timeout=10000)

    # Milestone 7: C placed unpaid -> 410k / 280k / 130k / 0 / 1, Stock A [8,1,7], B [9,0,9]
    assert_milestone(seller, "M7_C_NEW", 410000, 280000, 130000, 0, 1, prod_a["id"], [8, 1, 7], prod_b["id"], [9, 0, 9])

    # Buyer pays Order C via UI and F5 in SAME session
    qr_c = buyer.locator("img[alt='VietQR Payment']")
    expect(qr_c).to_be_visible(timeout=15000)
    assert "9988776655" in (qr_c.get_attribute("src") or "") and "amount=130000" in (qr_c.get_attribute("src") or "")
    with buyer.expect_response(lambda r: "/api/orders/confirm-payment" in r.url and r.request.method == "POST") as pay_c_resp:
        buyer.get_by_role("button", name="Giả Lập Thanh Toán Ngay").click()
    assert pay_c_resp.value.status == 200
    expect(buyer.get_by_role("heading", name=re.compile("THANH TOÁN THÀNH CÔNG"))).to_be_visible(timeout=10000)
    buyer.reload(wait_until="domcontentloaded")
    expect(buyer.get_by_role("heading", name=re.compile("THANH TOÁN THÀNH CÔNG"))).to_be_visible(timeout=10000)

    # Milestone 8: C paid -> 410k / 410k / 0 / 0 / 2, Stock A [8,1,7], B [9,0,9]
    assert_milestone(seller, "M8_C_PAID", 410000, 410000, 0, 0, 2, prod_a["id"], [8, 1, 7], prod_b["id"], [9, 0, 9])

    # Seller cancels Order C -> keeps cash 410k, reconciliation 130k, releases A stock to [8,0,8]
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_c["order_number"], exact=True).click()
    o_c_modal = seller.locator("div.fixed.inset-0").last
    with seller.expect_response(lambda r: f"/api/orders/{order_c['id']}/transition" in r.url and r.request.method == "POST") as cancel_c_resp:
        o_c_modal.get_by_role("button", name="Hủy đơn (Nhả giữ chỗ)").click()
    assert cancel_c_resp.value.status == 200 and cancel_c_resp.value.json()["order"]["order_status"] == "CANCELLED"

    # Milestone 9: C paid then cancelled -> 280k / 410k / 0 / 130k / 2, Stock A [8,0,8], B [9,0,9]
    assert_milestone(seller, "M9_C_CANCELLED_PAID", 280000, 410000, 0, 130000, 2, prod_a["id"], [8, 0, 8], prod_b["id"], [9, 0, 9])

    # NT13: Original Buyer F5 Order C -> sees cancelled + paid reconciliation banner cleanly
    buyer.reload(wait_until="domcontentloaded")
    expect(buyer.get_by_test_id("buyer-order-status")).to_have_text("Đã hủy", timeout=10000)
    expect(buyer.get_by_role("heading", name="ĐƠN HÀNG ĐÃ HỦY (ĐÃ GHI NHẬN THANH TOÁN)")).to_be_visible(timeout=10000)
    assert buyer.locator("img[alt='VietQR Payment']").count() == 0

    # ------------------------------------------------------------------
    # NT14: Edit Menu A price 100k -> 110k -> Historical Orders A, B, C keep 100k
    # ------------------------------------------------------------------
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.get_by_text("Menu Chuan QA", exact=True).first.click()
    seller.get_by_role("heading", name=re.compile("Chỉnh Sửa: Menu Chuan QA")).wait_for()
    seller.locator("input[placeholder='3.500.000']").nth(0).fill("110000")
    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as edit_menu_resp:
        seller.get_by_role("button", name="Lưu Thay Đổi Offer").click()
    assert edit_menu_resp.value.status == 200
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_text("Menu Chuan QA", exact=True).first.click()
    assert seller.locator("input[placeholder='3.500.000']").nth(0).input_value() == "110.000"
    seller.locator("div.fixed.inset-0 button:has-text('Hủy'), div.fixed.inset-0 button:has-text('✕')").first.click()

    seller_orders_state = get_full_state(seller)["body"]["orders"]
    for hist_id, exp_total in [(order_a["id"], 280000), (order_b["id"], 130000), (order_c["id"], 130000)]:
        hist_ord = next(o for o in seller_orders_state if o["id"] == hist_id)
        assert hist_ord["items"][0]["unit_price"] == 100000 and hist_ord["total_amount"] == exp_total, (
            f"Historical order mutated after menu price edit: {hist_ord}"
        )

    # ------------------------------------------------------------------
    # NT15–NT17: Service Menu Order D (200k + 100k = 300k, ship 0, unpaid) -> Milestone 10
    # ------------------------------------------------------------------
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.get_by_role("button", name="+ Tạo Offer Mới").click()
    seller.locator("label:has-text('Tên Offer / Sản Phẩm / Bảng Giá *') ~ input").fill("Menu Dich Vu QA")
    seller.get_by_role("button", name="+ Thêm Sản Phẩm Mới").click()
    t_selects = seller.locator("label:has-text('Loại hàng đã phân loại') select")
    t_selects.nth(0).select_option("SERVICE")
    t_selects.nth(1).select_option("SERVICE")
    s_names = seller.locator("input[placeholder='Tên sản phẩm / dịch vụ *']")
    s_names.nth(0).fill("Dich Vu 1 QA")
    s_names.nth(1).fill("Dich Vu 2 QA")
    s_prices = seller.locator("input[placeholder='3.500.000']")
    s_prices.nth(0).fill("200000")
    s_prices.nth(1).fill("100000")
    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as svc_resp:
        seller.get_by_role("button", name="Tạo Offer & Phát Hành Ngay").click()
    assert svc_resp.value.status == 200

    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    buyer.get_by_text("Menu Dich Vu QA").first.click()
    for svc_name in ("Dich Vu 1 QA", "Dich Vu 2 QA"):
        scard = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name=svc_name)).first
        scard.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    m_d = buyer.locator("div.fixed.inset-0").last
    assert m_d.locator("textarea[required]").count() == 0
    m_d.locator("label:has-text('Thanh toán khi nhận (COD)') input[type='radio']").check()
    m_d.locator("input[placeholder='Nguyễn Văn A']").fill("Khach D Dich Vu")
    m_d.locator("input[placeholder='0912345678']").fill("0904000004")
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord_d_resp:
        m_d.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord_d_resp.value.status == 201
    order_d = ord_d_resp.value.json()["order"]
    assert order_d["fulfillment_snapshot"]["method_type"] == "ON_SITE_SERVICE"
    assert order_d["shipping_fee"] == 0 and order_d["total_amount"] == 300000

    # Milestone 10: D Service added (unpaid) -> 580k / 410k / 300k / 130k / 2, Stock A [8,0,8], B [9,0,9]
    assert_milestone(seller, "M10_D_SERVICE_FINAL", 580000, 410000, 300000, 130000, 2, prod_a["id"], [8, 0, 8], prod_b["id"], [9, 0, 9])
    seller.screenshot(path=str(evidence / "nt16-finance-10milestones.png"), full_page=True)

    # ------------------------------------------------------------------
    # Secondary Phase: Quote-Later + VietQR + Passport + 2-Way Review + RFQ + Expense
    # ------------------------------------------------------------------
    seller.goto(base + "/store-settings", wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("4\\. Vận Chuyển & Giao Hàng")).click()
    ql_cb = seller.locator("label:has-text('Báo Phí Giao Hàng Sau (Quote Later)') input[type='checkbox']")
    if not ql_cb.is_checked():
        ql_cb.check()
    with seller.expect_response(lambda r: "/api/sync/store" in r.url and r.request.method == "POST") as ql_save:
        seller.get_by_role("button", name=re.compile("LƯU CẤU HÌNH CỬA HÀNG")).click()
    assert ql_save.value.status == 200

    # Order E: 1x Product B (50.000) + QUOTE_LATER + VIETQR -> Quote 25.000 -> Pay 75.000 -> Complete -> Passport + 2 Reviews
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    buyer.get_by_text("Menu Chuan QA").first.click()
    card_b = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="San Pham B QA")).first
    card_b.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    m_e = buyer.locator("div.fixed.inset-0").last
    m_e.get_by_role("button", name=re.compile("Báo Phí Giao Sau")).click()
    m_e.locator("textarea[required]").fill("88 Hai Ba Trung")
    m_e.locator("label:has-text('Chuyển khoản VietQR') input[type='radio']").check()
    m_e.locator("input[placeholder='Nguyễn Văn A']").fill("Khach E Quote")
    m_e.locator("input[placeholder='0912345678']").fill("0905000005")
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord_e_resp:
        m_e.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord_e_resp.value.status == 201
    order_e = ord_e_resp.value.json()["order"]
    assert order_e["shipping_status"] == "QUOTING"

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order_e["order_number"], exact=True).click()
    o_e_modal = seller.locator("div.fixed.inset-0").last
    o_e_modal.locator("label:has-text('Cước vận chuyển thực tế (đ) *') ~ input").fill("25000")
    with seller.expect_response(lambda r: f"/api/orders/{order_e['id']}/shipping-quote" in r.url and r.request.method == "POST") as qs_e:
        o_e_modal.get_by_role("button", name="Lưu & Báo Phí Vận Chuyển Cho Khách").click()
    assert qs_e.value.status == 200 and qs_e.value.json()["order"]["total_amount"] == 75000

    buyer.goto(base + f"/{STORE_SLUG}/order/{order_e['order_number']}", wait_until="domcontentloaded")
    qr_e = buyer.locator("img[alt='VietQR Payment']")
    expect(qr_e).to_be_visible(timeout=15000)
    assert "amount=75000" in (qr_e.get_attribute("src") or "")
    with buyer.expect_response(lambda r: "/api/orders/confirm-payment" in r.url and r.request.method == "POST") as pay_e_resp:
        buyer.get_by_role("button", name="Giả Lập Thanh Toán Ngay").click()
    assert pay_e_resp.value.status == 200

    seller.reload(wait_until="domcontentloaded")
    seller.get_by_text(order_e["order_number"], exact=True).click()
    o_e_modal = seller.locator("div.fixed.inset-0").last

    for btn_label in ("Xác nhận đơn", "Đang chuẩn bị", "Bàn giao cho đơn vị giao", "✓ Giao hoàn tất"):
        with seller.expect_response(lambda r: f"/api/orders/{order_e['id']}/transition" in r.url and r.request.method == "POST") as tr_e:
            o_e_modal.get_by_role("button", name=btn_label).click()
        assert tr_e.value.status == 200

    # Passport
    with seller_ctx.expect_page() as p_tab_info:
        o_e_modal.locator(f"a[href='/transaction/{order_e['id']}/verify']").click()
    passport_page = p_tab_info.value
    attach_listeners(passport_page, "seller-passport", allow_dialogs=True)
    passport_page.wait_for_load_state("domcontentloaded")
    expect(passport_page.get_by_text(order_e["order_number"]).first).to_be_visible(timeout=15000)
    expect(passport_page.get_by_text(STORE_NAME).first).to_be_visible(timeout=10000)
    passport_page.close()

    buyer.goto(base + "/transaction/tx-does-not-exist/verify", wait_until="domcontentloaded")
    expect(buyer.get_by_text("Không tìm thấy Transaction Passport này")).to_be_visible(timeout=15000)

    # 2-Way Review on Order E
    buyer.goto(base + f"/{STORE_SLUG}/order/{order_e['order_number']}", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Đánh Giá Ngay").click()
    rm_b = buyer.locator("div.fixed.inset-0").last
    rm_b.locator("textarea").fill("Bao phi nhanh va dong goi can than")
    with buyer.expect_response(lambda r: "/api/reviews" in r.url and r.request.method == "POST") as rb_e:
        rm_b.get_by_role("button", name="Gửi Đánh Giá Đã Xác Minh").click()
    assert rb_e.value.status in (200, 201)
    rm_b.get_by_role("button", name="Đóng").click()

    o_e_modal.get_by_role("button", name="Đánh Giá Người Mua").click()
    rm_s = seller.locator("div.fixed.inset-0").last
    rm_s.locator("textarea").fill("Khach hang rat hop tac")
    with seller.expect_response(lambda r: "/api/reviews" in r.url and r.request.method == "POST") as rs_e:
        rm_s.get_by_role("button", name="Gửi Đánh Giá Người Mua").click()
    assert rs_e.value.status in (200, 201)
    rm_s.get_by_role("button", name="Đóng").click()

    rev_probe = seller.evaluate(
        "async (tx) => { const r = await fetch('/api/reviews?transaction_id=' + encodeURIComponent(tx), { cache: 'no-store' }); return await r.json(); }",
        f"tx-{order_e['order_number']}",
    )
    assert len(rev_probe.get("reviews", [])) == 2 and all(r["status"] == "PUBLISHED" for r in rev_probe["reviews"])

    # Full 2-Account RFQ Flow
    buyer.goto(base + "/buy/requests", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="+ Đăng Yêu Cầu Mới (RFQ)").click()
    buyer.locator("form input[required]").first.fill("Can mua 1 San Pham A QA")
    buyer.locator("form input[placeholder='Tên chi tiết / vật tư']").first.fill("San Pham A QA")
    buyer.locator("form input[placeholder='Số lượng']").first.fill("1")
    buyer.locator("form input[placeholder='ĐVT']").first.fill("cái")
    with buyer.expect_response(lambda r: "/api/rfq/requests" in r.url and r.request.method == "POST") as rfq_resp:
        buyer.get_by_role("button", name="Đăng Yêu Cầu & Lấy Link Báo Giá").click()
    assert rfq_resp.value.status == 201
    rfq = rfq_resp.value.json()["request"]

    seller.goto(base + f"/r/{rfq['request_number']}", wait_until="domcontentloaded")
    expect(seller.get_by_role("heading", name="Can mua 1 San Pham A QA")).to_be_visible(timeout=15000)
    seller.get_by_role("link", name=re.compile("GỬI BÁO GIÁ NGAY")).click()
    seller.locator("form input[required]").nth(0).fill("Seller QA")
    seller.locator("form input[required]").nth(1).fill("0933555777")
    seller.locator("form input[type=number][required]").fill("105000")
    qs = seller.locator("form select")
    qs.nth(0).select_option("PRODUCT")
    qs.nth(1).select_option(prod_a["id"])
    with seller.expect_response(lambda r: "/api/rfq/quotations" in r.url and r.request.method == "POST") as q_resp:
        seller.get_by_role("button", name="GỬI BÁO GIÁ CHO BÊN MUA").click()
    assert q_resp.value.status == 201
    quotation = q_resp.value.json()["quotation"]

    seller.goto(base + "/sell/quotations", wait_until="domcontentloaded")
    expect(seller.get_by_text(quotation["quotation_number"])).to_be_visible(timeout=15000)

    buyer.goto(base + "/buy/quotations", wait_until="domcontentloaded")
    q_row = buyer.get_by_role("row").filter(has_text=quotation["quotation_number"])
    q_row.wait_for(timeout=15000)
    with buyer.expect_response(lambda r: "/api/rfq/quotations/accept" in r.url and r.request.method == "POST") as aq_resp:
        q_row.get_by_role("button", name="Chấp nhận").click()
    assert aq_resp.value.status == 201
    order_f = aq_resp.value.json()["order"]

    # Operating Expense on /finance
    seller.goto(base + "/finance", wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Ghi Khoản Chi Mới")).click()
    exp_modal = seller.locator("div.fixed.inset-0").last
    exp_modal.locator("input[type='number'][required]").fill("15000")
    exp_modal.locator("textarea[required]").fill("Phí đóng gói QA")
    with seller.expect_response(lambda r: "/api/finance/expenses" in r.url and r.request.method == "POST") as exp_resp:
        exp_modal.get_by_role("button", name="Lưu & Ghi Sổ Cái").click()
    assert exp_resp.value.status in (200, 201)
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Quản Lý Chi Phí")).click()
    expect(seller.get_by_text("Phí đóng gói QA").first).to_be_visible(timeout=15000)

    assert not page_errors, f"Uncaught page errors: {page_errors}"
    assert not unexpected_dialogs, f"Unexpected dialogs: {unexpected_dialogs}"
    assert not server_500s, f"HTTP >=500 errors: {server_500s}"

    print(
        f"PASS NT01-NT17 + Secondary 2-Account E2E: store={STORE_SLUG}; "
        f"A={order_a['order_number']} (280k COD->PAID); "
        f"B={order_b['order_number']} (130k CANCELLED); "
        f"C={order_c['order_number']} (130k PAID->CANCELLED recon); "
        f"D={order_d['order_number']} (300k SERVICE); "
        f"M10=580k/410k/300k/recon=130k ledger=2 stockA=[8,0,8] stockB=[9,0,9]; "
        f"E={order_e['order_number']} (QUOTE_LATER 75k+Passport+2Reviews); "
        f"RFQ={rfq['request_number']}->{quotation['quotation_number']}->{order_f['order_number']}"
    )

    buyer_ctx.close()
    seller_ctx.close()
    browser.close()
