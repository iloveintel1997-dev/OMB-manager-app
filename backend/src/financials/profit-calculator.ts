import { Cents, costTimesQty, sumCents } from '../common/money';
import { NormalizedLine } from '../woocommerce/order-mapper';

/**
 * Management-accounting formulas (documented in documentation/financial-methodology.md).
 *
 *   Net Product Revenue = Σ line totals (already after coupon discounts, excl. tax)
 *                         + negative fee lines (points/loyalty discounts)
 *                         − product refunds
 *   COGS                = Σ (quantity × applicable unit cost) over stock lines
 *   Gross Profit        = Net Product Revenue − COGS
 *
 * Taxes are never part of revenue or profit. Shipping/delivery fees are reported separately
 * as "Delivery revenue" and added at operating-profit level.
 */
export const PROFIT_METHOD = 'v1-line-total-excl-tax';

export interface CostLookup {
  /** Returns the unit cost (string decimal) effective at `at`, and the cost-history row id. */
  (wcProductId: number, wcVariationId: number, at: Date): { unitCost: string; costRowId: number } | null;
}

export interface OrderProfitInput {
  lines: NormalizedLine[];
  feeTotal: Cents;
  shippingTotal: Cents;
  taxTotal: Cents;
  refundTotal: Cents;
  orderDate: Date;
}

export interface OrderProfitResult {
  productSales: Cents;
  discounts: Cents;
  netProductRevenue: Cents;
  shippingRevenue: Cents;
  taxCollected: Cents;
  refunds: Cents;
  cogs: Cents;
  grossProfit: Cents;
  missingCostLines: number;
  costBasis: { wcLineItemId: number; unitCost: string | null; costRowId: number | null; quantity: number }[];
  method: string;
}

export function calculateOrderProfit(input: OrderProfitInput, lookup: CostLookup): OrderProfitResult {
  const productSales = sumCents(input.lines.map((l) => l.subtotal));
  const lineTotals = sumCents(input.lines.map((l) => l.total));
  const negativeFees = Math.min(0, input.feeTotal); // loyalty point redemptions are negative fees
  const discounts = productSales - lineTotals - negativeFees;
  const netProductRevenue = lineTotals + negativeFees - input.refundTotal;

  let cogs = 0;
  let missing = 0;
  const costBasis: OrderProfitResult['costBasis'] = [];
  for (const line of input.lines) {
    if (!line.isStockLine || line.quantity <= 0) continue;
    const c = lookup(line.wcProductId, line.wcVariationId, input.orderDate);
    if (!c) {
      missing++;
      costBasis.push({ wcLineItemId: line.wcLineItemId, unitCost: null, costRowId: null, quantity: line.quantity });
      continue;
    }
    cogs += costTimesQty(c.unitCost, line.quantity);
    costBasis.push({ wcLineItemId: line.wcLineItemId, unitCost: c.unitCost, costRowId: c.costRowId, quantity: line.quantity });
  }

  return {
    productSales,
    discounts,
    netProductRevenue,
    shippingRevenue: input.shippingTotal,
    taxCollected: input.taxTotal,
    refunds: input.refundTotal,
    cogs,
    grossProfit: netProductRevenue - cogs,
    missingCostLines: missing,
    costBasis,
    method: PROFIT_METHOD,
  };
}

export interface PeriodTotals {
  netProductRevenue: Cents;
  cogs: Cents;
  deliveryRevenue: Cents;
  otherOperatingRevenue: Cents;
  operatingExpenses: Cents;
  additionalExpenses: Cents;
}

export function periodProfit(t: PeriodTotals) {
  const grossProfit = t.netProductRevenue - t.cogs;
  const operatingProfit = grossProfit + t.deliveryRevenue + t.otherOperatingRevenue - t.operatingExpenses;
  const netProfit = operatingProfit - t.additionalExpenses;
  return { grossProfit, operatingProfit, netProfit };
}
