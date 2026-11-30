import test from "node:test";
import assert from "node:assert/strict";
import { computeFinancialMetrics } from "../../lib/finance/financial-metrics.ts";
import { createOfferOrder } from "../../lib/server/order-commands.ts";
import type { Expense, Order } from "../../types/index.ts";

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: "ord_default",
    organization_id: "org_1",
    order_number: "ORD-1",
    source_type: "OFFER_CHECKOUT",
    customer_name: "Khach",
    customer_phone: "0900000000",
    has_physical_items: true,
    order_status: "NEW",
    subtotal: 100000,
    discount_amount: 0,
    shipping_fee: 0,
    total_amount: 100000,
    created_at: "2026-11-18T00:00:00.000Z",
    updated_at: "2026-11-18T00:00:00.000Z",
    ...overrides,
  };
}

test("cancelled paid order keeps cash received, does not reduce or negate receivable, and records reconciliation", () => {
  const orders: Order[] = [
    // Active unpaid order: 200k receivable
    makeOrder({
      id: "ord_unpaid",
      order_status: "CONFIRMED",
      payment_status: "UNPAID",
      total_amount: 200000,
      items: [
        {
          id: "it_1",
          order_id: "ord_unpaid",
          product_name: "SP A",
          quantity: 2,
          unit_price: 100000,
          cost_price: 60000,
          subtotal: 200000,
        },
      ],
    }),
    // Active paid order: 150k sales + cash received, 0 receivable
    makeOrder({
      id: "ord_paid",
      order_status: "COMPLETED",
      payment_status: "PAID",
      payment: {
        id: "pay_1",
        order_id: "ord_paid",
        payment_method: "VIETQR",
        payment_status: "PAID",
        amount: 150000,
        created_at: "2026-11-18T00:00:00.000Z",
        updated_at: "2026-11-18T00:00:00.000Z",
      },
      total_amount: 150000,
      items: [
        {
          id: "it_2",
          order_id: "ord_paid",
          product_name: "SP B",
          quantity: 1,
          unit_price: 150000,
          cost_price: 80000,
          subtotal: 150000,
        },
      ],
    }),
    // Cancelled paid order: 500k must remain in totalCashReceived, NOT in totalSales, NOT reduce totalReceivable
    makeOrder({
      id: "ord_cancelled_paid",
      order_status: "CANCELLED",
      payment_status: "PAID",
      total_amount: 500000,
      items: [
        {
          id: "it_3",
          order_id: "ord_cancelled_paid",
          product_name: "SP C",
          quantity: 5,
          unit_price: 100000,
          cost_price: 50000,
          subtotal: 500000,
        },
      ],
    }),
    // Cancelled unpaid order: 300k must not affect sales, cash, receivable, or reconciliation
    makeOrder({
      id: "ord_cancelled_unpaid",
      order_status: "CANCELLED",
      payment_status: "UNPAID",
      total_amount: 300000,
    }),
  ];

  const expenses: Expense[] = [
    {
      id: "exp_1",
      organization_id: "org_1",
      category: "MARKETING",
      amount: 50000,
      paid_at: "2026-11-18T00:00:00.000Z",
      description: "Quang cao",
      created_at: "2026-11-18T00:00:00.000Z",
    },
  ];

  const metrics = computeFinancialMetrics(orders, expenses);

  assert.equal(metrics.totalSales, 350000);
  assert.equal(metrics.totalCashReceived, 650000);
  assert.equal(metrics.totalReceivable, 200000);
  assert.equal(metrics.reconciliationAmount, 500000);
  assert.equal(metrics.reconciliationOrdersCount, 1);
  assert.equal(metrics.totalCOGS, 200000); // 2*60k + 1*80k
  assert.equal(metrics.grossProfit, 150000);
  assert.equal(metrics.totalOperatingExpenses, 50000);
  assert.equal(metrics.estimatedNetProfit, 100000);
  assert.equal(metrics.ordersCount, 4);
  assert.equal(metrics.averageOrderValue, 350000 / 4);
});

test("only cancelled paid orders produces 0 totalReceivable (never negative)", () => {
  const orders: Order[] = [
    makeOrder({
      id: "ord_cancel_paid_only",
      order_status: "CANCELLED",
      payment: {
        id: "pay_2",
        order_id: "ord_cancel_paid_only",
        payment_method: "VIETQR",
        payment_status: "PAID",
        amount: 250000,
        created_at: "2026-11-18T00:00:00.000Z",
        updated_at: "2026-11-18T00:00:00.000Z",
      },
      total_amount: 250000,
    }),
  ];

  const metrics = computeFinancialMetrics(orders, []);
  assert.equal(metrics.totalSales, 0);
  assert.equal(metrics.totalCashReceived, 250000);
  assert.equal(metrics.totalReceivable, 0);
  assert.equal(metrics.reconciliationAmount, 250000);
  assert.equal(metrics.reconciliationOrdersCount, 1);
});

test("computeFinancialMetrics distinguishes declared cost_price=0 from undeclared cost_price", () => {
  const declaredZeroOrder = makeOrder({
    id: "ord_declared_zero",
    order_status: "COMPLETED",
    total_amount: 100000,
    items: [
      {
        id: "it_zero",
        order_id: "ord_declared_zero",
        product_name: "SP 0d",
        quantity: 1,
        unit_price: 100000,
        cost_price: 0,
        cost_price_declared: true,
        subtotal: 100000,
      },
    ],
  });
  const m1 = computeFinancialMetrics([declaredZeroOrder], []);
  assert.equal(m1.totalCOGS, 0);
  assert.equal(m1.hasUndeclaredCost, false);
  assert.equal(m1.missingCostOrdersCount, 0);
  assert.equal(m1.undeclaredCostLinesCount, 0);

  const undeclaredOrder = makeOrder({
    id: "ord_undeclared",
    order_status: "COMPLETED",
    total_amount: 100000,
    items: [
      {
        id: "it_missing",
        order_id: "ord_undeclared",
        product_name: "SP No Cost",
        quantity: 1,
        unit_price: 100000,
        cost_price: 0,
        cost_price_declared: false,
        subtotal: 100000,
      },
    ],
  });
  const m2 = computeFinancialMetrics([declaredZeroOrder, undeclaredOrder], []);
  assert.equal(m2.hasUndeclaredCost, true);
  assert.equal(m2.missingCostOrdersCount, 1);
  assert.equal(m2.undeclaredCostLinesCount, 1);
});

test("createOfferOrder ignores stale offer.cost_price (0.5 fallback) and captures cost_price_declared from canonical product", () => {
  const baseDb = {
    stores: [
      {
        id: "store_1",
        organization_id: "org_1",
        owner_actor_id: "seller_1",
        store_name: "Test Store",
        slug: "test-store",
        is_active: true,
        payment_settings: { enabled_methods: ["COD"] },
        shipping_settings: { method_type: "DELIVERY", fee_rule_type: "FREE", base_fee: 0 },
      },
    ],
    products: [
      {
        id: "prod_zero_cost",
        organization_id: "org_1",
        store_id: "store_1",
        name: "SP Zero Cost",
        price: 100000,
        cost_price: 0,
        inventory_tracking: false,
        product_status: "ACTIVE",
        stock_quantity: 10,
      },
      {
        id: "prod_no_cost",
        organization_id: "org_1",
        store_id: "store_1",
        name: "SP Undeclared Cost",
        price: 100000,
        // cost_price undefined!
        inventory_tracking: false,
        product_status: "ACTIVE",
        stock_quantity: 10,
      },
    ],
    offers: [
      {
        id: "offer_zero",
        store_id: "store_1",
        offer_type: "PRODUCT",
        product_id: "prod_zero_cost",
        inventory_tracking: false,
        status: "ACTIVE",
        name: "Offer Zero",
        price: 100000,
        cost_price: 50000, // stale 0.5 value on offer!
      },
      {
        id: "offer_undeclared",
        store_id: "store_1",
        offer_type: "PRODUCT",
        product_id: "prod_no_cost",
        inventory_tracking: false,
        status: "ACTIVE",
        name: "Offer Undeclared",
        price: 100000,
        cost_price: 50000, // stale 0.5 value on offer!
      },
    ],
    orders: [],
    idempotency_records: [],
  };

  const guest = { role: "guest" as const, scope_id: "guest_1", actor_id: "guest_1" };
  const ordZero = createOfferOrder(baseDb as any, guest, {
    store_id: "store_1",
    items: [{ offer_id: "offer_zero", quantity: 1 }],
    customer_name: "Khach",
    customer_phone: "0900000001",
    shipping_address: { full_address: "123 Test St" },
    fulfillment_method_type: "DELIVERY",
    payment_method: "COD",
    client_operation_id: "op_zero_cost",
  });
  assert.equal(ordZero.items?.[0].cost_price, 0);
  assert.equal(ordZero.items?.[0].cost_price_declared, true);

  const ordUndeclared = createOfferOrder(baseDb as any, guest, {
    store_id: "store_1",
    items: [{ offer_id: "offer_undeclared", quantity: 1 }],
    customer_name: "Khach",
    customer_phone: "0900000002",
    shipping_address: { full_address: "123 Test St" },
    fulfillment_method_type: "DELIVERY",
    payment_method: "COD",
    client_operation_id: "op_undeclared_cost",
  });
  assert.equal(ordUndeclared.items?.[0].cost_price, 0);
  assert.equal(ordUndeclared.items?.[0].cost_price_declared, false);

  // SERVICE / DIGITAL_PRODUCT orders have no declared cost_price -> cost_price_declared: false -> hasUndeclaredCost: true
  const svcOffer = {
    id: "offer_svc",
    store_id: "store_1",
    offer_type: "SERVICE",
    status: "ACTIVE",
    name: "Dich vu lap dat",
    price: 200000,
  };
  baseDb.offers.push(svcOffer as any);
  const ordSvc = createOfferOrder(baseDb as any, guest, {
    store_id: "store_1",
    items: [{ offer_id: "offer_svc", quantity: 1 }],
    customer_name: "Khach Svc",
    customer_phone: "0900000003",
    fulfillment_method_type: "ON_SITE_SERVICE",
    payment_method: "COD",
    client_operation_id: "op_svc_cost",
  });
  assert.equal(ordSvc.items?.[0].cost_price, 0);
  assert.equal(ordSvc.items?.[0].cost_price_declared, false);
  const svcMetrics = computeFinancialMetrics([ordSvc], []);
  assert.equal(svcMetrics.hasUndeclaredCost, true);
  assert.equal(svcMetrics.missingCostOrdersCount, 1);
});
