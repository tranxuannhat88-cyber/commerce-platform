import test from "node:test";
import assert from "node:assert/strict";
import { computeBillingUsageMetrics } from "../../lib/billing/usage-calculator.ts";

test("computeBillingUsageMetrics counts active_products from canonical products (CD-07E), filters tx to month+scope, and returns null storage when unmeasured", () => {
  const refDate = new Date(2026, 10, 18, 12, 0, 0); // 2026-11-18 local

  const result = computeBillingUsageMetrics({
    referenceDate: refDate,
    isPersonal: false,
    organizationId: "org_1",
    storeId: "store_1",
    orders: [
      // Previous month -> excluded even on annual subscription
      { organization_id: "org_1", store_id: "store_1", order_status: "COMPLETED", created_at: "2026-10-15T10:00:00.000Z" },
      // Different store -> excluded
      { organization_id: "org_2", store_id: "store_2", order_status: "CONFIRMED", created_at: "2026-11-10T10:00:00.000Z" },
      // CANCELLED / NEW -> excluded
      { organization_id: "org_1", store_id: "store_1", order_status: "CANCELLED", created_at: "2026-11-10T10:00:00.000Z" },
      { organization_id: "org_1", store_id: "store_1", order_status: "NEW", created_at: "2026-11-10T10:00:00.000Z" },
      // Included: CONFIRMED, PREPARING, DELIVERING, COMPLETED in Nov 2026 for store_1
      { organization_id: "org_1", store_id: "store_1", order_status: "CONFIRMED", created_at: "2026-11-01T10:00:00.000Z" },
      { organization_id: "org_1", store_id: "store_1", order_status: "PREPARING", created_at: "2026-11-05T10:00:00.000Z" },
      { organization_id: "org_1", store_id: "store_1", order_status: "DELIVERING", created_at: "2026-11-12T10:00:00.000Z" },
      { organization_id: "org_1", store_id: "store_1", order_status: "COMPLETED", created_at: "2026-11-18T10:00:00.000Z" },
    ],
    offers: [
      // CD-07E: offers must NEVER inflate active_products count
      { organization_id: "org_1", store_id: "store_1", status: "ACTIVE" },
      { organization_id: "org_1", store_id: "store_1", status: "ACTIVE" },
      { organization_id: "org_1", store_id: "store_1", status: "DRAFT" },
    ],
    products: [
      // Active & legacy undefined product_status -> counted
      { organization_id: "org_1", store_id: "store_1", product_status: "ACTIVE" },
      { organization_id: "org_1", store_id: "store_1" },
      // Null / DRAFT / HIDDEN / DISCONTINUED / foreign store -> excluded
      { organization_id: "org_1", store_id: "store_1", product_status: null },
      { organization_id: "org_1", store_id: "store_1", product_status: "DRAFT" },
      { organization_id: "org_1", store_id: "store_1", product_status: "HIDDEN" },
      { organization_id: "org_1", store_id: "store_1", product_status: "DISCONTINUED" },
      { organization_id: "org_2", store_id: "store_2", product_status: "ACTIVE" },
    ],
    organizationMembers: [
      { organization_id: "org_1" },
      { organization_id: "org_1" },
      { organization_id: "org_2" },
    ],
  });

  assert.equal(result.transactionsUsed, 4);
  assert.equal(result.productsUsed, 2);
  assert.equal(result.teamMembersCount, 2);
  assert.equal(result.storageBytesUsed, null);
  assert.equal(result.periodRangeLabel, "01/11 – 30/11");
  assert.match(result.periodSummaryLabel, /Tháng 11\/2026/);
  assert.match(result.periodSummaryLabel, /01\/11 – 30\/11/);
});

test("computeBillingUsageMetrics sets teamMembersCount = 1 in personal context", () => {
  const result = computeBillingUsageMetrics({
    referenceDate: new Date(2026, 10, 18),
    isPersonal: true,
    organizationId: "org_1",
    storeId: "store_1",
    orders: [],
    products: [],
    organizationMembers: [{ organization_id: "org_1" }, { organization_id: "org_1" }],
  });
  assert.equal(result.teamMembersCount, 1);
  assert.equal(result.storageBytesUsed, null);
});
