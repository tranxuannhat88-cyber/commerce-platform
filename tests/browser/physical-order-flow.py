import pathlib
import re
import time
from playwright.sync_api import sync_playwright
from playwright.sync_api import expect

ROOT = pathlib.Path(__file__).resolve().parents[2]
env = {}
for line in (ROOT / ".env.local").read_text(encoding="utf-8").splitlines():
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        env[key] = value
secret = env["HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET"]
base = "http://127.0.0.1:3000"
evidence = ROOT / "docs" / "evidence"
errors = []
console_messages = []
async_full_state = "async () => { const r = await fetch('/api/sync/full-state', {cache:'no-store'}); return {status:r.status, body:await r.json()}; }"

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe", args=["--no-sandbox"])
    seller_ctx = browser.new_context()
    seller = seller_ctx.new_page()
    seller.on("pageerror", lambda error: errors.append(str(error)))
    seller.on("console", lambda message: console_messages.append(f"{message.type}: {message.text}") if message.type in ("error", "warning") else None)
    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for()

    with seller.expect_response(lambda r: "/api/sync/full-state" in r.url and r.status == 200):
        seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.wait_for_timeout(300)
    seller.get_by_role("button", name=re.compile("Thư Viện Sản Phẩm Gốc")).click()
    seller.get_by_role("button", name="+ Thêm Sản Phẩm Vào Thư Viện").click()
    product_name = "Browser Physical Part"
    seller.locator("input[placeholder='Tên sản phẩm / dịch vụ *']").fill(product_name)
    seller.locator("input[placeholder='3.500.000']").fill("1000")
    with seller.expect_response(lambda r: "/api/inventory/products" in r.url and r.request.method == "POST") as product_resp:
        seller.get_by_role("button", name="Lưu Vào Thư Viện").click()
    product_result = product_resp.value
    assert product_result.status == 200, f"canonical product create failed: {product_result.status} {product_result.text()} request={product_result.request.post_data_json}"
    product = product_result.json()["product"]
    assert product["on_hand_quantity"] == 0 and product["reserved_quantity"] == 0 and product["available_quantity"] == 0 and product["inventory_tracking"] is True, "canonical physical product must start tracked with zero stock"
    seller.screenshot(path=str(evidence / "browser-physical-product-created.png"), full_page=True)

    product_card = seller.get_by_text(product_name, exact=True).locator("xpath=ancestor::div[.//button[contains(., 'Tạo Offer Nhanh')]][1]")
    product_card.get_by_role("button", name="⚡ Tạo Offer Nhanh").click()
    seller.get_by_role("heading", name="Tạo Offer Thương Mại Mới").wait_for()
    with seller.expect_response(lambda r: "/api/sync/offers" in r.url and r.request.method == "POST") as offer_resp:
        seller.get_by_role("button", name="Tạo Offer & Phát Hành Ngay").click()
    offer_response = offer_resp.value
    assert offer_response.status in (200, 201), f"Offer create failed: {offer_response.status} {offer_response.text()}"
    offer_data = offer_response.json()
    offer = offer_data.get("offer") or offer_data.get("result", {}).get("offer") or (offer_data.get("offers") or [None])[0]
    if not offer:
        candidate = offer_data.get("result") or offer_data
        offer = candidate if isinstance(candidate, dict) and candidate.get("id") else None
    assert offer and (offer.get("product_id") == product["id"] or any(item.get("product_id") == product["id"] for item in offer.get("items", []))), f"Offer not linked to canonical product: {offer_data}"
    seller.screenshot(path=str(evidence / "browser-physical-offer-created.png"), full_page=True)

    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    row = seller.get_by_role("row").filter(has_text=product_name)
    row.get_by_role("button", name="Nhập kho").click()
    qty = seller.locator("input[type=number]").last
    qty.fill("5")
    with seller.expect_response(lambda r: "/api/inventory/restock" in r.url and r.request.method == "POST") as restock_resp:
        seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
    assert restock_resp.value.status == 200, f"UI restock failed: {restock_resp.value.status} {restock_resp.value.text()}"
    restock_result = restock_resp.value.json()["result"]
    assert [restock_result["on_hand_quantity"], restock_result["reserved_quantity"], restock_result["available_quantity"]] == [5, 0, 5]
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Tồn Kho Chi Tiết")).click()
    debug_state = seller.evaluate(async_full_state)
    row = seller.get_by_role("row").filter(has_text=product_name)
    cells = [value.strip() for value in row.locator("td").all_text_contents()]
    assert cells[2:5] == ["5", "0", "5"], f"restocked stock did not survive reload: cells={cells}; server={debug_state.get('status')} revision={debug_state.get('body', {}).get('revision')} inventory={[row for row in debug_state.get('body', {}).get('inventory', []) if row.get('offer_id') == product['id']]}"
    restocked_state = seller.evaluate(async_full_state)
    assert restocked_state["status"] == 200
    restocked_server = next(item for item in restocked_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [restocked_server["on_hand"], restocked_server["reserved"], restocked_server["available"]] == [5, 0, 5]

    buyer_ctx = browser.new_context()
    buyer = buyer_ctx.new_page()
    buyer.on("pageerror", lambda error: errors.append(str(error)))
    buyer.goto(base + f"/local-test-shop/o/{offer['slug']}", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.get_by_role("heading", name="Xác Nhận Đặt Hàng").wait_for()
    buyer.locator("input[placeholder='Nguyễn Văn A']").fill("Browser Buyer")
    buyer.locator("input[placeholder='0912345678']").fill("0900000001")
    buyer.locator("textarea[required]").fill("1 Test Street, Local City")
    buyer.get_by_label("Thanh toán khi nhận (COD)").check()
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as order_resp:
        buyer.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    create_response = order_resp.value
    assert create_response.status == 201, f"buyer checkout failed: {create_response.status} {create_response.text()}"
    order = create_response.json()["order"]
    assert order["order_status"] == "NEW" and order["metadata"]["reservation_stock_keys"], "checkout did not create reserved NEW order"
    created_state = seller.evaluate(async_full_state)
    assert created_state["status"] == 200
    created_server_order = next(item for item in created_state["body"]["orders"] if item["id"] == order["id"])
    created_stock = next(item for item in created_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert created_server_order["order_status"] == "NEW" and [created_stock["on_hand"], created_stock["reserved"], created_stock["available"]] == [5, 1, 4]
    buyer.screenshot(path=str(evidence / "browser-physical-checkout-created.png"), full_page=True)
    buyer.reload(wait_until="domcontentloaded")
    guest_read = buyer.evaluate("async (n) => { const r = await fetch('/api/orders/lookup?order_number=' + encodeURIComponent(n)); return {status:r.status, body:await r.json()}; }", order["order_number"])
    assert guest_read["status"] == 200 and guest_read["body"]["order"]["order_status"] == "NEW", "guest confirmation status not current after reload"

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order["order_number"], exact=True).wait_for(timeout=20000)
    seller.get_by_text(order["order_number"], exact=True).click()
    seller.get_by_role("button", name="Xác nhận đơn").click()
    seller.get_by_role("button", name="Đang chuẩn bị").wait_for()
    seller.get_by_role("button", name="Đang chuẩn bị").click()
    handover = seller.get_by_role("button", name="Bàn giao cho đơn vị giao")
    handover.wait_for()
    with seller.expect_response(lambda r: f"/api/orders/{order['id']}/transition" in r.url and r.request.method == "POST") as handover_resp:
        handover.click()
    assert handover_resp.value.status == 200, f"handover failed: {handover_resp.value.status}"
    handed = handover_resp.value.json()["order"]
    assert handed["order_status"] == "DELIVERING", "seller handover did not enter DELIVERING"
    handover_state = seller.evaluate(async_full_state)
    handed_stock = next(item for item in handover_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [handed_stock["on_hand"], handed_stock["reserved"], handed_stock["available"]] == [4, 0, 4]
    history = [item for item in handover_state["body"]["inventoryMovements"] if item["product_id"] == product["id"]]
    assert len(history) == 3 and len({item["business_event_key"] for item in history}) == 3
    restock_history = next(item for item in history if item["movement_type"] == "PURCHASE")
    reserve_history = next(item for item in history if item["movement_type"] == "RESERVATION")
    sale_history = next(item for item in history if item["movement_type"] == "SALE")
    assert [restock_history["quantity"], restock_history["before_qty"], restock_history["after_qty"]] == [5, 0, 5]
    assert [reserve_history["quantity"], reserve_history["before_qty"], reserve_history["after_qty"]] == [-1, 5, 4]
    assert [sale_history["quantity"], sale_history["before_qty"], sale_history["after_qty"]] == [-1, 4, 4]
    seller.screenshot(path=str(evidence / "browser-physical-delivering.png"), full_page=True)
    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Tồn Kho Chi Tiết")).click()
    row = seller.get_by_role("row").filter(has_text=product_name)
    initial_cells = [value.strip() for value in row.locator("td").all_text_contents()]
    hydration_started = time.monotonic()
    expect(row.locator("td").nth(2)).to_have_text("4", timeout=15000)
    expect(row.locator("td").nth(3)).to_have_text("0", timeout=15000)
    expect(row.locator("td").nth(4)).to_have_text("4", timeout=15000)
    cells = [value.strip() for value in row.locator("td").all_text_contents()]
    hydration_seconds = round(time.monotonic() - hydration_started, 2)
    print(f"Inventory hydration after delivery: initial={initial_cells[2:5]}, authoritative={cells[2:5]}, converged_in={hydration_seconds}s")
    assert cells[2:5] == ["4", "0", "4"], f"stock was not decremented at delivery handover: {cells}"
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Tồn Kho Chi Tiết")).click()
    row = seller.get_by_role("row").filter(has_text=product_name)
    cells = [value.strip() for value in row.locator("td").all_text_contents()]
    assert cells[2:5] == ["4", "0", "4"], f"stock after reload is incorrect: {cells}"
    seller.get_by_role("button", name=re.compile("Lịch Sử Biến Động")).click()
    history_rows = seller.get_by_role("row").filter(has_text=product_name)
    assert history_rows.count() == 3, f"UI movement history count/duplicates incorrect: {history_rows.all_text_contents()}"
    history_values = [history_rows.nth(i).locator("td").all_text_contents() for i in range(3)]
    assert any("Nhập hàng" in " ".join(cells) and "+5" in " ".join(cells) and "0 → 5" in " ".join(cells) for cells in history_values), f"restock history row missing: {history_values}"
    assert any("Giữ chỗ đơn" in " ".join(cells) and "-1" in " ".join(cells) and "5 → 4" in " ".join(cells) for cells in history_values), f"reservation history row missing: {history_values}"
    assert any("Xuất bán đơn" in " ".join(cells) and "-1" in " ".join(cells) and "4 → 4" in " ".join(cells) for cells in history_values), f"sale history row missing: {history_values}"

    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(order["order_number"], exact=True).click()
    with seller.expect_response(lambda r: f"/api/orders/{order['id']}/transition" in r.url and r.request.method == "POST") as complete_resp:
        seller.get_by_role("button", name="Giao hoàn tất").click()
    assert complete_resp.value.status == 200 and complete_resp.value.json()["order"]["order_status"] == "COMPLETED"
    seller.reload(wait_until="domcontentloaded")
    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Tồn Kho Chi Tiết")).click()
    row = seller.get_by_role("row").filter(has_text=product_name)
    cells = [value.strip() for value in row.locator("td").all_text_contents()]
    assert cells[2:5] == ["4", "0", "4"], f"completion deducted stock a second time: {cells}"
    final_state = seller.evaluate(async_full_state)
    final_stock = next(item for item in final_state["body"]["inventory"] if item["offer_id"] == product["id"])
    final_sales = [item for item in final_state["body"]["inventoryMovements"] if item["product_id"] == product["id"] and item["movement_type"] == "SALE"]
    assert [final_stock["on_hand"], final_stock["reserved"], final_stock["available"]] == [4, 0, 4] and len(final_sales) == 1

    # Pickup cancellation releases only the reservation; a late local Test Pay records payment without reopening it.
    buyer.goto(base + f"/local-test-shop/o/{offer['slug']}", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.locator("input[placeholder='Nguyễn Văn A']").fill("Browser Pickup Buyer")
    buyer.locator("input[placeholder='0912345678']").fill("0900000002")
    buyer.get_by_role("button", name=re.compile("Nhận Tại Cửa Hàng")).click()
    buyer.get_by_label("Thanh toán tại quầy").check()
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as pickup_create_resp:
        buyer.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert pickup_create_resp.value.status == 201, f"pickup create failed: {pickup_create_resp.value.status}"
    pickup_order = pickup_create_resp.value.json()["order"]
    pickup_state = seller.evaluate(async_full_state)
    pickup_stock = next(item for item in pickup_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [pickup_stock["on_hand"], pickup_stock["reserved"], pickup_stock["available"]] == [4, 1, 3]
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(pickup_order["order_number"], exact=True).wait_for(timeout=20000)
    seller.get_by_text(pickup_order["order_number"], exact=True).click()
    with seller.expect_response(lambda r: f"/api/orders/{pickup_order['id']}/transition" in r.url and r.request.method == "POST") as pickup_confirm_resp:
        seller.get_by_role("button", name="Xác nhận đơn").click()
    assert pickup_confirm_resp.value.status == 200 and pickup_confirm_resp.value.json()["order"]["order_status"] == "CONFIRMED"
    with seller.expect_response(lambda r: f"/api/orders/{pickup_order['id']}/transition" in r.url and r.request.method == "POST") as pickup_prepare_resp:
        seller.get_by_role("button", name="Đang chuẩn bị").click()
    assert pickup_prepare_resp.value.status == 200 and pickup_prepare_resp.value.json()["order"]["order_status"] == "PREPARING"
    with seller.expect_response(lambda r: f"/api/orders/{pickup_order['id']}/transition" in r.url and r.request.method == "POST") as cancel_resp:
        seller.get_by_role("button", name="Hủy đơn (Nhả giữ chỗ)").click()
    assert cancel_resp.value.status == 200 and cancel_resp.value.json().get("order", {}).get("order_status") == "CANCELLED", f"pickup cancel failed: {cancel_resp.value.status} {cancel_resp.value.text()}"
    seller.get_by_role("button", name="✕").click()
    canceled_state = seller.evaluate(async_full_state)
    canceled_stock = next(item for item in canceled_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [canceled_stock["on_hand"], canceled_stock["reserved"], canceled_stock["available"]] == [4, 0, 4]
    release_rows = [item for item in canceled_state["body"]["inventoryMovements"] if item["product_id"] == product["id"] and item["movement_type"] == "RESERVATION_RELEASE" and item["reference_id"] == pickup_order["id"]]
    assert len(release_rows) == 1 and [release_rows[0]["quantity"], release_rows[0]["before_qty"], release_rows[0]["after_qty"]] == [1, 3, 4]
    canceled_row = seller.get_by_role("row").filter(has_text=pickup_order["order_number"])
    with seller.expect_response(lambda r: "/api/orders/confirm-payment" in r.url and r.request.method == "POST") as late_pay_resp:
        canceled_row.get_by_role("button", name="Test Pay").click()
    assert late_pay_resp.value.status == 200
    late_payment = late_pay_resp.value.json()["order"]
    assert late_payment["order_status"] == "CANCELLED" and late_payment["payment_status"] == "PAID" and late_payment["metadata"]["payment_reconciliation_required"] is True
    late_read = buyer.evaluate("async (n) => { const r = await fetch('/api/orders/lookup?order_number=' + encodeURIComponent(n)); return {status:r.status, body:await r.json()}; }", pickup_order["order_number"])
    assert late_read["status"] == 200 and late_read["body"]["order"]["order_status"] == "CANCELLED" and late_read["body"]["order"]["payment_status"] == "PAID"
    late_final = seller.evaluate(async_full_state)
    late_stock = next(item for item in late_final["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [late_stock["on_hand"], late_stock["reserved"], late_stock["available"]] == [4, 0, 4]
    assert sum(1 for entry in late_final["body"]["ledger"] if entry.get("reference_id") == pickup_order["id"]) == 1

    buyer.goto(base + f"/local-test-shop/o/{offer['slug']}", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.locator("input[placeholder='Nguyễn Văn A']").fill("Browser Pickup Handover")
    buyer.locator("input[placeholder='0912345678']").fill("0900000003")
    buyer.get_by_role("button", name=re.compile("Nhận Tại Cửa Hàng")).click()
    buyer.get_by_label("Thanh toán tại quầy").check()
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as pickup_handover_create:
        buyer.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert pickup_handover_create.value.status == 201
    handover_order = pickup_handover_create.value.json()["order"]
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(handover_order["order_number"], exact=True).wait_for(timeout=20000)
    seller.get_by_text(handover_order["order_number"], exact=True).click()
    with seller.expect_response(lambda r: f"/api/orders/{handover_order['id']}/transition" in r.url and r.request.method == "POST") as pickup_handover_confirm:
        seller.get_by_role("button", name="Xác nhận đơn").click()
    assert pickup_handover_confirm.value.status == 200
    with seller.expect_response(lambda r: f"/api/orders/{handover_order['id']}/transition" in r.url and r.request.method == "POST") as pickup_handover_prepare:
        seller.get_by_role("button", name="Đang chuẩn bị").click()
    assert pickup_handover_prepare.value.status == 200
    assert seller.get_by_role("button", name="Bàn giao cho đơn vị giao").count() == 0, "pickup must not expose carrier handover"
    pickup_handover_button = seller.get_by_role("button", name="✓ Đã bàn giao khách (Trừ kho)")
    with seller.expect_response(lambda r: f"/api/orders/{handover_order['id']}/transition" in r.url and r.request.method == "POST") as pickup_handover_complete:
        pickup_handover_button.click()
    assert pickup_handover_complete.value.status == 200 and pickup_handover_complete.value.json()["order"]["order_status"] == "COMPLETED"
    pickup_handover_state = seller.evaluate(async_full_state)
    pickup_handover_stock = next(item for item in pickup_handover_state["body"]["inventory"] if item["offer_id"] == product["id"])
    assert [pickup_handover_stock["on_hand"], pickup_handover_stock["reserved"], pickup_handover_stock["available"]] == [3, 0, 3]
    assert len([item for item in pickup_handover_state["body"]["inventoryMovements"] if item["product_id"] == product["id"] and item["movement_type"] == "SALE" and item["reference_id"] == handover_order["id"]]) == 1
    seller.reload(wait_until="domcontentloaded")
    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    seller.get_by_role("button", name=re.compile("Tồn Kho Chi Tiết")).click()
    pickup_row = seller.get_by_role("row").filter(has_text=product_name)
    expect(pickup_row.locator("td").nth(2)).to_have_text("3", timeout=15000)
    expect(pickup_row.locator("td").nth(3)).to_have_text("0", timeout=15000)
    expect(pickup_row.locator("td").nth(4)).to_have_text("3", timeout=15000)
    assert not errors, f"browser page errors: {errors}"
    print(f"Browser console warnings/errors captured: {console_messages}")
    print(f"PASS browser physical flow: canonical product {product['id']} starts at 0; linked Offer {offer['id']}; restock 5; delivery deducts once at DELIVERING; completion unchanged; pickup cancel releases; late Test Pay keeps CANCELLED and writes one reconciliation entry; pickup handover completes without carrier step and deducts exactly once.")
    buyer.close(); seller.close(); browser.close()
