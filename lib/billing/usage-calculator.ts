export interface ComputeBillingUsageInput {
  orders: Array<{
    organization_id?: string;
    store_id?: string;
    order_status?: string;
    created_at?: string;
  }>;
  offers?: Array<{
    organization_id?: string;
    store_id?: string;
    status?: string;
  }>;
  products: Array<{
    organization_id?: string;
    store_id?: string;
    product_status?: unknown;
  }>;
  organizationMembers: Array<{
    organization_id?: string;
  }>;
  organizationId?: string;
  storeId?: string;
  isPersonal: boolean;
  actualStorageBytes?: number | null;
  referenceDate?: Date;
}

export interface BillingUsageMetricsResult {
  transactionsUsed: number;
  productsUsed: number;
  teamMembersCount: number;
  storageBytesUsed: number | null;
  periodMonthLabel: string;
  periodRangeLabel: string;
  periodSummaryLabel: string;
}

const COUNTABLE_TX_STATUSES = new Set([
  "CONFIRMED",
  "PREPARING",
  "DELIVERING",
  "COMPLETED",
]);

function matchesActiveScope(
  record: { store_id?: string; organization_id?: string },
  storeId?: string,
  organizationId?: string
): boolean {
  if (storeId && record.store_id) {
    return record.store_id === storeId;
  }
  if (organizationId && record.organization_id) {
    return record.organization_id === organizationId;
  }
  if (!storeId && !organizationId) {
    return true;
  }
  return false;
}

/**
 * Compute billing usage metrics scoped to the active store/organization and current calendar month.
 * Display-only reference: never used to block orders or auto-charge overages.
 */
export function computeBillingUsageMetrics(
  input: ComputeBillingUsageInput
): BillingUsageMetricsResult {
  const now = input.referenceDate || new Date();
  const year = now.getFullYear();
  const month = now.getMonth();

  const monthStartMs = new Date(year, month, 1, 0, 0, 0, 0).getTime();
  const monthEndMs = new Date(year, month + 1, 0, 23, 59, 59, 999).getTime();
  const lastDay = new Date(year, month + 1, 0).getDate();
  const mm = String(month + 1).padStart(2, "0");
  const dd = String(lastDay).padStart(2, "0");

  const periodMonthLabel = `${mm}/${year}`;
  const periodRangeLabel = `01/${mm} – ${dd}/${mm}`;
  const periodSummaryLabel = `Kỳ thống kê: Tháng ${periodMonthLabel} (${periodRangeLabel} — Tháng lịch, chỉ hiển thị tham khảo)`;

  const transactionsUsed = (input.orders || []).filter((o) => {
    if (!matchesActiveScope(o, input.storeId, input.organizationId)) return false;
    if (!COUNTABLE_TX_STATUSES.has(o.order_status || "")) return false;
    const createdMs = Date.parse(o.created_at || "");
    if (!Number.isFinite(createdMs)) return false;
    return createdMs >= monthStartMs && createdMs <= monthEndMs;
  }).length;

  // CD-07E: Count active_products from canonical products table (NOT offers).
  // Legacy products without product_status (undefined) count as ACTIVE; explicit null or invalid/non-ACTIVE values do NOT count.
  const productsUsed = (input.products || []).filter((product) => {
    if (!matchesActiveScope(product, input.storeId, input.organizationId)) return false;
    return product.product_status === "ACTIVE" || product.product_status === undefined;
  }).length;

  const teamMembersCount = input.isPersonal
    ? 1
    : (input.organizationMembers || []).filter(
        (m) => !input.organizationId || m.organization_id === input.organizationId
      ).length;

  const storageBytesUsed =
    typeof input.actualStorageBytes === "number" && Number.isFinite(input.actualStorageBytes)
      ? input.actualStorageBytes
      : null;

  return {
    transactionsUsed,
    productsUsed,
    teamMembersCount,
    storageBytesUsed,
    periodMonthLabel,
    periodRangeLabel,
    periodSummaryLabel,
  };
}
