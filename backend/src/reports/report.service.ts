import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Cents, costTimesQty, fromCents, toCents } from '../common/money';
import { periodProfit, PROFIT_METHOD } from '../financials/profit-calculator';
import { COMMITTED_STATUSES } from '../woocommerce/order-mapper';

export const REPORT_METHOD_TEXT = [
  `Method ${PROFIT_METHOD}. Orders are included by WooCommerce creation date when their status is processing, on-hold or completed.`,
  'Net product revenue = Σ line totals after coupon discounts (excluding tax) + negative fee lines (loyalty points) − refunds.',
  'COGS = Σ quantity × unit cost effective at the order date (frozen snapshot for completed orders; estimate for open orders). Lines without a recorded cost are counted in "missingCostLines" and contribute 0.',
  'Gross profit = net product revenue − COGS. Operating profit = gross profit + delivery revenue − operating expenses (expenses excluding PRODUCT_COST category, plus driver compensation).',
  'Net profit = operating profit − expenses in non-operating categories. Taxes collected are reported separately and never counted as revenue or profit.',
  'Cash received comes from payment reconciliation (confirmed e-Transfers / COD collections), not from WooCommerce order totals.',
  'This is operational management reporting, not a substitute for professional Canadian accounting or tax filings.',
];

export interface ReportDay {
  date: string;
  orders: number;
  productSales: string;
  netProductRevenue: string;
  grossProfit: string;
  expenses: string;
}

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async financialSummary(from: Date, to: Date, tzOffsetMinutes = 0) {
    const orders = await this.prisma.orderCache.findMany({
      where: { dateCreated: { gte: from, lt: to }, status: { in: [...COMMITTED_STATUSES] } },
      include: { items: true, profitSnapshot: true, paymentRecon: true },
    });
    const keys = [...new Map(orders.flatMap((o) => o.items.filter((i) => !i.isBundleContainer).map((i) => [`${i.wcProductId}:${i.wcVariationId}`, { wcProductId: i.wcProductId, wcVariationId: i.wcVariationId }]))).values()];
    const costs = keys.length ? await this.prisma.productCostHistory.findMany({ where: { OR: keys, effectiveFrom: { lte: to } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] }) : [];
    const costAt = (p: number, v: number, at: Date) => costs.find((c) => c.wcProductId === p && c.wcVariationId === v && c.effectiveFrom <= at);

    const dayKey = (d: Date) => new Date(d.getTime() + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
    const days = new Map<string, { orders: number; sales: Cents; npr: Cents; gp: Cents; exp: Cents }>();
    const bump = (k: string) => days.get(k) ?? days.set(k, { orders: 0, sales: 0, npr: 0, gp: 0, exp: 0 }).get(k)!;

    let productSales = 0, discounts = 0, refunds = 0, npr = 0, cogs = 0, delivery = 0, tax = 0, missing = 0, outstanding = 0;
    for (const o of orders) {
      const lineSubtotal = o.items.reduce((a, i) => a + toCents(i.subtotal), 0);
      const lineTotal = o.items.reduce((a, i) => a + toCents(i.total), 0);
      const negFees = Math.min(0, toCents(o.feeTotal));
      const r = toCents(o.refundTotal);
      const orderNpr = lineTotal + negFees - r;
      let orderCogs: Cents;
      if (o.profitSnapshot) {
        orderCogs = toCents(o.profitSnapshot.cogs);
        missing += o.profitSnapshot.missingCostLines;
      } else {
        orderCogs = 0;
        for (const i of o.items) {
          if (i.isBundleContainer) continue;
          const c = costAt(i.wcProductId, i.wcVariationId, o.dateCreated);
          if (c) orderCogs += costTimesQty(c.unitCost.toString(), i.quantity);
          else missing++;
        }
      }
      productSales += lineSubtotal;
      discounts += lineSubtotal - lineTotal - negFees;
      refunds += r;
      npr += orderNpr;
      cogs += orderCogs;
      delivery += toCents(o.shippingTotal);
      tax += toCents(o.taxTotal);
      if (o.paymentRecon && o.paymentRecon.status !== 'RECEIVED' && o.paymentRecon.status !== 'WRITTEN_OFF') outstanding += toCents(o.paymentRecon.expectedAmount) - toCents(o.paymentRecon.receivedAmount);
      const d = bump(dayKey(o.dateCreated));
      d.orders++;
      d.sales += lineSubtotal;
      d.npr += orderNpr;
      d.gp += orderNpr - orderCogs;
    }

    const expenses = await this.prisma.expense.findMany({ where: { voidedAt: null, expenseDate: { gte: from, lt: to } }, include: { category: true } });
    let opex = 0, nonOperating = 0;
    const byCategory = new Map<string, Cents>();
    for (const e of expenses) {
      if (e.category.code === 'PRODUCT_COST') continue; // already in COGS via cost history
      const c = toCents(e.amount);
      if (e.category.isOperating) opex += c;
      else nonOperating += c;
      byCategory.set(e.category.code, (byCategory.get(e.category.code) ?? 0) + c);
      bump(dayKey(e.expenseDate)).exp += c;
    }
    const comp = await this.prisma.driverCompensation.aggregate({ where: { periodDate: { gte: from, lt: to } }, _sum: { amount: true } });
    const driverComp = toCents(comp._sum.amount ?? 0);
    opex += driverComp;
    byCategory.set('DRIVER_COMPENSATION', (byCategory.get('DRIVER_COMPENSATION') ?? 0) + driverComp);

    const cash = await this.prisma.paymentReconciliation.aggregate({ where: { receivedAt: { gte: from, lt: to } }, _sum: { receivedAmount: true } });
    const p = periodProfit({ netProductRevenue: npr, cogs, deliveryRevenue: delivery, otherOperatingRevenue: 0, operatingExpenses: opex, additionalExpenses: nonOperating });

    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      orders: orders.length,
      productSales: fromCents(productSales),
      discounts: fromCents(discounts),
      refunds: fromCents(refunds),
      netProductRevenue: fromCents(npr),
      deliveryRevenue: fromCents(delivery),
      taxCollected: fromCents(tax),
      paymentProcessingFees: '0.00',
      cogs: fromCents(cogs),
      grossProfit: fromCents(p.grossProfit),
      operatingExpenses: fromCents(opex),
      operatingProfit: fromCents(p.operatingProfit),
      nonOperatingExpenses: fromCents(nonOperating),
      netProfit: fromCents(p.netProfit),
      cashReceived: fromCents(toCents(cash._sum.receivedAmount ?? 0)),
      outstandingPayments: fromCents(outstanding),
      missingCostLines: missing,
      expensesByCategory: Object.fromEntries([...byCategory].map(([k, v]) => [k, fromCents(v)])),
      daily: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({ date, orders: d.orders, productSales: fromCents(d.sales), netProductRevenue: fromCents(d.npr), grossProfit: fromCents(d.gp), expenses: fromCents(d.exp) })) as ReportDay[],
      method: REPORT_METHOD_TEXT,
    };
  }

  async operationalSummary(from: Date, to: Date) {
    const [byStatus, delivering, deliveredByDriver, lowStock, outOfStock] = await Promise.all([
      this.prisma.orderCache.groupBy({ by: ['status'], where: { dateCreated: { gte: from, lt: to } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.deliveryJob.count({ where: { status: { in: ['PICKED_UP', 'OUT_FOR_DELIVERY'] } } }),
      this.prisma.driverDeliveryHistory.groupBy({ by: ['driverId', 'outcome'], where: { completedAt: { gte: from, lt: to } }, _count: { _all: true }, _avg: { durationMin: true } }),
      this.prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM inventory_items i WHERE i.is_tracked = 1 AND i.on_hand > 0 AND i.on_hand <= i.low_stock_threshold AND EXISTS (SELECT 1 FROM inventory_movements m WHERE m.inventory_item_id = i.id)`,
      this.prisma.inventoryItem.count({ where: { isTracked: true, onHand: { lte: 0 }, movements: { some: {} } } }),
    ]);
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: [...new Set(deliveredByDriver.map((d) => d.driverId))] } }, select: { id: true, name: true } });
    const count = (s: string[]) => byStatus.filter((b) => s.includes(b.status)).reduce((a, b) => a + b._count._all, 0);
    return {
      ordersTotal: byStatus.reduce((a, b) => a + b._count._all, 0),
      pendingOrders: count(['pending', 'processing', 'on-hold']),
      completedOrders: count(['completed']),
      cancelledOrders: count(['cancelled', 'refunded', 'failed']),
      ordersBeingDelivered: delivering,
      lowStockItems: Number(lowStock[0]?.n ?? 0),
      outOfStockItems: outOfStock,
      driverPerformance: drivers.map((d) => {
        const rows = deliveredByDriver.filter((x) => x.driverId === d.id);
        const delivered = rows.find((r) => r.outcome === 'DELIVERED');
        return { driverId: d.id, name: d.name, delivered: delivered?._count._all ?? 0, failed: rows.find((r) => r.outcome === 'FAILED')?._count._all ?? 0, avgMinutes: delivered?._avg.durationMin ? Math.round(delivered._avg.durationMin) : null };
      }),
    };
  }

  /** What needs the owner now: unassigned deliveries, delivered orders still open on the website, failures. */
  async attention() {
    const [readyUnassigned, deliveredNotCompleted, failedDeliveries, uncounted] = await Promise.all([
      this.prisma.deliveryJob.count({ where: { status: 'READY', driverId: null } }),
      this.prisma.deliveryJob.count({ where: { status: 'DELIVERED', order: { status: { in: ['processing', 'on-hold', 'pending'] } } } }),
      this.prisma.deliveryJob.count({ where: { status: 'FAILED' } }),
      this.prisma.inventoryItem.count({ where: { isTracked: true, movements: { none: {} }, poolItemId: null } }),
    ]);
    return { readyUnassigned, deliveredNotCompleted, failedDeliveries, uncountedStockItems: uncounted };
  }

  /** Best sellers in the range (website orders that were not cancelled), by net revenue. */
  async topProducts(from: Date, to: Date, limit = 5) {
    const rows = await this.prisma.orderItemCache.groupBy({
      by: ['wcProductId'],
      where: { isBundleContainer: false, order: { dateCreated: { gte: from, lt: to }, status: { in: ['processing', 'on-hold', 'completed'] } } },
      _sum: { quantity: true, total: true },
      orderBy: { _sum: { total: 'desc' } },
      take: limit,
    });
    if (!rows.length) return [];
    const names = await this.prisma.productCache.findMany({ where: { wcProductId: { in: rows.map((r) => r.wcProductId) } }, select: { wcProductId: true, name: true, imageUrl: true } });
    return rows.map((r) => {
      const p = names.find((n) => n.wcProductId === r.wcProductId);
      return { wcProductId: r.wcProductId, name: p?.name ?? `#${r.wcProductId}`, imageUrl: p?.imageUrl ?? null, quantity: r._sum.quantity ?? 0, revenue: (r._sum.total ?? 0).toString() };
    });
  }

  /** Orders taken by text / WhatsApp / phone in the range (not part of the website figures). */
  async messageOrders(from: Date, to: Date) {
    const rows = await this.prisma.manualSale.findMany({ where: { status: 'ACTIVE', createdAt: { gte: from, lt: to } }, select: { total: true, costTotal: true } });
    const cents = (v: { toString(): string } | null) => (v == null ? 0 : Math.round(Number(v.toString()) * 100));
    const total = rows.reduce((a, r) => a + cents(r.total), 0);
    const known = rows.every((r) => r.costTotal != null);
    return { count: rows.length, total: fromCents(total), profit: known ? fromCents(total - rows.reduce((a, r) => a + cents(r.costTotal), 0)) : null };
  }

  async inventoryValue(): Promise<{ value: string; itemsWithoutCost: number }> {
    const items = await this.prisma.inventoryItem.findMany({ where: { onHand: { gt: 0 } } });
    if (!items.length) return { value: '0.00', itemsWithoutCost: 0 };
    const costs = await this.prisma.productCostHistory.findMany({ where: { OR: items.map((i) => ({ wcProductId: i.wcProductId, wcVariationId: i.wcVariationId })), effectiveFrom: { lte: new Date() } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    let total = 0, missing = 0;
    for (const i of items) {
      const c = costs.find((x) => x.wcProductId === i.wcProductId && x.wcVariationId === i.wcVariationId);
      // Weight pools count tenths of a gram and their cost is per gram.
      if (c) total += Math.round(costTimesQty(c.unitCost.toString(), i.onHand) / (i.unit === 'GRAM' ? 10 : 1));
      else missing++;
    }
    return { value: fromCents(total), itemsWithoutCost: missing };
  }
}
