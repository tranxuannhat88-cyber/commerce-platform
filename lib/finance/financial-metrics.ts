import type { Expense, Order } from "@/types";

export interface FinancialMetrics {
  totalSales: number;
  totalCashReceived: number;
  totalReceivable: number;
  reconciliationAmount: number;
  reconciliationOrdersCount: number;
  totalCOGS: number;
  grossProfit: number;
  totalOperatingExpenses: number;
  estimatedNetProfit: number;
  ordersCount: number;
  averageOrderValue: number;
  missingCostOrdersCount: number;
  undeclaredCostLinesCount: number;
  hasUndeclaredCost: boolean;
}

function isOrderPaid(order: Order): boolean {
  return order.payment?.payment_status === "PAID" || order.payment_status === "PAID";
}

export function computeFinancialMetrics(orders: Order[], expenses: Expense[]): FinancialMetrics {
  let totalSales = 0;
  let totalCashReceived = 0;
  let totalReceivable = 0;
  let reconciliationAmount = 0;
  let reconciliationOrdersCount = 0;
  let totalCOGS = 0;
  let missingCostOrdersCount = 0;
  let undeclaredCostLinesCount = 0;

  for (const order of orders) {
    const paid = isOrderPaid(order);
    const isCancelled = order.order_status === "CANCELLED";

    if (paid) {
      totalCashReceived += order.total_amount;
    }

    if (isCancelled) {
      if (paid) {
        reconciliationAmount += order.total_amount;
        reconciliationOrdersCount += 1;
      }
      continue;
    }

    totalSales += order.total_amount;
    if (!paid) {
      totalReceivable += order.total_amount;
    }

    let orderMissingCost = false;
    const cogs =
      order.items?.reduce((itemAcc, it) => {
        if (it.cost_price_declared !== true) {
          undeclaredCostLinesCount += 1;
          orderMissingCost = true;
        }
        return itemAcc + (it.cost_price || 0) * it.quantity;
      }, 0) || 0;
    if (orderMissingCost) {
      missingCostOrdersCount += 1;
    }
    totalCOGS += cogs;
  }

  const grossProfit = totalSales - totalCOGS;
  const totalOperatingExpenses = expenses.reduce((acc, exp) => acc + exp.amount, 0);
  const estimatedNetProfit = grossProfit - totalOperatingExpenses;
  const ordersCount = orders.length;
  const averageOrderValue = ordersCount ? totalSales / ordersCount : 0;

  return {
    totalSales,
    totalCashReceived,
    totalReceivable,
    reconciliationAmount,
    reconciliationOrdersCount,
    totalCOGS,
    grossProfit,
    totalOperatingExpenses,
    estimatedNetProfit,
    ordersCount,
    averageOrderValue,
    missingCostOrdersCount,
    undeclaredCostLinesCount,
    hasUndeclaredCost: missingCostOrdersCount > 0,
  };
}
