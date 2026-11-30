import os
import pathlib
import re
from playwright.sync_api import sync_playwright, expect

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
errors: list[str] = []

STORE_NAME = "QA Menu Store 1911"
STORE_SLUG = "qa-menu-store-1911"

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        args=["--no-sandbox"],
    )

    # Separate Account 1: Seller Browser Context
    seller_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    seller = seller_ctx.new_page()
    seller.on("pageerror", lambda err: errors.append(f"seller pageerror: {err}"))
    seller.on("dialog", lambda d: d.accept())

    # Separate Account 2: Anonymous Buyer Browser Context (isolated cookies & localStorage)
    buyer_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    buyer = buyer_ctx.new_page()
    buyer.on("pageerror", lambda err: errors.append(f"buyer pageerror: {err}"))
    buyer.on("dialog", lambda d: (errors.append(f"unexpected buyer dialog: {d.message}"), d.dismiss()))

    # Role Isolation Proof: Buyer context MUST NOT access Seller orders API
    buyer.goto(base + "/local-qa", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Mở phiên guest").click()
    buyer.get_by_role("status").wait_for()
    buyer_orders_probe = buyer.evaluate(
        "async () => { const r = await fetch('/api/sync/orders', { cache: 'no-store' }); return r.status; }"
    )
    assert buyer_orders_probe in (401, 403), f"Expected 401/403 from buyer context, got {buyer_orders_probe}"

    # 1. Seller opens Seller session
    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for()

    # 2. Seller customizes Store Name, Slug, and toggles VietQR off (COD + PAY_AT_STORE store)
    with seller.expect_response(lambda r: "/api/sync/full-state" in r.url and r.status == 200):
        seller.goto(base + "/store-settings", wait_until="domcontentloaded")
    seller.wait_for_timeout(400)

    store_name_input = seller.locator("label:has-text('Tên cửa hàng / thương hiệu *') ~ input").first
    store_name_input.wait_for()
    store_name_input.fill(STORE_NAME)

    store_slug_input = seller.locator("label:has-text('Đường dẫn trang cửa hàng *') ~ div input").first
    store_slug_input.fill(STORE_SLUG)

    seller.get_by_role("button", name=re.compile("2\\. Phương Thức Thanh Toán")).click()
    vietqr_row = seller.locator("div.p-4").filter(has_text="Chuyển Khoản Ngân Hàng / VietQR Tự Động").first
    vietqr_checkbox = vietqr_row.locator("input[type='checkbox']")
    if vietqr_checkbox.is_checked():
        vietqr_checkbox.uncheck()

    with seller.expect_response(lambda r: "/api/sync/store" in r.url and r.request.method == "POST") as store_save_resp:
        seller.get_by_role("button", name=re.compile("LƯU CẤU HÌNH CỬA HÀNG")).click()
    assert store_save_resp.value.status == 200, f"Store save failed: {store_save_resp.value.status} {store_save_resp.value.text()}"
    saved_store_json = store_save_resp.value.json()["store"]
    assert saved_store_json["store_name"] == STORE_NAME and saved_store_json["slug"] == STORE_SLUG

    seller.reload(wait_until="domcontentloaded")
    seller.wait_for_timeout(500)
    expect(seller.locator("label:has-text('Tên cửa hàng / thương hiệu *') ~ input").first).to_have_value(STORE_NAME, timeout=10000)
    expect(seller.locator("label:has-text('Đường dẫn trang cửa hàng *') ~ div input").first).to_have_value(STORE_SLUG, timeout=10000)
    seller.screenshot(path=str(evidence / "core-flow-1-seller-store-settings.png"), full_page=True)

    # 3. Seller creates 2 canonical physical products in Library
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.wait_for_timeout(400)
    seller.get_by_role("button", name=re.compile("Thư Viện Sản Phẩm Gốc")).click()

    created_products = []
    for p_name, p_price in [("Cà Phê Sữa Đá", "25000"), ("Bánh Mì Thịt", "35000")]:
        seller.get_by_role("button", name="+ Thêm Sản Phẩm Vào Thư Viện").click()
        seller.locator("input[placeholder='Tên sản phẩm / dịch vụ *']").fill(p_name)
        seller.locator("input[placeholder='3.500.000']").fill(p_price)
        with seller.expect_response(lambda r: "/api/inventory/products" in r.url and r.request.method == "POST") as prod_resp:
            seller.get_by_role("button", name="Lưu Vào Thư Viện").click()
        assert prod_resp.value.status == 200, f"Product create failed: {prod_resp.value.text()}"
        created_products.append(prod_resp.value.json()["product"])

    # 4. Seller restocks both products (+5 each) in /inventory
    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    for p_name, _ in [("Cà Phê Sữa Đá", "25000"), ("Bánh Mì Thịt", "35000")]:
        row = seller.get_by_role("row").filter(has_text=p_name)
        row.wait_for(timeout=15000)
        row.get_by_role("button", name="Nhập kho").click()
        seller.locator("input[type='number']").last.fill("5")
        with seller.expect_response(lambda r: "/api/inventory/restock" in r.url and r.request.method == "POST") as rs_resp:
            seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
        assert rs_resp.value.status == 200, f"Restock failed: {rs_resp.value.text()}"

    # 5. Seller creates Physical Menu Offer by linking canonical products & verifies auto-filled prices
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.wait_for_timeout(400)
    seller.get_by_role("button", name="+ Tạo Offer Mới").click()
    seller.get_by_role("heading", name="Tạo Offer Thương Mại Mới").wait_for()
    seller.locator("label:has-text('Tên Offer / Sản Phẩm / Bảng Giá *') ~ input").fill("Menu Sáng 1911")
    seller.get_by_role("button", name="+ Thêm Sản Phẩm Mới").click()

    product_selects = seller.locator("label:has-text('Liên kết sản phẩm chuẩn') select")
    assert product_selects.count() == 2, f"Expected 2 product link selects, got {product_selects.count()}"
    product_selects.nth(0).select_option(created_products[0]["id"])
    product_selects.nth(1).select_option(created_products[1]["id"])

    price_inputs = seller.locator("input[placeholder='3.500.000']")
    assert price_inputs.nth(0).input_value() == "25.000", f"Expected auto-filled 25.000, got {price_inputs.nth(0).input_value()!r}"
    assert price_inputs.nth(1).input_value() == "35.000", f"Expected auto-filled 35.000, got {price_inputs.nth(1).input_value()!r}"

    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as phys_menu_resp:
        seller.get_by_role("button", name="Tạo Offer & Phát Hành Ngay").click()
    assert phys_menu_resp.value.status == 200, f"Physical menu create failed: {phys_menu_resp.value.text()}"
    phys_menu = phys_menu_resp.value.json()["offer"]
    assert phys_menu.get("offer_structure") == "MENU_CATALOG"
    assert [it["price"] for it in phys_menu["items"]] == [25000, 35000], f"Unexpected physical menu prices: {phys_menu['items']}"

    # 6. Seller edits Physical Menu item 1 price (25.000 -> 28.000) and saves
    seller.get_by_text("Menu Sáng 1911", exact=True).first.click()
    seller.get_by_role("heading", name=re.compile("Chỉnh Sửa: Menu Sáng 1911")).wait_for()
    seller.locator("input[placeholder='3.500.000']").nth(0).fill("28000")
    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as phys_edit_resp:
        seller.get_by_role("button", name="Lưu Thay Đổi Offer").click()
    assert phys_edit_resp.value.status == 200, f"Physical menu edit failed: {phys_edit_resp.value.text()}"
    edited_phys_menu = phys_edit_resp.value.json()["offer"]
    assert [it["price"] for it in edited_phys_menu["items"]] == [28000, 35000], f"Edited menu price dropped: {edited_phys_menu['items']}"

    # 7. Seller creates Service Menu Offer (2 SERVICE items)
    seller.get_by_role("button", name="+ Tạo Offer Mới").click()
    seller.get_by_role("heading", name="Tạo Offer Thương Mại Mới").wait_for()
    seller.locator("label:has-text('Tên Offer / Sản Phẩm / Bảng Giá *') ~ input").fill("Menu Dịch Vụ 1911")
    seller.get_by_role("button", name="+ Thêm Sản Phẩm Mới").click()

    type_selects = seller.locator("label:has-text('Loại hàng đã phân loại') select")
    type_selects.nth(0).select_option("SERVICE")
    type_selects.nth(1).select_option("SERVICE")
    name_inputs = seller.locator("input[placeholder='Tên sản phẩm / dịch vụ *']")
    name_inputs.nth(0).fill("Giao nhanh nội thành")
    name_inputs.nth(1).fill("Gói quà cao cấp")
    svc_prices = seller.locator("input[placeholder='3.500.000']")
    svc_prices.nth(0).fill("15000")
    svc_prices.nth(1).fill("20000")

    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as svc_menu_resp:
        seller.get_by_role("button", name="Tạo Offer & Phát Hành Ngay").click()
    assert svc_menu_resp.value.status == 200, f"Service menu create failed: {svc_menu_resp.value.text()}"
    svc_menu = svc_menu_resp.value.json()["offer"]
    assert svc_menu["offer_type"] == "SERVICE" and svc_menu.get("offer_structure") == "MENU_CATALOG", f"Unexpected service menu metadata: {svc_menu}"
    seller.screenshot(path=str(evidence / "core-flow-2-seller-menus.png"), full_page=True)

    # 8. Buyer opens public Storefront /s/qa-menu-store-1911 and verifies live stock + menus
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    expect(buyer.get_by_role("heading", name=STORE_NAME)).to_be_visible(timeout=10000)
    expect(buyer.get_by_text("Menu Sáng 1911").first).to_be_visible()
    expect(buyer.get_by_text("Menu Dịch Vụ 1911").first).to_be_visible()
    products_section = buyer.locator("#products")
    for p_name in ("Cà Phê Sữa Đá", "Bánh Mì Thịt"):
        p_card = products_section.locator("div.group").filter(has_text=p_name).first
        expect(p_card).to_be_visible()
        assert p_card.get_by_text("Tạm hết hàng").count() == 0, f"Restocked product {p_name} must not show OUT_OF_STOCK on /s/<slug>"
    buyer.screenshot(path=str(evidence / "core-flow-3-buyer-storefront.png"), full_page=True)

    # 9. Buyer opens Physical Menu Offer, selects 1x Coffee (28.000) + 2x Banh Mi (70.000), places order
    buyer.get_by_text("Menu Sáng 1911").first.click()
    buyer.get_by_text("Cà Phê Sữa Đá").first.wait_for(timeout=10000)

    coffee_card = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="Cà Phê Sữa Đá")).first
    coffee_card.get_by_role("button", name="Chọn Mua").click()

    banhmi_card = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="Bánh Mì Thịt")).first
    banhmi_card.get_by_role("button", name="Chọn Mua").click()
    banhmi_card.locator("input[type='number'] + button").click()

    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.get_by_role("heading", name="Xác Nhận Đặt Hàng").wait_for()
    modal = buyer.locator("div.fixed.inset-0").last
    expect(modal.get_by_text(re.compile(r"98\.000"))).to_be_visible()
    cod_radio = modal.get_by_label("Thanh toán khi nhận (COD)")
    expect(cod_radio).to_be_checked(timeout=5000)

    modal.locator("input[placeholder='Nguyễn Văn A']").fill("Nguyen Van Mua")
    modal.locator("input[placeholder='0912345678']").fill("0911223344")
    modal.locator("textarea[required]").fill("123 Le Loi, Quan 1")

    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord1_resp:
        modal.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord1_resp.value.status == 201, f"Physical menu checkout failed: {ord1_resp.value.status} {ord1_resp.value.text()}"
    order1 = ord1_resp.value.json()["order"]
    assert order1["subtotal"] == 98000, f"Expected subtotal 98000, got {order1}"
    buyer.wait_for_url(f"**/{STORE_SLUG}/order/{order1['order_number']}", timeout=10000)
    expect(buyer.get_by_text(STORE_NAME).first).to_be_visible(timeout=10000)
    expect(buyer.get_by_test_id("buyer-order-status")).to_have_text("Chờ người bán xác nhận", timeout=10000)
    buyer.screenshot(path=str(evidence / "core-flow-4-buyer-order1-new.png"), full_page=True)

    # 10. Buyer opens Service Menu Offer, orders both services (no shipping address, auto ON_SITE_SERVICE + COD)
    buyer.goto(base + f"/s/{STORE_SLUG}", wait_until="domcontentloaded")
    buyer.get_by_text("Menu Dịch Vụ 1911").first.click()
    buyer.get_by_text("Giao nhanh nội thành").first.wait_for(timeout=10000)

    svc1_card = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="Giao nhanh nội thành")).first
    svc1_card.get_by_role("button", name="Chọn Mua").click()
    svc2_card = buyer.locator("div.rounded-3xl").filter(has=buyer.get_by_role("heading", name="Gói quà cao cấp")).first
    svc2_card.get_by_role("button", name="Chọn Mua").click()

    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.get_by_role("heading", name="Xác Nhận Đặt Hàng").wait_for()
    svc_modal = buyer.locator("div.fixed.inset-0").last
    assert svc_modal.locator("textarea[required]").count() == 0, "Service menu checkout must not require shipping address"
    expect(svc_modal.get_by_text("không cần giao hàng vật lý", exact=False)).to_be_visible()
    expect(svc_modal.get_by_label("Thanh toán khi nhận (COD)")).to_be_checked(timeout=5000)

    svc_modal.locator("input[placeholder='Nguyễn Văn A']").fill("Nguyen Van Dich Vu")
    svc_modal.locator("input[placeholder='0912345678']").fill("0911223355")

    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as ord2_resp:
        svc_modal.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert ord2_resp.value.status == 201, f"Service menu checkout failed: {ord2_resp.value.status} {ord2_resp.value.text()}"
    order2 = ord2_resp.value.json()["order"]
    assert order2["fulfillment_snapshot"]["method_type"] == "ON_SITE_SERVICE"
    assert order2["subtotal"] == 35000 and order2["total_amount"] == 35000

    # 11. Seller views & confirms BOTH orders in /sell/orders
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    assert seller.get_by_text("Chưa mở phiên người bán local").count() == 0
    seller.get_by_text(order1["order_number"], exact=True).wait_for(timeout=20000)
    seller.get_by_text(order2["order_number"], exact=True).wait_for(timeout=20000)

    # Confirm Order 1
    seller.get_by_text(order1["order_number"], exact=True).click()
    order_modal = seller.locator("div.fixed.inset-0").last
    expect(order_modal.get_by_text("Nguyen Van Mua")).to_be_visible()
    expect(order_modal.get_by_text("Cà Phê Sữa Đá")).to_be_visible()
    expect(order_modal.get_by_text("Bánh Mì Thịt")).to_be_visible()
    expect(order_modal.get_by_text(re.compile(r"98\.000")).first).to_be_visible()

    with seller.expect_response(lambda r: f"/api/orders/{order1['id']}/transition" in r.url and r.request.method == "POST") as trans1_resp:
        order_modal.get_by_role("button", name="Xác nhận đơn").click()
    assert trans1_resp.value.status == 200 and trans1_resp.value.json()["order"]["order_status"] == "CONFIRMED"
    expect(order_modal.get_by_text("Đã xác nhận").first).to_be_visible()
    seller.screenshot(path=str(evidence / "core-flow-5-seller-order1-confirmed.png"), full_page=True)

    seller.reload(wait_until="domcontentloaded")
    order1_row = seller.get_by_role("row").filter(has_text=order1["order_number"])
    expect(order1_row.get_by_text("Đã xác nhận")).to_be_visible(timeout=15000)

    # Confirm Order 2
    seller.get_by_text(order2["order_number"], exact=True).click()
    order2_modal = seller.locator("div.fixed.inset-0").last
    expect(order2_modal.get_by_text("Giao nhanh nội thành")).to_be_visible()
    expect(order2_modal.get_by_text("Gói quà cao cấp")).to_be_visible()
    expect(order2_modal.get_by_text(re.compile(r"35\.000")).first).to_be_visible()
    with seller.expect_response(lambda r: f"/api/orders/{order2['id']}/transition" in r.url and r.request.method == "POST") as trans2_resp:
        order2_modal.get_by_role("button", name="Xác nhận đơn").click()
    assert trans2_resp.value.status == 200 and trans2_resp.value.json()["order"]["order_status"] == "CONFIRMED"

    # 12. Buyer reloads Order 1 page and sees Seller's confirmation
    buyer.goto(base + f"/{STORE_SLUG}/order/{order1['order_number']}", wait_until="domcontentloaded")
    expect(buyer.get_by_test_id("buyer-order-status")).to_have_text("Người bán đã xác nhận", timeout=10000)
    buyer.screenshot(path=str(evidence / "core-flow-6-buyer-order1-confirmed.png"), full_page=True)

    assert not errors, f"Uncaught page errors: {errors}"
    print(f"PASS 2-account core flow: store={STORE_SLUG}; phys_menu={phys_menu['id']}; svc_menu={svc_menu['id']}; order1={order1['order_number']} (98000 CONFIRMED); order2={order2['order_number']} (35000 ON_SITE_SERVICE CONFIRMED)")

    buyer_ctx.close()
    seller_ctx.close()
    browser.close()
