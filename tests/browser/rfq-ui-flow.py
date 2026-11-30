import os
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
env = {}
for line in (ROOT / ".env.local").read_text(encoding="utf-8").splitlines():
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        env[key] = value
secret = env["HINEX_LOCAL_SELLER_BOOTSTRAP_SECRET"]
base = "http://127.0.0.1:3000"

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe", args=["--no-sandbox"])
    buyer = browser.new_context()
    buyer_page = buyer.new_page()
    buyer_page.goto(base + "/local-qa", wait_until="networkidle")
    buyer_page.get_by_role("button", name="Mở phiên guest").click()
    buyer_page.get_by_role("status").wait_for()
    buyer_page.goto(base + "/buy/requests", wait_until="domcontentloaded")
    buyer_page.get_by_role("button", name="+ Đăng Yêu Cầu Mới (RFQ)").click()
    buyer_page.locator("form input[required]").first.fill("Browser RFQ service flow")
    buyer_page.locator("form input[placeholder='Tên chi tiết / vật tư']").first.fill("Bảo trì thiết bị test")
    with buyer_page.expect_response(lambda r: "/api/rfq/requests" in r.url and r.request.method == "POST") as created_response:
        buyer_page.get_by_role("button", name="Đăng Yêu Cầu & Lấy Link Báo Giá").click()
    created = created_response.value
    assert created.status == 201, f"RFQ create UI failed: {created.status}"
    request = created.json()["request"]

    seller = browser.new_context()
    seller_page = seller.new_page()
    seller_page.goto(base + "/local-qa", wait_until="networkidle")
    seller_page.locator("#seller-bootstrap").fill(secret)
    seller_page.get_by_role("button", name="Mở phiên seller").click()
    seller_page.get_by_role("status").wait_for()
    seller_page.goto(f"{base}/r/{request['request_number']}/quote", wait_until="domcontentloaded")
    seller_page.locator("form input[required]").nth(0).fill("Local QA seller")
    seller_page.locator("form input[required]").nth(1).fill("0900000000")
    seller_page.locator("form input[type=number][required]").fill("250")
    seller_page.locator("form select").first.select_option("SERVICE")
    with seller_page.expect_response(lambda r: "/api/rfq/quotations" in r.url and r.request.method == "POST") as quote_response:
        seller_page.get_by_role("button", name="GỬI BÁO GIÁ CHO BÊN MUA").click()
    assert quote_response.value.status == 201, f"RFQ quote UI failed: {quote_response.value.status}"

    buyer_page.goto(base + "/buy/quotations", wait_until="domcontentloaded")
    accept = buyer_page.get_by_role("button", name="Chấp nhận").first
    accept.wait_for(timeout=15000)
    with buyer_page.expect_response(lambda r: "/api/rfq/quotations/accept" in r.url and r.request.method == "POST") as accepted_response:
        accept.click()
    accepted = accepted_response.value
    assert accepted.status == 201, f"RFQ accept UI failed: {accepted.status}"
    order = accepted.json()["order"]
    assert order["order_status"] == "NEW" and not order["has_physical_items"]
    buyer_page.reload(wait_until="domcontentloaded")
    guest_read = buyer_page.evaluate("async (n) => { const r = await fetch('/api/orders/lookup?order_number=' + encodeURIComponent(n)); return { status: r.status, body: await r.json() }; }", order["order_number"])
    assert guest_read["status"] == 200 and guest_read["body"]["order"]["id"] == order["id"], "buyer order ownership/read after reload failed"
    print("PASS browser RFQ UI: buyer creates request, seller local session submits explicitly classified service quote, buyer accepts to NEW, scoped order reads after reload")
    seller.close()
    buyer.close()
    browser.close()
