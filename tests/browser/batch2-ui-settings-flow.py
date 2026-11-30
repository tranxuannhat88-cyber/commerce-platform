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

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        args=["--no-sandbox"],
    )
    seller_ctx = browser.new_context()
    seller = seller_ctx.new_page()
    seller.on("pageerror", lambda err: print("PAGEERROR:", err))
    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for()

    # 1. F12 (/sell/offers): clicking "+ Thêm phiên bản" once adds exactly 1 variant row
    seller.goto(base + "/sell/offers", wait_until="domcontentloaded")
    seller.get_by_role("button", name="+ Tạo Offer Mới").click()
    seller.locator("#var-toggle-0").wait_for(timeout=10000)
    seller.locator("#var-toggle-0").check()
    before_count = seller.locator("input[placeholder='Tên phiên bản']").count()
    seller.get_by_role("button", name="+ Thêm phiên bản").click()
    after_count = seller.locator("input[placeholder='Tên phiên bản']").count()
    assert after_count == before_count + 1, f"F12: expected {before_count + 1} variant rows, got {after_count}"
    seller.get_by_role("button", name="Hủy").first.click()

    # 2. F05 (/store/public-settings): 500 keeps draft across polling -> slow locks fieldset -> 200 saves -> F5 persists
    seller.goto(base + "/store/public-settings", wait_until="domcontentloaded")
    warranty_box = seller.locator("label", has_text="Chính Sách Bảo Hành & Bảo Trì").locator("..").locator("textarea")
    warranty_box.wait_for(timeout=10000)
    warranty_box.fill("Bao hanh 36 thang F05")
    save_btn = seller.locator("form button[type='submit']")

    def fail_public_500(route):
        route.fulfill(status=500, content_type="application/json", body=json.dumps({"success": False, "code": "FORCED_F05_500"}))

    seller.route("**/api/sync/store", fail_public_500)
    save_btn.click()
    seller.locator("[role='alert']").first.wait_for(timeout=10000)
    assert "Đã lưu cài đặt thành công" not in seller.locator("body").inner_text(), "F05: false success on 500"
    seller.wait_for_timeout(3500)
    assert warranty_box.input_value() == "Bao hanh 36 thang F05", "F05: polling overwrote dirty textarea"
    assert not warranty_box.is_disabled(), "F05: textarea stayed disabled after 500"
    seller.unroute("**/api/sync/store", fail_public_500)

    held_f05 = []

    def hold_f05(route):
        if route.request.method == "POST":
            held_f05.append(route)
        else:
            route.continue_()

    seller.route("**/api/sync/store", hold_f05)
    save_btn.click()
    deadline = time.monotonic() + 10
    while len(held_f05) < 1 and time.monotonic() < deadline:
        seller.wait_for_timeout(50)
    assert len(held_f05) == 1, f"F05: expected 1 held request, got {len(held_f05)}"
    assert save_btn.is_disabled() and warranty_box.is_disabled(), "F05: fieldset did not lock during slow save"
    seller.evaluate("() => { document.querySelector('form button[type=submit]')?.click(); document.querySelector('form')?.requestSubmit(); }")
    seller.wait_for_timeout(200)
    assert len(held_f05) == 1, "F05: double submit sent extra request"
    resp = held_f05[0].fetch(timeout=20000)
    held_f05[0].fulfill(response=resp)
    seller.unroute("**/api/sync/store", hold_f05)
    seller.get_by_text("Đã lưu cài đặt thành công!", exact=False).first.wait_for(timeout=10000)
    seller.reload(wait_until="domcontentloaded")
    warranty_after = seller.locator("label", has_text="Chính Sách Bảo Hành & Bảo Trì").locator("..").locator("textarea")
    warranty_after.wait_for(timeout=10000)
    expect(warranty_after).to_have_value("Bao hanh 36 thang F05", timeout=10000)

    # 3. F11 (/my-store): select Minimal template + color #FF0000 + hide About -> 500 keeps draft -> slow locks -> 200 -> F5 persists
    seller.goto(base + "/my-store", wait_until="domcontentloaded")
    seller.get_by_role("button", name="Đổi mẫu").wait_for(timeout=10000)
    seller.get_by_role("button", name="Đổi mẫu").click()
    seller.get_by_role("button", name="Áp Dụng").first.click()

    color_input = seller.locator("input[type='color']").first
    color_input.fill("#ff0000")
    about_toggle = seller.locator("label", has_text="Section Giới thiệu").locator("button")
    about_toggle.click()

    # While unsaved template/color/section draft exists, save logo directly and verify draft + "Có thay đổi chưa lưu" survive polling (>3.5s)
    expect(seller.get_by_text("Có thay đổi chưa lưu", exact=False).first).to_be_visible(timeout=5000)
    seller.locator("div.group\\/logo").first.click()
    seller.get_by_text("LOGO CỬA HÀNG", exact=False).wait_for(timeout=5000)
    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00"
        b"\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    seller.locator("input[type='file'][accept*='image']").first.set_input_files(
        {"name": "logo.png", "mimeType": "image/png", "buffer": tiny_png}
    )
    seller.get_by_text("LOGO CỬA HÀNG", exact=False).wait_for(state="hidden", timeout=10000)
    seller.wait_for_timeout(3600)
    expect(seller.get_by_text("Có thay đổi chưa lưu", exact=False).first).to_be_visible(timeout=5000)
    assert color_input.input_value().lower() == "#ff0000", f"F11: direct logo save wiped draft color: {color_input.input_value()}"

    save_panel_btn = seller.get_by_role("button", name="Lưu thay đổi")
    seller.route("**/api/sync/store", fail_public_500)
    save_panel_btn.click()
    seller.locator("[role='alert']").first.wait_for(timeout=10000)
    seller.wait_for_timeout(3500)
    assert color_input.input_value().lower() == "#ff0000", f"F11: polling overwrote custom color: {color_input.input_value()}"
    seller.unroute("**/api/sync/store", fail_public_500)

    held_f11 = []

    def hold_f11(route):
        if route.request.method == "POST":
            held_f11.append(route)
        else:
            route.continue_()

    seller.route("**/api/sync/store", hold_f11)
    save_panel_btn.click()
    deadline = time.monotonic() + 10
    while len(held_f11) < 1 and time.monotonic() < deadline:
        seller.wait_for_timeout(50)
    assert len(held_f11) == 1, f"F11: expected 1 held request, got {len(held_f11)}"
    saving_panel_btn = seller.get_by_role("button", name="Đang lưu...")
    assert saving_panel_btn.is_disabled() and color_input.is_disabled(), "F11: panel fieldset did not lock during slow save"
    resp11 = held_f11[0].fetch(timeout=20000)
    held_f11[0].fulfill(response=resp11)
    seller.unroute("**/api/sync/store", hold_f11)
    seller.get_by_text("Đã lưu thay đổi giao diện", exact=False).wait_for(timeout=10000)

    seller.reload(wait_until="domcontentloaded")
    seller.locator("input[type='color']").first.wait_for(timeout=10000)
    reloaded_color_input = seller.locator("input[type='color']").first
    reloaded_about_switch = seller.locator("label", has_text="Section Giới thiệu").locator("button")
    expect(seller.get_by_text("Minimal", exact=False).first).to_be_visible(timeout=10000)
    expect(reloaded_color_input).to_have_value("#ff0000", timeout=10000)
    expect(reloaded_about_switch).to_have_attribute("aria-checked", "false", timeout=10000)
    state_f11 = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return await r.json()}")
    assert state_f11["store"]["active_template_id"] == "tpl_free_minimal", f"F11: template lost on reload: {state_f11['store'].get('active_template_id')}"
    assert (state_f11["store"].get("customization") or {}).get("brand_color", "").lower() == "#ff0000", "F11: #FF0000 lost on reload"
    assert (state_f11["store"].get("customization") or {}).get("visible_sections", {}).get("about") is False, "F11: visible_sections.about=false lost on reload"

    # 4. F13 (/billing/checkout & /settings/billing): confirm PRO + Add-on A -> Cancel auto-renew + F5 -> Add-on B -> F5 -> verify cancel_at_period_end & both A & B + replay A
    seller.evaluate("""() => {
      localStorage.setItem('commerce_user', JSON.stringify({ id: 'usr_local', full_name: 'Local Seller', primary_phone: '0900000000' }));
    }""")
    seller.goto(base + "/billing/checkout?plan=PRO&addon=TX_100", wait_until="domcontentloaded")
    seller.wait_for_timeout(800)
    seller.get_by_role("button", name="TIẾP TỤC THANH TOÁN VIETQR").wait_for(timeout=10000)
    seller.get_by_role("button", name="TIẾP TỤC THANH TOÁN VIETQR").click()
    webhook_btn = seller.get_by_role("button", name=re.compile("MÔ PHỎNG WEBHOOK THANH TOÁN"))
    webhook_btn.wait_for(timeout=10000)
    webhook_btn.evaluate("el => el.click()")
    try:
        seller.get_by_role("heading", name="Thanh Toán Thành Công!").wait_for(timeout=15000)
    except Exception:
        print("DEBUG_BODY_AFTER_WEBHOOK:", seller.locator("body").inner_text()[:500])
        raise

    snap_after_a = seller.evaluate("""() => {
      const orders = JSON.parse(localStorage.getItem('commerce_billing_orders') || '[]');
      const invs = JSON.parse(localStorage.getItem('commerce_billing_invoices') || '[]');
      const orderA = orders.find(o => (o.addons || o.addon_selections || []).some(a => a.addon_code === 'TX_100')) || orders[0];
      const invA = invs.find(i => i.billing_order_id === orderA?.id);
      return { orderAId: orderA?.id, issuedAtA: invA?.issued_at, paidAtA: orderA?.paid_at };
    }""")
    assert snap_after_a["orderAId"] and snap_after_a["issuedAtA"], f"F13: missing orderA/invoiceA snapshot: {snap_after_a}"

    # Cancel auto-renew on /settings/billing and verify it persists across reload
    seller.goto(base + "/settings/billing", wait_until="domcontentloaded")
    cancel_btn = seller.get_by_role("button", name="Hủy Tự Động Gia Hạn")
    cancel_btn.wait_for(timeout=10000)
    cancel_btn.click()
    confirm_cancel_btn = seller.get_by_role("button", name="Xác Nhận Hủy")
    confirm_cancel_btn.wait_for(timeout=5000)
    confirm_cancel_btn.click()
    expect(seller.get_by_role("button", name="Tiếp Tục Gia Hạn")).to_be_visible(timeout=10000)
    seller.reload(wait_until="domcontentloaded")
    expect(seller.get_by_role("button", name="Tiếp Tục Gia Hạn")).to_be_visible(timeout=10000)

    seller.goto(base + "/billing/checkout?plan=FREE&addon=PROD_100", wait_until="domcontentloaded")
    seller.wait_for_timeout(800)
    seller.get_by_role("button", name="TIẾP TỤC THANH TOÁN VIETQR").wait_for(timeout=10000)
    seller.get_by_role("button", name="TIẾP TỤC THANH TOÁN VIETQR").click()
    webhook_btn2 = seller.get_by_role("button", name=re.compile("MÔ PHỎNG WEBHOOK THANH TOÁN"))
    webhook_btn2.wait_for(timeout=10000)
    webhook_btn2.evaluate("el => el.click()")
    try:
        seller.get_by_role("heading", name="Thanh Toán Thành Công!").wait_for(timeout=15000)
    except Exception:
        print("DEBUG_BODY_AFTER_WEBHOOK:", seller.locator("body").inner_text()[:500])
        raise

    seller.goto(base + "/settings/billing", wait_until="domcontentloaded")
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_text("Đã Thanh Toán", exact=False).first.wait_for(timeout=10000)
    expect(seller.get_by_role("button", name="Tiếp Tục Gia Hạn")).to_be_visible(timeout=10000)
    billing_check = seller.evaluate("""(orderAId) => {
      const sub = JSON.parse(localStorage.getItem('commerce_subscription') || 'null');
      const subsList = JSON.parse(localStorage.getItem('commerce_subscriptions_list') || '[]');
      const matchingInList = subsList.find(s => s.actor_id === sub?.actor_id);
      const orders = JSON.parse(localStorage.getItem('commerce_billing_orders') || '[]');
      const invs = JSON.parse(localStorage.getItem('commerce_billing_invoices') || '[]');
      const orderA = orders.find(o => o.id === orderAId);
      const invsA = invs.filter(i => i.billing_order_id === orderAId);
      return {
        planCode: sub?.plan_code,
        cancelActive: sub?.cancel_at_period_end,
        cancelInList: matchingInList?.cancel_at_period_end,
        addonCodes: (sub?.items || []).filter(i => i.item_type === 'ADDON').map(i => i.addon_code),
        invoiceCount: invs.length,
        invsACount: invsA.length,
        issuedAtAAfter: invsA[0]?.issued_at,
        paidAtAAfter: orderA?.paid_at,
        paidBadgesCount: document.body.innerText.split('Đã Thanh Toán').length - 1,
      };
    }""", snap_after_a["orderAId"])
    assert billing_check["planCode"] == "PRO", f"F13: base plan overwritten: {billing_check}"
    assert billing_check["cancelActive"] is True and billing_check["cancelInList"] is True, f"F13: cancel_at_period_end lost after Add-on B: {billing_check}"
    assert "TX_100" in billing_check["addonCodes"] and "PROD_100" in billing_check["addonCodes"], f"F13: missing addons after reload: {billing_check}"
    assert billing_check["invoiceCount"] >= 2, f"F13: expected >= 2 invoices, got {billing_check}"
    assert billing_check["invsACount"] == 1, f"F13: duplicate invoice for orderA: {billing_check}"
    assert billing_check["issuedAtAAfter"] == snap_after_a["issuedAtA"], f"F13: issued_at of A changed: {billing_check}"
    assert billing_check["paidAtAAfter"] == snap_after_a["paidAtA"], f"F13: paid_at of A changed: {billing_check}"

    # Replay Add-on A via real UI (/billing/checkout?orderId=<orderAId>) after B & F5
    seller.goto(f"{base}/billing/checkout?orderId={snap_after_a['orderAId']}", wait_until="domcontentloaded")
    replay_btn = seller.get_by_role("button", name=re.compile("MÔ PHỎNG WEBHOOK THANH TOÁN"))
    replay_btn.wait_for(timeout=10000)
    replay_btn.evaluate("el => el.click()")
    seller.get_by_role("heading", name="Thanh Toán Thành Công!").wait_for(timeout=15000)
    seller.goto(base + "/settings/billing", wait_until="domcontentloaded")
    seller.reload(wait_until="domcontentloaded")
    seller.get_by_text("Đã Thanh Toán", exact=False).first.wait_for(timeout=10000)
    replay_check = seller.evaluate("""(orderAId) => {
      const sub = JSON.parse(localStorage.getItem('commerce_subscription') || 'null');
      const orders = JSON.parse(localStorage.getItem('commerce_billing_orders') || '[]');
      const invs = JSON.parse(localStorage.getItem('commerce_billing_invoices') || '[]');
      const orderA = orders.find(o => o.id === orderAId);
      const invsA = invs.filter(i => i.billing_order_id === orderAId);
      return {
        addonCodes: (sub?.items || []).filter(i => i.item_type === 'ADDON').map(i => i.addon_code),
        invsACount: invsA.length,
        issuedAtAAfter: invsA[0]?.issued_at,
        paidAtAAfter: orderA?.paid_at,
      };
    }""", snap_after_a["orderAId"])
    assert "TX_100" in replay_check["addonCodes"] and "PROD_100" in replay_check["addonCodes"], f"F13 replay: missing addons: {replay_check}"
    assert replay_check["invsACount"] == 1, f"F13 replay: duplicate invoice for orderA: {replay_check}"
    assert replay_check["issuedAtAAfter"] == snap_after_a["issuedAtA"], f"F13 replay: issued_at of A changed: {replay_check}"
    assert replay_check["paidAtAAfter"] == snap_after_a["paidAtA"], f"F13 replay: paid_at of A changed: {replay_check}"

    print("PASS batch2 browser flow: F12 single variant add, F05 public-settings fail-loud/slow-lock/reload, F11 my-store direct logo+draft survival+unified save & reload, F13 addon A + addon B + UI replay A preserved across reload.")
    seller.close()
    browser.close()
