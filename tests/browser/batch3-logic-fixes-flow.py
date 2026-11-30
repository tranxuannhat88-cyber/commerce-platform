import json
import os
import re
from playwright.sync_api import sync_playwright, expect

base = "http://127.0.0.1:3000"
env_text = open(r"E:\Ai\code\hinex-local\.env.local", encoding="utf8").read()
secret = next(line.split("=", 1)[1].strip() for line in env_text.splitlines() if line.startswith("HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET="))

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()

    page.goto(base + "/local-qa", wait_until="networkidle")
    page.locator("#seller-bootstrap").fill(secret)
    page.get_by_role("button", name="Mở phiên seller").click()
    page.get_by_role("status").wait_for()

    # 1. /settings (ORGANIZATION context): no hardcoded fake members & Invite button disabled
    page.goto(base + "/store-settings", wait_until="domcontentloaded")
    page.wait_for_timeout(500)
    page.evaluate("""() => {
      const existingOrgs = JSON.parse(localStorage.getItem('commerce_organizations') || '[]');
      const org = existingOrgs[0] || {
        id: 'org_local_test',
        name: 'Local Test Org',
        short_name: 'Local Org',
        org_type: 'COMPANY',
        owner_user_id: 'usr_local',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (!existingOrgs.length) {
        localStorage.setItem('commerce_organizations', JSON.stringify([org]));
      }
      localStorage.setItem('commerce_active_context', JSON.stringify({
        actor_id: org.id,
        context_type: 'ORGANIZATION',
        organization_id: org.id,
        display_name: org.short_name || org.name,
        role: 'OWNER',
        plan_code: 'FREE',
        is_active: true,
      }));
    }""")
    page.goto(base + "/settings", wait_until="domcontentloaded")
    try:
        page.get_by_role("button", name="+ Mời Thành Viên").wait_for(timeout=10000)
    except Exception:
        print("DEBUG_SETTINGS_CTX:", page.evaluate("() => localStorage.getItem('commerce_active_context')"))
        print("DEBUG_SETTINGS_BODY:", page.locator("body").inner_text()[:600])
        raise
    body_settings = page.locator("body").inner_text()
    for fake_name in ("Trần Xuân Nhật", "Trần Thị Mai", "Lê Hoàng Long"):
        assert fake_name not in body_settings, f"Fake member '{fake_name}' still present in /settings"
    invite_btn = page.get_by_role("button", name="+ Mời Thành Viên")
    assert invite_btn.is_disabled(), "+ Mời Thành Viên button must be disabled"
    expect(page.get_by_text("Tính năng mời thành viên chưa hỗ trợ", exact=False).first).to_be_visible(timeout=5000)

    # 2. /settings/billing: calendar month label, no 12.4 GB / 0.8 GB, shows Chưa xác định
    page.goto(base + "/settings/billing", wait_until="domcontentloaded")
    expect(page.get_by_text("Kỳ thống kê: Tháng", exact=False).first).to_be_visible(timeout=10000)
    expect(page.get_by_text("Tháng lịch, chỉ hiển thị tham khảo", exact=False).first).to_be_visible(timeout=5000)
    expect(page.get_by_text("Chưa xác định", exact=False).first).to_be_visible(timeout=5000)
    body_billing = page.locator("body").inner_text()
    assert "12.4 GB" not in body_billing and "0.8 GB" not in body_billing, "Fake storage GB still visible in /settings/billing"

    # 3. /buy/requests: creating RFQ sends attachments: [] without example.com / sample.pdf
    page.goto(base + "/buy/requests", wait_until="domcontentloaded")
    page.get_by_role("button", name="+ Đăng Yêu Cầu Mới (RFQ)").click()
    page.locator("form input[required]").first.fill("Batch 3 RFQ No Fake PDF")
    page.locator("form input[placeholder='Tên chi tiết / vật tư']").first.fill("Vat tu test")
    page.locator("form input[placeholder='Số lượng']").first.fill("2")
    page.locator("form input[placeholder='ĐVT']").first.fill("cái")
    with page.expect_response(lambda r: "/api/rfq/requests" in r.url and r.request.method == "POST") as rfq_resp:
        page.get_by_role("button", name="Đăng Yêu Cầu & Lấy Link Báo Giá").click()
    assert rfq_resp.value.status == 201, f"RFQ create failed: {rfq_resp.value.status}"
    rfq_json = rfq_resp.value.json()
    assert rfq_json["request"].get("attachments") == [], f"Expected empty attachments, got {rfq_json['request'].get('attachments')}"
    assert "example.com" not in json.dumps(rfq_json) and "sample.pdf" not in json.dumps(rfq_json)

    # 4. /finance: declared cost_price=0 has no warning; undeclared cost shows warning
    page.goto(base + "/finance", wait_until="domcontentloaded")
    page.get_by_text("Giá Vốn (COGS)", exact=False).wait_for(timeout=10000)
    page.evaluate("""() => {
      const ordZero = {
        id: 'ord_b3_zero',
        organization_id: 'org_local_test',
        order_number: 'DH-B3-ZERO',
        source_type: 'OFFER_CHECKOUT',
        customer_name: 'Khach',
        customer_phone: '0900000001',
        has_physical_items: true,
        order_status: 'COMPLETED',
        subtotal: 100000,
        discount_amount: 0,
        shipping_fee: 0,
        total_amount: 100000,
        items: [{ id: 'it_z', order_id: 'ord_b3_zero', offer_type: 'PRODUCT', item_name: 'SP Zero', quantity: 1, unit_price: 100000, cost_price: 0, cost_price_declared: true, total_price: 100000 }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      localStorage.setItem('commerce_orders', JSON.stringify([ordZero]));
    }""")
    page.reload(wait_until="domcontentloaded")
    page.get_by_text("Giá Vốn (COGS)", exact=False).wait_for(timeout=10000)
    assert "Chưa đủ dữ liệu giá vốn" not in page.locator("body").inner_text(), "cost_price=0 with cost_price_declared=true should NOT warn"

    page.evaluate("""() => {
      const orders = JSON.parse(localStorage.getItem('commerce_orders') || '[]');
      orders.push({
        id: 'ord_b3_missing',
        organization_id: 'org_local_test',
        order_number: 'DH-B3-MISS',
        source_type: 'OFFER_CHECKOUT',
        customer_name: 'Khach 2',
        customer_phone: '0900000002',
        has_physical_items: true,
        order_status: 'COMPLETED',
        subtotal: 100000,
        discount_amount: 0,
        shipping_fee: 0,
        total_amount: 100000,
        items: [{ id: 'it_m', order_id: 'ord_b3_missing', offer_type: 'PRODUCT', item_name: 'SP Missing', quantity: 1, unit_price: 100000, cost_price: 0, cost_price_declared: false, total_price: 100000 }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      localStorage.setItem('commerce_orders', JSON.stringify(orders));
    }""")
    page.reload(wait_until="domcontentloaded")
    expect(page.get_by_text("Chưa đủ dữ liệu giá vốn", exact=False).first).to_be_visible(timeout=10000)

    # Also verify a SERVICE order (cost_price_declared: false) keeps "Chưa đủ dữ liệu giá vốn" on /finance
    page.evaluate("""() => {
      localStorage.setItem('commerce_orders', JSON.stringify([{
        id: 'ord_b3_svc',
        organization_id: 'org_local_test',
        order_number: 'DH-B3-SVC',
        source_type: 'OFFER_CHECKOUT',
        customer_name: 'Khach Svc',
        customer_phone: '0900000003',
        has_physical_items: false,
        order_status: 'COMPLETED',
        subtotal: 250000,
        discount_amount: 0,
        shipping_fee: 0,
        total_amount: 250000,
        items: [{ id: 'it_svc', order_id: 'ord_b3_svc', offer_type: 'SERVICE', item_name: 'Dich vu', quantity: 1, unit_price: 250000, cost_price: 0, cost_price_declared: false, total_price: 250000 }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }]));
    }""")
    page.reload(wait_until="domcontentloaded")
    expect(page.get_by_text("Chưa đủ dữ liệu giá vốn", exact=False).first).to_be_visible(timeout=10000)

    # 5. /store-settings (M03 payment accounts): 500 fail-loud, UNVERIFIED status, delete A promotes B & persists across F5
    page.goto(base + "/store-settings", wait_until="domcontentloaded")
    page.get_by_role("button", name="3. Tài Khoản Nhận Tiền").click()
    page.get_by_role("button", name="Thêm Tài Khoản Ngân Hàng").wait_for(timeout=10000)

    def fail_500(route):
        if route.request.method == "POST":
            route.fulfill(status=500, content_type="application/json", body=json.dumps({"success": False, "code": "SIMULATED_500"}))
        else:
            route.continue_()

    page.route("**/api/sync/store", fail_500)
    page.get_by_role("button", name="Thêm Tài Khoản Ngân Hàng").click()
    modal = page.locator("form").filter(has_text="Số Tài Khoản")
    modal.locator("input").nth(0).fill("999888777")
    modal.locator("input").nth(1).fill("NGUYEN VAN A")
    modal.locator("button[type='submit']").click()
    expect(page.locator("[role='alert']").first).to_be_visible(timeout=10000)
    accs_after_500 = page.evaluate("() => JSON.parse(localStorage.getItem('commerce_payment_accounts') || '[]')")
    assert not any(a.get("account_number") == "999888777" for a in accs_after_500), "500 must not save fake account in localStorage"
    page.unroute("**/api/sync/store", fail_500)

    # Add A (999888777) & B (888777666)
    modal.locator("button[type='submit']").click()
    modal.wait_for(state="hidden", timeout=10000)
    page.get_by_role("button", name="Thêm Tài Khoản Ngân Hàng").click()
    modal2 = page.locator("form").filter(has_text="Số Tài Khoản")
    modal2.locator("input").nth(0).fill("888777666")
    modal2.locator("input").nth(1).fill("NGUYEN VAN B")
    modal2.locator("button[type='submit']").click()
    modal2.wait_for(state="hidden", timeout=10000)

    accs = page.evaluate("() => JSON.parse(localStorage.getItem('commerce_payment_accounts') || '[]')")
    acc_a = next(a for a in accs if a["account_number"] == "999888777")
    acc_b = next(a for a in accs if a["account_number"] == "888777666")
    assert acc_a["verification_status"] == "UNVERIFIED" and acc_b["verification_status"] == "UNVERIFIED", f"Expected UNVERIFIED: {accs}"

    # Delete A -> B becomes default and survives reload
    card_a = page.locator("div").filter(has_text="999888777").filter(has=page.locator("button[title='Xóa tài khoản này']")).last
    card_a.locator("button[title='Xóa tài khoản này']").click()
    page.wait_for_timeout(800)
    page.reload(wait_until="domcontentloaded")
    page.get_by_role("button", name="3. Tài Khoản Nhận Tiền").click()
    expect(page.get_by_text("888777666", exact=False).first).to_be_visible(timeout=10000)
    assert "999888777" not in page.locator("body").inner_text(), "Deleted account A reappeared after reload"
    full_state = page.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    srv_accs = full_state.get("paymentAccounts", [])
    assert not any(a["account_number"] == "999888777" for a in srv_accs), "Deleted account A still on server"
    srv_b = next(a for a in srv_accs if a["account_number"] == "888777666")
    assert srv_b["is_default"] is True, f"Account B should be default on server: {srv_b}"

    # 6. /sell/offers bank modal: edit account number + holder + check default -> exactly 1 POST /api/sync/store -> F5 persists
    page.goto(base + "/sell/offers", wait_until="domcontentloaded")
    page.locator("button[title='Quản lý tài khoản ngân hàng và mã VietQR nhận tiền']").wait_for(timeout=10000)
    page.locator("button[title='Quản lý tài khoản ngân hàng và mã VietQR nhận tiền']").click()
    page.get_by_role("button", name="Thêm Tài Khoản Mới").wait_for(timeout=10000)
    page.get_by_role("button", name="Thêm Tài Khoản Mới").click()
    bank_form = page.locator("form").filter(has_text="Số tài khoản")
    bank_form.locator("input[type='text']").nth(0).fill("777666555")
    bank_form.locator("input[type='text']").nth(1).fill("NGUYEN VAN C")
    bank_form.locator("button[type='submit']").click()
    page.get_by_text("777666555", exact=False).first.wait_for(timeout=10000)

    # Now edit 777666555 -> 777666999 + NGUYEN VAN C UPDATED + check default -> count POST /api/sync/store
    card_c = page.locator("div").filter(has_text="777666555").filter(has=page.get_by_role("button", name="Sửa")).last
    card_c.get_by_role("button", name="Sửa").click()
    edit_form = page.locator("form").filter(has_text="Số tài khoản")
    edit_form.locator("input[type='text']").nth(0).fill("777666999")
    edit_form.locator("input[type='text']").nth(1).fill("NGUYEN VAN C UPDATED")
    default_cb = edit_form.locator("input[type='checkbox']").first
    if not default_cb.is_checked():
        default_cb.check()

    sync_posts = []
    page.on("request", lambda req: sync_posts.append(req.url) if "/api/sync/store" in req.url and req.method == "POST" else None)
    edit_form.locator("button[type='submit']").click()
    page.get_by_text("777666999", exact=False).first.wait_for(timeout=10000)
    page.wait_for_timeout(500)
    assert len(sync_posts) == 1, f"Expected exactly 1 POST /api/sync/store on edit+default, got {len(sync_posts)}: {sync_posts}"

    page.reload(wait_until="domcontentloaded")
    page.locator("button[title='Quản lý tài khoản ngân hàng và mã VietQR nhận tiền']").wait_for(timeout=10000)
    offer_state = page.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return {srv:await r.json(), localAccs:JSON.parse(localStorage.getItem('commerce_payment_accounts')||'[]'), localStore:JSON.parse(localStorage.getItem('commerce_store')||'null')}}")
    local_c = next(a for a in offer_state["localAccs"] if a["account_number"] == "777666999")
    assert local_c["account_name"] == "NGUYEN VAN C UPDATED" and local_c["is_default"] is True, f"Local updated C mismatch: {local_c}"
    assert offer_state["localStore"]["payment_settings"]["bank_account_no"] == "777666999"
    srv_c = next(a for a in offer_state["srv"]["paymentAccounts"] if a["account_number"] == "777666999")
    assert srv_c["account_name"] == "NGUYEN VAN C UPDATED" and srv_c["is_default"] is True, f"Server updated C mismatch: {srv_c}"
    assert offer_state["srv"]["store"]["payment_settings"]["bank_account_no"] == "777666999"

    print("PASS batch3 browser flow: /settings real members & disabled invite, /settings/billing calendar month & unmeasured storage, /buy/requests empty attachments, /finance cost_price=0 vs undeclared/SERVICE warning, /store-settings UNVERIFIED + 500 fail-loud + delete A promotes B, /sell/offers single-POST edit+default persists across F5.")
    page.close()
    browser.close()
