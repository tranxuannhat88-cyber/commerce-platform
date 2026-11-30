import json
import pathlib
import re
import time
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
env = {}
for line in (ROOT / ".env.local").read_text(encoding="utf-8").splitlines():
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        env[key] = value
secret = env["HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET"]
base = "http://127.0.0.1:3000"
dialogs = []
dialog_accept_errors = []

def accept_dialog(dialog):
    dialogs.append(dialog.message)
    try:
        dialog.accept()
    except Exception as error:
        dialog_accept_errors.append(str(error))

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe", args=["--no-sandbox"])
    buyer_ctx = browser.new_context()
    buyer = buyer_ctx.new_page()
    buyer.goto(base + "/local-qa", wait_until="networkidle")
    buyer.get_by_role("button", name="Mở phiên guest").click()
    buyer.get_by_role("status").wait_for()
    buyer.on("dialog", accept_dialog)

    seller_ctx = browser.new_context()
    seller = seller_ctx.new_page()
    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for()
    seller.on("dialog", accept_dialog)

    # Commit seller confirmation, drop its response, reload, then try PREPARING.
    buyer.goto(base + "/local-test-shop/o/test-physical", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="Chọn Mua").click()
    buyer.get_by_role("button", name="TIẾP TỤC ĐẶT HÀNG").click()
    buyer.get_by_role("heading", name="Xác Nhận Đặt Hàng").wait_for()
    buyer.locator("input[placeholder='Nguyễn Văn A']").fill("Recovery Transition Buyer")
    buyer.locator("input[placeholder='0912345678']").fill("0900000011")
    buyer.locator("textarea[required]").fill("1 Recovery Street")
    buyer.get_by_label("Thanh toán khi nhận (COD)").check()
    with buyer.expect_response(lambda r: "/api/orders/create" in r.url and r.request.method == "POST") as create_response:
        buyer.get_by_role("button", name="XÁC NHẬN ĐẶT HÀNG").click()
    assert create_response.value.status == 201, f"transition fixture order create failed: {create_response.value.status}"
    transition_order = create_response.value.json()["order"]
    seller.goto(base + "/sell/orders", wait_until="domcontentloaded")
    seller.get_by_text(transition_order["order_number"], exact=True).wait_for(timeout=20000)
    seller.get_by_text(transition_order["order_number"], exact=True).click()
    transition_requests = []
    committed_transition = []
    transition_route_errors = []

    def drop_confirm_response(route):
        body = json.loads(route.request.post_data or "{}")
        transition_requests.append(body)
        try:
            if body.get("target_status") == "CONFIRMED" and not committed_transition:
                response = route.fetch(timeout=20000)
                committed_transition.append({"status": response.status, "body": response.json()})
                route.abort("failed")
            else:
                route.continue_()
        except Exception as error:
            transition_route_errors.append(str(error))
            raise

    seller.route(f"**/api/orders/{transition_order['id']}/transition", drop_confirm_response)
    seller.get_by_role("button", name="Xác nhận đơn").click()
    deadline = time.monotonic() + 20
    while not committed_transition and not transition_route_errors and time.monotonic() < deadline:
        seller.wait_for_timeout(100)
    assert committed_transition and committed_transition[0]["status"] == 200 and committed_transition[0]["body"]["order"]["order_status"] == "CONFIRMED", f"server did not commit the deliberately dropped confirmation: routes={transition_requests} errors={transition_route_errors} dialogs={dialogs}"
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_text(transition_order["order_number"], exact=True).wait_for(timeout=20000)
    transition_row = seller.get_by_role("row").filter(has_text=transition_order["order_number"])
    expect(transition_row).to_contain_text("Đã xác nhận", timeout=15000)
    transition_row.get_by_text(transition_order["order_number"], exact=True).click()
    seller.get_by_role("button", name="Đang chuẩn bị").wait_for(timeout=15000)
    pending_transition = seller.evaluate(f"() => localStorage.getItem('hinex.local.pending.order-transition.{transition_order['id']}')")
    dialog_count = len(dialogs)
    with seller.expect_response(lambda r: f"/api/orders/{transition_order['id']}/transition" in r.url and r.request.method == "POST") as transition_replay_response:
        seller.get_by_role("button", name="Đang chuẩn bị").click()
    assert transition_replay_response.value.status == 200, f"transition recovery replay status: {transition_replay_response.value.status} {transition_replay_response.value.text()}"
    seller.wait_for_timeout(300)
    pending_transition_after = seller.evaluate(f"() => localStorage.getItem('hinex.local.pending.order-transition.{transition_order['id']}')")
    assert len(dialogs) > dialog_count and "Đã xác minh yêu cầu trước" in dialogs[-1], f"transition recovery was not clearly reported: alerts={dialogs[dialog_count:]} requests={transition_requests} pending_before={pending_transition} pending_after={pending_transition_after} modal={seller.locator('body').inner_text()[-600:]}"
    assert [body.get("target_status") for body in transition_requests] == ["CONFIRMED", "CONFIRMED"], f"changed PREPARING intent was silently sent: {transition_requests}"
    assert transition_requests[0]["client_operation_id"] == transition_requests[1]["client_operation_id"], "transition recovery changed idempotency key"
    before_prepare = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    current_transition_order = next(row for row in before_prepare["orders"] if row["id"] == transition_order["id"])
    assert current_transition_order["order_status"] == "CONFIRMED", "recovery should verify old action without silently executing PREPARING"
    with seller.expect_response(lambda r: f"/api/orders/{transition_order['id']}/transition" in r.url and r.request.method == "POST") as prepare_response:
        seller.get_by_role("button", name="Đang chuẩn bị").click()
    assert prepare_response.value.status == 200 and prepare_response.value.json()["order"]["order_status"] == "PREPARING"

    # Commit restock quantity 2, drop the response, reload, try edited quantity 3.
    seller.goto(base + "/inventory", wait_until="domcontentloaded")
    restock_row = seller.get_by_role("row").filter(has_text="Local tracked item")
    restock_row.get_by_role("button", name="Nhập kho").click()
    quantity = seller.locator("input[type=number]").last
    quantity.fill("2")
    restock_requests = []
    committed_restock = []
    restock_route_errors = []
    restock_replay_responses = []

    def drop_restock_response(route):
        body = json.loads(route.request.post_data or "{}")
        restock_requests.append(body)
        try:
            if not committed_restock:
                response = route.fetch(timeout=20000)
                committed_restock.append({"status": response.status, "body": response.json()})
                route.abort("failed")
            else:
                response = route.fetch(timeout=20000)
                restock_replay_responses.append({"status": response.status, "body": response.json()})
                route.fulfill(response=response)
        except Exception as error:
            restock_route_errors.append(str(error))
            raise

    seller.route("**/api/inventory/restock", drop_restock_response)
    seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
    deadline = time.monotonic() + 20
    while not committed_restock and not restock_route_errors and time.monotonic() < deadline:
        seller.wait_for_timeout(100)
    assert committed_restock and committed_restock[0]["status"] == 200 and committed_restock[0]["body"]["result"]["on_hand_quantity"] == 14, f"server did not commit the deliberately dropped restock: requests={restock_requests} errors={restock_route_errors} dialogs={dialogs}"
    seller.reload(wait_until="domcontentloaded")
    restock_row = seller.get_by_role("row").filter(has_text="Local tracked item")
    restock_row.get_by_role("button", name="Nhập kho").click()
    quantity = seller.locator("input[type=number]").last
    quantity.fill("3")
    expect(quantity).to_have_value("3")
    pending_restock = seller.evaluate("() => localStorage.getItem('hinex.local.pending.restock.product_local_single:DEFAULT')")
    dialog_count = len(dialogs)
    with seller.expect_response(lambda r: "/api/inventory/restock" in r.url and r.request.method == "POST") as restock_replay_response:
        seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
    assert restock_replay_response.value.status == 200, f"restock recovery replay status: {restock_replay_response.value.status} {restock_replay_response.value.text()}"
    seller.wait_for_timeout(300)
    pending_after_restock = seller.evaluate("() => localStorage.getItem('hinex.local.pending.restock.product_local_single:DEFAULT')")
    assert len(dialogs) > dialog_count and "Đã xác minh yêu cầu trước" in dialogs[-1], f"restock recovery was not clearly reported: alerts={dialogs[dialog_count:]} requests={restock_requests} replay_responses={restock_replay_responses} pending_before={pending_restock} pending_after={pending_after_restock} row={restock_row.inner_text()} modal={seller.locator('body').inner_text()[-700:]}"
    assert [body["quantity"] for body in restock_requests] == [2, 2], f"edited restock quantity was silently sent during recovery: {restock_requests}"
    assert restock_requests[0]["client_operation_id"] == restock_requests[1]["client_operation_id"], "restock recovery changed idempotency key"
    after_restock_recovery = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    stock_after_recovery = next(row for row in after_restock_recovery["inventory"] if row["offer_id"] == "product_local_single")
    assert [stock_after_recovery["on_hand"], stock_after_recovery["reserved"], stock_after_recovery["available"]] == [14, 1, 13], "restock recovery duplicated or skipped the committed quantity"
    quantity.fill("3")
    with seller.expect_response(lambda r: "/api/inventory/restock" in r.url and r.request.method == "POST") as new_restock_response:
        seller.get_by_role("button", name="Xác Nhận Nhập Kho").click()
    assert new_restock_response.value.status == 200 and new_restock_response.value.json()["result"]["on_hand_quantity"] == 17
    assert restock_requests[2]["quantity"] == 3 and restock_requests[2]["client_operation_id"] != restock_requests[1]["client_operation_id"]

    # Build a physical RFQ via authenticated route calls; accept it through the buyer UI.
    request_result = buyer.evaluate("""async () => {
      const now=Date.now();
      const response=await fetch('/api/rfq/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_operation_id:'recovery-rfq-'+now,request:{request_type:'PRODUCT_REQUEST',visibility:'PUBLIC_LINK',title:'Recovery RFQ physical',slug:'recovery-rfq-'+now,description:'Recovery test',status:'OPEN',items:[{name:'Local tracked item',quantity:1,unit:'ea'}]}})});
      return {status:response.status,body:await response.json()};
    }""")
    assert request_result["status"] == 201, f"RFQ test setup request failed: {request_result}"
    rfq_request = request_result["body"]["request"]
    quote_result = seller.evaluate("""async (request) => {
      const response=await fetch('/api/rfq/quotations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_operation_id:'recovery-quote-'+Date.now(),quotation:{request_id:request.id,store_id:'store_local_test',guest_seller_name:'Local Recovery Seller',guest_phone:'0900000000',currency:'VND',discount:0,tax:0,shipping_fee:0,items:[{request_item_id:request.items[0].id,unit_price:100,offer_type:'PRODUCT',product_id:'product_local_single'}]}})});
      return {status:response.status,body:await response.json()};
    }""", rfq_request)
    assert quote_result["status"] == 201, f"RFQ test setup quote failed: {quote_result}"
    quotation = quote_result["body"]["quotation"]
    buyer.goto(base + "/buy/quotations", wait_until="domcontentloaded")
    buyer.get_by_text(quotation["quotation_number"], exact=True).wait_for(timeout=20000)
    buyer_accept_requests = []
    committed_accept = []
    accept_route_errors = []

    def drop_accept_response(route):
        body = json.loads(route.request.post_data or "{}")
        buyer_accept_requests.append(body)
        try:
            if not committed_accept:
                response = route.fetch(timeout=20000)
                committed_accept.append({"status": response.status, "body": response.json()})
                route.abort("failed")
            else:
                route.continue_()
        except Exception as error:
            accept_route_errors.append(str(error))
            raise

    buyer.route("**/api/rfq/quotations/accept", drop_accept_response)
    buyer.get_by_role("row").filter(has_text=quotation["quotation_number"]).get_by_role("button", name="Chấp nhận").click()
    deadline = time.monotonic() + 20
    while not committed_accept and not accept_route_errors and time.monotonic() < deadline:
        buyer.wait_for_timeout(100)
    assert committed_accept and committed_accept[0]["status"] == 201 and committed_accept[0]["body"]["order"]["order_status"] == "NEW", f"server did not commit the deliberately dropped RFQ accept: requests={buyer_accept_requests} errors={accept_route_errors} dialogs={dialogs}"
    buyer.reload(wait_until="domcontentloaded")
    buyer.get_by_text(quotation["quotation_number"], exact=True).wait_for(timeout=20000)
    recovery_button = buyer.get_by_role("button", name="Khôi phục chấp nhận đang chờ")
    recovery_button.wait_for(timeout=10000)
    dialog_count = len(dialogs)
    with buyer.expect_response(lambda r: "/api/rfq/quotations/accept" in r.url and r.request.method == "POST") as accept_replay_response:
        recovery_button.click()
    assert accept_replay_response.value.status == 201, f"RFQ recovery replay status: {accept_replay_response.value.status} {accept_replay_response.value.text()}"
    deadline = time.monotonic() + 5
    while len(dialogs) <= dialog_count and time.monotonic() < deadline:
        buyer.wait_for_timeout(100)
    assert len(dialogs) > dialog_count and "Đã xác minh yêu cầu chấp nhận trước" in dialogs[-1], f"RFQ recovery was not clearly reported: {dialogs[dialog_count:]} dialog_errors={dialog_accept_errors}"
    assert len(buyer_accept_requests) == 2 and buyer_accept_requests[0]["quotation_id"] == buyer_accept_requests[1]["quotation_id"] == quotation["id"], f"RFQ recovery changed intent: {buyer_accept_requests}"
    assert buyer_accept_requests[0]["client_operation_id"] == buyer_accept_requests[1]["client_operation_id"], "RFQ accept recovery changed idempotency key"
    lookup = buyer.evaluate("async (n)=>{const r=await fetch('/api/orders/lookup?order_number='+encodeURIComponent(n));return {status:r.status,body:await r.json()}}", committed_accept[0]["body"]["order"]["order_number"])
    assert lookup["status"] == 200 and lookup["body"]["order"]["id"] == committed_accept[0]["body"]["order"]["id"]
    final_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    rfq_orders = [row for row in final_state["orders"] if row["id"] == committed_accept[0]["body"]["order"]["id"]]
    assert len(rfq_orders) == 1 and rfq_orders[0]["order_status"] == "NEW", "RFQ recovery created a duplicate or changed the order state"
    final_product = next(row for row in final_state["inventory"] if row["offer_id"] == "product_local_single")
    assert final_product["on_hand"] == 17 and final_product["reserved"] == 2 and final_product["available"] == 15, "RFQ accept replay duplicated seller reservation or changed on-hand"

    # --- Scenario 4: Expense Recovery on /finance ---
    seller.goto(base + "/finance", wait_until="domcontentloaded")
    seller.get_by_role("button", name="+ Ghi Khoản Chi Mới").click()
    seller.locator("form input[type='number']").fill("100000")
    seller.locator("form textarea").fill("Chi phi giao hang lan 1")
    expense_requests = []
    committed_expense = []
    expense_route_errors = []

    def drop_expense_response(route):
        body = json.loads(route.request.post_data or "{}")
        expense_requests.append(body)
        try:
            if not committed_expense:
                response = route.fetch(timeout=20000)
                committed_expense.append({"status": response.status, "body": response.json()})
                route.abort("failed")
            else:
                route.continue_()
        except Exception as error:
            expense_route_errors.append(str(error))
            raise

    seller.route("**/api/finance/expenses", drop_expense_response)
    seller.get_by_role("button", name="Lưu & Ghi Sổ Cái").click()
    deadline = time.monotonic() + 20
    while not committed_expense and not expense_route_errors and time.monotonic() < deadline:
        seller.wait_for_timeout(100)
    assert committed_expense and committed_expense[0]["status"] == 201, f"expense did not commit before abort: {committed_expense} errors={expense_route_errors}"
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name="+ Ghi Khoản Chi Mới").click()
    seller.locator("form input[type='number']").fill("250000")
    seller.locator("form textarea").fill("Chi phi giao hang da sua")
    dialog_count = len(dialogs)
    with seller.expect_response(lambda r: "/api/finance/expenses" in r.url and r.request.method == "POST") as exp_replay_res:
        seller.get_by_role("button", name="Lưu & Ghi Sổ Cái").click()
    assert exp_replay_res.value.status == 201, f"expense recovery replay failed: {exp_replay_res.value.status}"
    seller.wait_for_timeout(300)
    assert len(dialogs) > dialog_count and "Đã xác minh yêu cầu trước" in dialogs[-1], f"expense recovery alert missing: {dialogs[dialog_count:]}"
    assert len(expense_requests) == 2 and expense_requests[0]["amount"] == 100000 and expense_requests[1]["amount"] == 100000, f"expense recovery sent edited amount: {expense_requests}"
    assert expense_requests[0]["client_operation_id"] == expense_requests[1]["client_operation_id"], "expense recovery changed idempotency key"
    assert seller.locator("form input[type='number']").input_value() == "250000", "modal amount was cleared after recovery"
    assert seller.locator("form textarea").input_value() == "Chi phi giao hang da sua", "modal description was cleared after recovery"
    mid_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    assert len(mid_state["expenses"]) == 1 and mid_state["expenses"][0]["amount"] == 100000, f"expected 1 expense of 100000, got: {mid_state['expenses']}"
    exp_ledger = [row for row in mid_state["ledger"] if row.get("entry_type") == "EXPENSE_LOGGED"]
    assert len(exp_ledger) == 1 and exp_ledger[0]["amount"] == 100000, f"expected 1 EXPENSE_LOGGED ledger entry, got: {exp_ledger}"
    with seller.expect_response(lambda r: "/api/finance/expenses" in r.url and r.request.method == "POST") as exp_second_res:
        seller.get_by_role("button", name="Lưu & Ghi Sổ Cái").click()
    assert exp_second_res.value.status == 201 and len(expense_requests) == 3 and expense_requests[2]["amount"] == 250000
    assert expense_requests[2]["client_operation_id"] != expense_requests[0]["client_operation_id"], "second expense reused old key"
    after_exp_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    assert len(after_exp_state["expenses"]) == 2, f"expected 2 expenses total, got {len(after_exp_state['expenses'])}"

    # --- Scenario 5: Store Shipping Settings fail-loud, dirty-form preservation & slow-response lock on /store-settings ---
    seller.goto(base + "/store-settings", wait_until="domcontentloaded")
    seller.get_by_role("button", name="4. Vận Chuyển & Giao Hàng").click()
    fee_input = seller.locator("label", has_text="Phí giao hàng (VND)").locator("..").locator("input[type='number']")
    save_btn = seller.locator("form button[type='submit']")
    fee_input.wait_for(timeout=10000)
    before_store_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    before_fee = (before_store_state["store"].get("shipping_settings") or {}).get("default_fixed_fee")
    fee_input.fill("45000")

    def fail_store_save(route):
        route.fulfill(status=500, content_type="application/json", body=json.dumps({"success": False, "code": "FORCED_SAVE_ERROR"}))

    seller.route("**/api/sync/store", fail_store_save)
    save_btn.click()
    seller.locator("[role='alert']").first.wait_for(timeout=10000)
    assert "ĐÃ LƯU THÀNH CÔNG" not in seller.locator("body").inner_text(), "false success banner shown on 500"
    seller.wait_for_timeout(3500)
    assert fee_input.input_value() == "45000", f"polling overwrote dirty shipping fee input: {fee_input.input_value()}"
    assert not fee_input.is_disabled(), "fee_input stayed disabled after 500"
    assert not save_btn.is_disabled(), "save_btn stayed disabled after 500"
    mid_store_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    assert (mid_store_state["store"].get("shipping_settings") or {}).get("default_fixed_fee") == before_fee, "server store changed despite 500"

    seller.unroute("**/api/sync/store", fail_store_save)
    held_store_routes = []

    def hold_store_save(route):
        if route.request.method == "POST":
            held_store_routes.append(route)
        else:
            route.continue_()

    seller.route("**/api/sync/store", hold_store_save)
    save_btn.click()
    deadline = time.monotonic() + 10
    while len(held_store_routes) < 1 and time.monotonic() < deadline:
        seller.wait_for_timeout(50)
    assert len(held_store_routes) == 1, f"expected 1 held store save request, got {len(held_store_routes)}"
    assert "ĐANG LƯU..." in save_btn.inner_text(), f"save_btn did not show ĐANG LƯU...: {save_btn.inner_text()}"
    assert save_btn.is_disabled(), "save_btn should be disabled while saving"
    assert fee_input.is_disabled(), "fee_input inside fieldset should be disabled while saving"
    assert "ĐÃ LƯU THÀNH CÔNG" not in seller.locator("body").inner_text(), "premature success banner during slow save"

    seller.evaluate("() => { document.querySelector('form button[type=submit]')?.click(); document.querySelector('form')?.requestSubmit(); }")
    seller.wait_for_timeout(250)
    assert len(held_store_routes) == 1, f"double submit created extra store save request: {len(held_store_routes)}"

    resp = held_store_routes[0].fetch(timeout=20000)
    held_store_routes[0].fulfill(response=resp)
    seller.unroute("**/api/sync/store", hold_store_save)

    seller.get_by_text("ĐÃ LƯU THÀNH CÔNG", exact=False).first.wait_for(timeout=10000)
    assert not fee_input.is_disabled(), "fee_input should unlock after save succeeds"
    assert not save_btn.is_disabled(), "save_btn should unlock after save succeeds"
    assert len(held_store_routes) == 1, f"expected total 1 request, got {len(held_store_routes)}"

    seller.reload(wait_until="domcontentloaded")
    seller.get_by_role("button", name="4. Vận Chuyển & Giao Hàng").click()
    fee_input_after = seller.locator("label", has_text="Phí giao hàng (VND)").locator("..").locator("input[type='number']")
    fee_input_after.wait_for(timeout=10000)
    assert fee_input_after.input_value() == "45000", f"reloaded UI did not preserve 45000: {fee_input_after.input_value()}"
    after_store_state = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    assert (after_store_state["store"].get("shipping_settings") or {}).get("default_fixed_fee") == 45000, f"server shipping_settings did not persist 45000: {after_store_state['store'].get('shipping_settings')}"

    print("PASS browser operation recovery: committed transition/restock/RFQ accept/expense responses were dropped, each refresh/retry reused saved original payload and same idempotency key; edited intent was not sent during recovery; store-settings failed loudly on 500, locked fieldset/button against double-submit during slow save, and persisted 45000.")
    buyer.close(); seller.close(); browser.close()
