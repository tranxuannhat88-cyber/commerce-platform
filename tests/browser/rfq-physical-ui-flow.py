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
    buyer_ctx = browser.new_context()
    buyer = buyer_ctx.new_page()
    buyer.goto(base + "/local-qa", wait_until="networkidle")
    buyer.get_by_role("button", name="Mở phiên guest").click()
    buyer.get_by_role("status").wait_for()
    buyer.goto(base + "/buy/requests", wait_until="domcontentloaded")
    buyer.get_by_role("button", name="+ Đăng Yêu Cầu Mới (RFQ)").click()
    title = "Browser RFQ physical mapping"
    buyer.locator("form input[required]").first.fill(title)
    buyer.locator("form input[placeholder='Tên chi tiết / vật tư']").first.fill("Browser Physical Part")
    buyer.locator("form input[placeholder='Số lượng']").first.fill("1")
    buyer.locator("form input[placeholder='ĐVT']").first.fill("cái")
    with buyer.expect_response(lambda r: "/api/rfq/requests" in r.url and r.request.method == "POST") as request_response:
        buyer.get_by_role("button", name="Đăng Yêu Cầu & Lấy Link Báo Giá").click()
    assert request_response.value.status == 201, f"RFQ request UI failed: {request_response.value.status} {request_response.value.text()}"
    request = request_response.value.json()["request"]

    seller_ctx = browser.new_context()
    seller = seller_ctx.new_page()
    seller.goto(base + "/local-qa", wait_until="networkidle")
    seller.locator("#seller-bootstrap").fill(secret)
    seller.get_by_role("button", name="Mở phiên seller").click()
    seller.get_by_role("status").wait_for()
    before = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return {status:r.status,body:await r.json()}}")
    product = next(row for row in before["body"]["products"] if row["name"] == "Browser Physical Part" and row["inventory_tracking"] is True)
    stock_before = next(row for row in before["body"]["inventory"] if row["offer_id"] == product["id"])
    seller.goto(f"{base}/r/{request['request_number']}/quote", wait_until="domcontentloaded")
    seller.locator("form input[required]").nth(0).fill("Local QA seller")
    seller.locator("form input[required]").nth(1).fill("0900000000")
    seller.locator("form input[type=number][required]").fill("1000")
    selects = seller.locator("form select")
    selects.nth(0).select_option("PRODUCT")
    selects.nth(1).select_option(product["id"])
    with seller.expect_response(lambda r: "/api/rfq/quotations" in r.url and r.request.method == "POST") as quote_response:
        seller.get_by_role("button", name="GỬI BÁO GIÁ CHO BÊN MUA").click()
    assert quote_response.value.status == 201, f"physical quotation UI failed: {quote_response.value.status} {quote_response.value.text()}"
    quotation = quote_response.value.json()["quotation"]
    assert quotation["items"][0]["offer_type"] == "PRODUCT" and quotation["items"][0]["product_id"] == product["id"]

    buyer.goto(base + "/buy/quotations", wait_until="domcontentloaded")
    accept = buyer.get_by_role("button", name="Chấp nhận").first
    accept.wait_for(timeout=15000)
    with buyer.expect_response(lambda r: "/api/rfq/quotations/accept" in r.url and r.request.method == "POST") as accepted_response:
        accept.click()
    accepted = accepted_response.value
    assert accepted.status == 201, f"physical RFQ accept UI failed: {accepted.status} {accepted.text()}"
    order = accepted.json()["order"]
    assert order["order_status"] == "NEW" and order["has_physical_items"] is True
    after = seller.evaluate("async()=>{const r=await fetch('/api/sync/full-state');return {status:r.status,body:await r.json()}}")
    stock_after = next(row for row in after["body"]["inventory"] if row["offer_id"] == product["id"])
    assert stock_after["on_hand"] == stock_before["on_hand"] and stock_after["reserved"] == stock_before["reserved"] + 1 and stock_after["available"] == stock_before["available"] - 1
    assert next(row for row in after["body"]["orders"] if row["id"] == order["id"])["order_status"] == "NEW"
    buyer.reload(wait_until="domcontentloaded")
    order_read = buyer.evaluate("async(n)=>{const r=await fetch('/api/orders/lookup?order_number='+encodeURIComponent(n));return {status:r.status,body:await r.json()}}", order["order_number"])
    assert order_read["status"] == 200 and order_read["body"]["order"]["id"] == order["id"]
    print(f"PASS browser RFQ physical flow: request {request['request_number']} -> seller explicitly maps PRODUCT to canonical {product['id']} -> buyer accepts as NEW; seller on_hand unchanged and reserved increases 1; buyer scoped order read survives reload.")
    buyer.close(); seller.close(); browser.close()
