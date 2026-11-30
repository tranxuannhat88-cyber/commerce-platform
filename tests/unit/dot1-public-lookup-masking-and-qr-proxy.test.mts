import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { classifyRoute, runMiddleware } from "../../middleware.ts";
import { MemoryAuthStore } from "../../lib/server/auth-store.ts";
import {
  getAuthenticatedSession,
  logoutSession,
  registerUser,
} from "../../lib/server/auth-service.ts";
import {
  VALID_ORDER_STATUSES,
  evaluatePaymentQrAccess,
  evaluatePublicMediaAccess,
  generatePublicAccessToken,
  maskCustomerName,
  maskPhone,
  maskShippingAddress,
  serializeOrderLookupSummary,
  serializeOrderTokenLevel2,
  verifyPublicAccessToken,
  type PublicMediaAssetRecord,
} from "../../lib/server/public-order-serializer.ts";
import type { Order } from "../../types/index.ts";

function makeSampleOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "ord_internal_secret_id",
    organization_id: "org_secret_actor",
    store_id: "store_secret_id",
    order_number: "ORD-20261120-0042",
    source_type: "STOREFRONT",
    customer_id: "cust_secret_id",
    customer_name: "Nguyễn Văn A",
    customer_phone: "0901234567",
    shipping_address: {
      street: "123 Đường Bí Mật",
      ward: "Phường Bến Nghé",
      district: "Quận 1",
      province: "TP. Hồ Chí Minh",
      full_address: "123 Đường Bí Mật, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
    },
    has_physical_items: true,
    order_status: "PREPARING",
    payment_status: "UNPAID",
    subtotal: 300000,
    discount_amount: 0,
    shipping_fee: 25000,
    total_amount: 325000,
    notes: "Ghi chú tự do chứa SĐT 0909998888",
    internal_notes: "Ghi chú nội bộ của shop",
    payment_snapshot: {
      method_type: "BANK_TRANSFER",
      method_name: "Chuyển khoản ngân hàng",
      payment_status: "UNPAID",
      bank_account_snapshot: {
        bank_bin: "970436",
        bank_name: "Vietcombank",
        bank_short_name: "Vietcombank",
        account_number: "1012345678",
        account_name: "NGUYEN VAN SHOP",
      },
    },
    items: [
      {
        id: "oi_1",
        order_id: "ord_internal_secret_id",
        offer_type: "PRODUCT",
        item_name: "Cà phê rang xay 500g",
        variant_name: "Pha phin",
        unit_price: 150000,
        cost_price: 90000,
        quantity: 2,
        total_price: 300000,
      },
    ],
    metadata: {
      payment_account_id: "pacc_secret_id",
      public_access_token: "raw_legacy_should_never_leak",
      private_attachment_url: "hinex-private/secret.pdf",
    },
    created_at: "2026-11-20T03:15:00.000Z",
    updated_at: "2026-11-20T04:00:00.000Z",
    ...overrides,
  };
}

test("serializeOrderTokenLevel2 & serializeOrderLookupSummary match Mục E and strip all internal IDs/notes/PII", () => {
  const order = makeSampleOrder();

  const level2 = serializeOrderTokenLevel2(order, {
    is_active: true,
    is_replacement: false,
    bank_name: "Vietcombank",
    account_number: "1012345678",
    account_holder: "NGUYEN VAN SHOP",
    transfer_content: "ORD-20261120-0042",
  });

  assert.equal(level2.access_level, "TOKEN_LEVEL_2");
  assert.equal(level2.order_number, "ORD-20261120-0042");
  assert.ok(VALID_ORDER_STATUSES.includes(level2.order_status));
  assert.equal(level2.customer.name, "Nguyễn Văn A");
  assert.equal(level2.customer.phone_masked, "090***4567");
  assert.equal(level2.customer.shipping_address_masked, "Quận 1, TP. Hồ Chí Minh");
  assert.equal(level2.items.length, 1);
  assert.equal(level2.pricing.total_amount, 325000);
  assert.ok(level2.payment.active_instruction);
  assert.equal(
    level2.payment.active_instruction?.qr_image_url,
    "/api/orders/ORD-20261120-0042/payment-qr"
  );

  const level2Json = JSON.stringify(level2);
  for (const forbidden of [
    "ord_internal_secret_id",
    "org_secret_actor",
    "store_secret_id",
    "cust_secret_id",
    "pacc_secret_id",
    "raw_legacy_should_never_leak",
    "0901234567",
    "123 Đường Bí Mật",
    "Ghi chú tự do",
    "Ghi chú nội bộ",
    "secret.pdf",
  ]) {
    assert.equal(level2Json.includes(forbidden), false, `TOKEN_LEVEL_2 leaked: ${forbidden}`);
  }

  // Inactive instruction must hide active_instruction
  const level2Inactive = serializeOrderTokenLevel2(order, {
    is_active: false,
    bank_name: "Vietcombank",
    account_number: "1012345678",
    account_holder: "NGUYEN VAN SHOP",
  });
  assert.equal(level2Inactive.payment.active_instruction, null);

  const summary = serializeOrderLookupSummary(order);
  assert.equal(summary.access_level, "LOOKUP_SUMMARY");
  assert.equal(summary.customer.name_masked, "Nguyễn V** A");
  assert.equal(summary.customer.phone_masked, "090***4567");
  assert.equal(summary.customer.shipping_address_masked, "Quận 1, TP. Hồ Chí Minh");
  assert.equal("items" in summary, false);
  assert.equal("payment" in summary, false);

  const summaryJson = JSON.stringify(summary);
  assert.equal(summaryJson.includes("Nguyễn Văn A"), false);
  assert.equal(summaryJson.includes("1012345678"), false);
});

test("safe masking never falls back to raw values on short, malformed, or unstructured inputs", () => {
  assert.equal(maskCustomerName("An"), "A***");
  assert.equal(maskCustomerName(""), "***");
  assert.equal(maskCustomerName("Trần Bình"), "Trần B***");

  assert.equal(maskPhone("12345"), "***45");
  assert.equal(maskPhone("12"), "***");
  assert.equal(maskPhone("abc"), "***");

  assert.equal(maskShippingAddress({ full_address: "123 Lê Lợi" }), "Đã ẩn địa chỉ chi tiết");
  assert.equal(
    maskShippingAddress({ full_address: "123 Lê Lợi, Hà Nội" }),
    "Đã ẩn địa chỉ chi tiết"
  );
  assert.equal(
    maskShippingAddress({ full_address: "123 Lê Lợi, Phường 1, Quận 3, TP. HCM" }),
    "Quận 3, TP. HCM"
  );
  assert.equal(maskShippingAddress(undefined), "Đã ẩn địa chỉ chi tiết");
});

test("token rotation immediately invalidates old token and QR proxy enforces token + active account", () => {
  const first = generatePublicAccessToken();
  const second = generatePublicAccessToken();

  const order = makeSampleOrder({
    metadata: {
      public_access_token_hash: first.tokenHash,
    },
  });

  // First token works
  assert.equal(verifyPublicAccessToken(first.token, first.tokenHash), true);
  assert.equal(
    evaluatePaymentQrAccess({
      order,
      providedToken: first.token,
      paymentAccount: { verification_status: "UNVERIFIED" },
    }).allowed,
    true
  );

  // Rotate to second token -> first token immediately rejected
  order.metadata = { payment_account_id: "pacc_secret_id", public_access_token_hash: second.tokenHash };
  assert.equal(verifyPublicAccessToken(first.token, second.tokenHash), false);
  const oldTokenQr = evaluatePaymentQrAccess({
    order,
    providedToken: first.token,
    paymentAccount: { verification_status: "UNVERIFIED" },
  });
  assert.equal(oldTokenQr.allowed, false);
  assert.equal(oldTokenQr.status, 401);

  // No token (only knowing order_number/URL) -> 401
  const noTokenQr = evaluatePaymentQrAccess({
    order,
    providedToken: "",
    paymentAccount: { verification_status: "UNVERIFIED" },
  });
  assert.equal(noTokenQr.allowed, false);
  assert.equal(noTokenQr.status, 401);

  // Deactivated/suspended payment account blocks buyer QR download -> 403
  const suspendedQr = evaluatePaymentQrAccess({
    order,
    providedToken: second.token,
    paymentAccount: { verification_status: "SUSPENDED" },
  });
  assert.equal(suspendedQr.allowed, false);
  assert.equal(suspendedQr.status, 403);

  // Authenticated shop owner can still view historical QR
  const ownerQr = evaluatePaymentQrAccess({
    order,
    providedToken: "",
    isAuthorizedShopOwner: true,
    paymentAccount: { verification_status: "SUSPENDED" },
  });
  assert.equal(ownerQr.allowed, true);
});

test("public media endpoint allows PUBLIC_STOREFRONT and blocks PRIVATE_ORDER_QR / PRIVATE_INTERNAL", () => {
  const baseAsset: PublicMediaAssetRecord = {
    id: "asset_1",
    actor_id: "actor_1",
    store_id: "store_1",
    product_id: "prod_1",
    visibility: "PUBLIC_STOREFRONT",
    storage_bucket: "hinex-public",
    storage_path: "stores/store_1/prod_1.png",
    mime_type: "image/png",
    byte_size: 128,
    sha256_hex: "abc",
    status: "ACTIVE",
  };

  assert.equal(
    evaluatePublicMediaAccess(baseAsset, { storeIsActive: true, productStatus: "ACTIVE" }).allowed,
    true
  );

  const qrAsset: PublicMediaAssetRecord = {
    ...baseAsset,
    id: "asset_qr",
    visibility: "PRIVATE_ORDER_QR",
    storage_bucket: "hinex-private",
  };
  const qrCheck = evaluatePublicMediaAccess(qrAsset);
  assert.equal(qrCheck.allowed, false);
  assert.equal(qrCheck.status, 403);

  const internalAsset: PublicMediaAssetRecord = {
    ...baseAsset,
    id: "asset_internal",
    visibility: "PRIVATE_INTERNAL",
    storage_bucket: "hinex-private",
  };
  const internalCheck = evaluatePublicMediaAccess(internalAsset);
  assert.equal(internalCheck.allowed, false);
  assert.equal(internalCheck.status, 403);

  const hiddenProductCheck = evaluatePublicMediaAccess(baseAsset, {
    storeIsActive: true,
    productStatus: "HIDDEN",
  });
  assert.equal(hiddenProductCheck.allowed, false);
  assert.equal(hiddenProductCheck.status, 403);
});

test("Điểm 5 middleware: passes public/storefront media & order-token APIs through, rejects forged/revoked/expired cookies", async () => {
  assert.equal(classifyRoute("/api/media/public/asset_1"), "PUBLIC");
  assert.equal(classifyRoute("/api/orders/lookup"), "PUBLIC");
  assert.equal(classifyRoute("/api/orders/ORD-1/public"), "ORDER_TOKEN");
  assert.equal(classifyRoute("/api/orders/ORD-1/payment-qr"), "ORDER_TOKEN");
  assert.equal(classifyRoute("/api/sync/store"), "PROTECTED");
  assert.equal(classifyRoute("/sell/orders"), "PROTECTED");

  const authStore = new MemoryAuthStore();
  const { rawSessionToken } = await registerUser(
    { phone: "0988777666", password: "Password123!", full_name: "Shop Owner" },
    { ip: "127.0.0.1" },
    authStore
  );

  const verifyWithMemoryStore = async (req: NextRequest): Promise<boolean> => {
    const cookieVal = req.cookies.get("hinex_auth_session")?.value;
    if (!cookieVal) return false;
    const auth = await getAuthenticatedSession(cookieVal, authStore);
    return Boolean(auth);
  };

  // 1. Unauthenticated buyer can reach order-token APIs and public storefront media
  const publicOrderRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/orders/ORD-1/public?token=abc"),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(publicOrderRes.status, 200);
  assert.equal(publicOrderRes.headers.get("x-middleware-next"), "1");

  const qrProxyRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/orders/ORD-1/payment-qr?token=abc"),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(qrProxyRes.status, 200);
  assert.equal(qrProxyRes.headers.get("x-middleware-next"), "1");

  const mediaPublicRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/media/public/asset_1"),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(mediaPublicRes.status, 200);
  assert.equal(mediaPublicRes.headers.get("x-middleware-next"), "1");

  // 2. Forged cookie is rejected on protected API (401) and dashboard page (307 -> /login)
  const forgedApiRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/sync/store", {
      headers: { cookie: "hinex_auth_session=forged-nonexistent-token" },
    }),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(forgedApiRes.status, 401);

  const forgedPageRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/sell/orders", {
      headers: { cookie: "hinex_auth_session=forged-nonexistent-token" },
    }),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(forgedPageRes.status, 307);
  assert.match(forgedPageRes.headers.get("location") || "", /\/login\?next=%2Fsell%2Forders/);

  // 3. Valid session passes protected API & page
  const validApiRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/sync/store", {
      headers: { cookie: `hinex_auth_session=${encodeURIComponent(rawSessionToken)}` },
    }),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(validApiRes.status, 200);
  assert.equal(validApiRes.headers.get("x-middleware-next"), "1");

  // 4. Revoked session (after logout) is immediately rejected by middleware
  await logoutSession(rawSessionToken, authStore);
  const revokedApiRes = await runMiddleware(
    new NextRequest("http://127.0.0.1:3000/api/sync/store", {
      headers: { cookie: `hinex_auth_session=${encodeURIComponent(rawSessionToken)}` },
    }),
    { verifyAuthSession: verifyWithMemoryStore }
  );
  assert.equal(revokedApiRes.status, 401);
});
