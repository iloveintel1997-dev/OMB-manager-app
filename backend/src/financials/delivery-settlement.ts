import { Prisma } from '../generated/prisma/client';
import { fromCents, toCents } from '../common/money';
import { money } from '../woocommerce/order-mapper';
import { loadCostLookup } from './cost-resolver';
import { GRAM_SCALE } from '../inventory/stock-units';
import { calculateOrderProfit } from './profit-calculator';

type Tx = Prisma.TransactionClient;

/**
 * Freezes the order's profit snapshot when the delivery is completed, using the synchronized order lines and the
 * product cost effective on the order date. If a snapshot already exists (e.g. WooCommerce already marked the
 * order completed) it is left unchanged, so the figures are frozen exactly once.
 */
export async function freezeSnapshotFromCache(tx: Tx, orderId: number): Promise<boolean> {
  if (await tx.orderProfitSnapshot.findUnique({ where: { orderId } })) return false;
  const o = await tx.orderCache.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const lines = o.items.map((i) => ({
    wcLineItemId: i.wcLineItemId,
    wcProductId: i.wcProductId,
    wcVariationId: i.wcVariationId,
    name: i.name,
    quantity: i.quantity,
    subtotal: toCents(i.subtotal),
    total: toCents(i.total),
    totalTax: toCents(i.totalTax),
    isBundleContainer: i.isBundleContainer,
    parentLineItemId: i.parentLineItemId,
    isStockLine: !i.isBundleContainer,
    attributes: {},
  }));
  const keys = lines.filter((l) => l.isStockLine).map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId }));
  // Cost as of the hand-over (stock received after the order was placed still counts).
  const lookup = await loadCostLookup(tx, keys, new Date(Math.max(Date.now(), o.dateCreated.getTime())));
  const r = calculateOrderProfit(
    { lines, feeTotal: toCents(o.feeTotal), shippingTotal: toCents(o.shippingTotal), taxTotal: toCents(o.taxTotal), refundTotal: toCents(o.refundTotal), orderDate: o.dateCreated },
    (p, v) => lookup(p, v),
  );
  await tx.orderProfitSnapshot.create({
    data: {
      orderId,
      netProductRevenue: money(r.netProductRevenue),
      shippingRevenue: money(r.shippingRevenue),
      taxCollected: money(r.taxCollected),
      refunds: money(r.refunds),
      cogs: money(r.cogs),
      grossProfit: money(r.grossProfit),
      missingCostLines: r.missingCostLines,
      costBasis: r.costBasis,
      method: `${r.method}+delivered`,
    },
  });
  return true;
}

/** Owner view of one delivered order: money in, costs, profit after driver pay, and stock left per item. */
export async function deliverySettlement(tx: Tx, jobId: number) {
  const job = await tx.deliveryJob.findUniqueOrThrow({
    where: { id: jobId },
    include: { driver: { select: { id: true, name: true } }, zone: { select: { name: true } }, order: { include: { items: true, profitSnapshot: true, paymentRecon: true } } },
  });
  const o = job.order;
  const snap = o.profitSnapshot;
  const comp = await tx.driverCompensation.aggregate({ where: { deliveryJobId: jobId }, _sum: { amount: true } });
  const driverCost = toCents(comp._sum.amount ?? 0);
  const stockLines = o.items.filter((i) => !i.isBundleContainer);
  const inv = stockLines.length
    ? await tx.inventoryItem.findMany({ where: { OR: stockLines.map((i) => ({ wcProductId: i.wcProductId, wcVariationId: i.wcVariationId })) }, include: { pool: true } })
    : [];
  const gp = snap ? toCents(snap.grossProfit) : null;
  const shipping = snap ? toCents(snap.shippingRevenue) : toCents(o.shippingTotal);
  return {
    deliveryJobId: job.id,
    orderId: o.id,
    orderNumber: o.wcOrderNumber,
    status: job.status,
    deliveredAt: job.deliveredAt,
    driver: job.driver,
    zone: job.zone?.name ?? null,
    paymentMethod: o.paymentMethodTitle,
    payment: o.paymentRecon ? { status: o.paymentRecon.status, expected: o.paymentRecon.expectedAmount.toString(), received: o.paymentRecon.receivedAmount.toString() } : null,
    orderTotal: o.total.toString(),
    profit: snap
      ? {
          netProductRevenue: snap.netProductRevenue.toString(),
          deliveryRevenue: snap.shippingRevenue.toString(),
          taxCollected: snap.taxCollected.toString(),
          cogs: snap.cogs.toString(),
          grossProfit: snap.grossProfit.toString(),
          driverCost: fromCents(driverCost),
          /** Gross profit + delivery fee − driver pay recorded for this job (before shared operating expenses). */
          contribution: fromCents((gp ?? 0) + shipping - driverCost),
          missingCostLines: snap.missingCostLines,
          frozenAt: snap.snapshotAt,
        }
      : null,
    stock: stockLines.map((i) => {
      const own = inv.find((x) => x.wcProductId === i.wcProductId && x.wcVariationId === i.wcVariationId);
      // Weight variations draw from the product's gram pool: report what is left in the pool.
      const item = own?.pool && own.gramsPerUnit ? own.pool : own;
      const grams = item?.unit === 'GRAM';
      return {
        name: i.name,
        quantitySold: i.quantity,
        onHandNow: item ? (grams ? Math.floor(item.onHand / GRAM_SCALE) : item.onHand) : null,
        unit: grams ? 'g' : 'pcs',
        onHandGrams: grams && item ? (item.onHand / GRAM_SCALE).toFixed(1) : undefined,
        alert: item ? (item.onHand <= 0 ? 'OUT' : item.onHand <= item.lowStockThreshold ? 'LOW' : null) : 'NOT_TRACKED',
      };
    }),
  };
}
