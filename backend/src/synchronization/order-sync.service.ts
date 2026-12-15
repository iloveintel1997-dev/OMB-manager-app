import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { COMMITTED_STATUSES, money, NormalizedOrder, RELEASED_STATUSES } from '../woocommerce/order-mapper';
import { calculateOrderProfit } from '../financials/profit-calculator';
import { NotificationsService } from '../notifications/notifications.service';
import { refreshSuggestion } from '../deliveries/zones';

type Tx = Prisma.TransactionClient;

export type ApplyResult = 'created' | 'updated' | 'unchanged' | 'stale';

const ACTIVE_DELIVERY = ['READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] as const;

export function emailHash(email: string | null, wcOrderId: number): string {
  // Guests without email get a per-order pseudo identity so they are never merged.
  const basis = email ? email.trim().toLowerCase() : `guest-order:${wcOrderId}`;
  return createHash('sha256').update(basis).digest('hex');
}

/**
 * Applies a WooCommerce order (already validated + normalized) to the local cache.
 * Source-of-truth rules: WooCommerce owns status, totals, payment and line items;
 * Business Manager owns delivery jobs, internal notes, costs and the stock ledger.
 */
@Injectable()
export class OrderSyncService {
  private readonly log = new Logger(OrderSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryLedgerService,
    private readonly notifications: NotificationsService,
  ) {}

  async apply(n: NormalizedOrder): Promise<ApplyResult> {
    const outcome = await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.orderCache.findUnique({ where: { wcOrderId: n.wcOrderId } });
        if (existing && existing.dateModified > n.dateModified) return { result: 'stale' as const };
        if (existing && existing.rawHash === n.rawHash) return { result: 'unchanged' as const };

        const customer = await this.upsertCustomer(tx, n);
        const data = {
          wcOrderNumber: n.number,
          wcCustomerId: n.wcCustomerId,
          customerRefId: customer.id,
          status: n.status,
          currency: n.currency,
          pricesIncludeTax: n.pricesIncludeTax,
          subtotal: money(n.subtotal),
          discountTotal: money(n.discountTotal),
          shippingTotal: money(n.shippingTotal),
          feeTotal: money(n.feeTotal),
          taxTotal: money(n.taxTotal),
          refundTotal: money(n.refundTotal),
          total: money(n.total),
          paymentMethod: n.paymentMethod,
          paymentMethodTitle: n.paymentMethodTitle,
          datePaid: n.datePaid,
          dateCreated: n.dateCreated,
          dateModified: n.dateModified,
          dateCompleted: n.dateCompleted,
          customerName: n.customerName.slice(0, 160),
          customerPhone: n.customerPhone?.slice(0, 40) ?? null,
          customerEmail: n.customerEmail?.slice(0, 191) ?? null,
          deliveryAddress: n.deliveryAddress,
          customerNote: n.customerNote || null,
          shippingMethod: n.shippingMethod,
          couponCodes: n.couponCodes,
          rawHash: n.rawHash,
          syncedAt: new Date(),
        };
        const order = existing
          ? await tx.orderCache.update({ where: { id: existing.id }, data })
          : await tx.orderCache.create({ data: { wcOrderId: n.wcOrderId, ...data } });

        await tx.orderItemCache.deleteMany({ where: { orderId: order.id } });
        await tx.orderItemCache.createMany({
          data: n.lines.map((l) => ({
            orderId: order.id,
            wcLineItemId: l.wcLineItemId,
            wcProductId: l.wcProductId,
            wcVariationId: l.wcVariationId,
            name: l.name,
            quantity: l.quantity,
            subtotal: money(l.subtotal),
            total: money(l.total),
            totalTax: money(l.totalTax),
            isBundleContainer: l.isBundleContainer,
            parentLineItemId: l.parentLineItemId,
            attributes: l.attributes,
          })),
        });

        const statusChanged = !existing || existing.status !== n.status;
        if (statusChanged) {
          await tx.orderStatusHistory.create({ data: { orderId: order.id, fromStatus: existing?.status ?? null, toStatus: n.status, source: 'WOOCOMMERCE' } });
        }

        await this.syncDelivery(tx, order.id, n.status);
        await this.syncPaymentRecon(tx, order.id, n);
        await this.syncInventory(tx, order.id, n);
        await this.syncProfitSnapshot(tx, order.id, n, statusChanged && n.status === 'completed');
        await this.refreshCustomerStats(tx, customer.id);

        return { result: existing ? ('updated' as const) : ('created' as const), orderId: order.id, statusChanged, previous: existing?.status ?? null };
      },
      { timeout: 20000 },
    );

    if (outcome.result === 'created') {
      // Lock-screen safe: order number, zone and driver first name only (no customer data or amounts).
      const job = await this.prisma.deliveryJob.findUnique({ where: { orderId: outcome.orderId }, include: { zone: { select: { name: true } }, suggestedDriver: { select: { name: true } } } });
      const hint = !job ? '' : job.suggestedDriver ? ` · ${job.zone?.name} · suggested: ${job.suggestedDriver.name.split(' ')[0]}` : job.zone ? ` · ${job.zone.name} · no driver in zone` : ' · zone unknown';
      await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'order.new', `New order #${n.number}${hint}`, `order.new:${n.wcOrderId}`);
    } else if (outcome.result === 'updated' && outcome.statusChanged && n.status === 'cancelled') {
      await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'order.cancelled', `Order #${n.number} cancelled`, `order.cancelled:${n.wcOrderId}`);
      const job = await this.prisma.deliveryJob.findUnique({ where: { orderId: outcome.orderId }, include: { driver: true } });
      if (job?.driver?.userId) await this.notifications.notifyUser(job.driver.userId, 'delivery.cancelled', `Delivery #${n.number} cancelled`, `delivery.cancelled:${job.id}`);
    }
    return outcome.result;
  }

  private async upsertCustomer(tx: Tx, n: NormalizedOrder) {
    const hash = emailHash(n.customerEmail, n.wcOrderId);
    if (n.wcCustomerId) {
      const byWc = await tx.customerReferenceRecord.findUnique({ where: { wcCustomerId: n.wcCustomerId } });
      if (byWc) return tx.customerReferenceRecord.update({ where: { id: byWc.id }, data: { displayName: n.customerName || byWc.displayName, syncedAt: new Date() } });
    }
    return tx.customerReferenceRecord.upsert({
      where: { emailHash: hash },
      create: { emailHash: hash, wcCustomerId: n.wcCustomerId, displayName: n.customerName || null },
      update: { displayName: n.customerName || undefined, wcCustomerId: n.wcCustomerId ?? undefined, syncedAt: new Date() },
    });
  }

  private async refreshCustomerStats(tx: Tx, customerId: number) {
    const agg = await tx.orderCache.aggregate({
      where: { customerRefId: customerId, status: { in: [...COMMITTED_STATUSES] } },
      _count: { _all: true },
      _sum: { total: true },
      _min: { dateCreated: true },
      _max: { dateCreated: true },
    });
    await tx.customerReferenceRecord.update({
      where: { id: customerId },
      data: { orderCount: agg._count._all, totalSpent: agg._sum.total ?? 0, firstOrderAt: agg._min.dateCreated, lastOrderAt: agg._max.dateCreated },
    });
  }

  /** Business Manager owns delivery jobs. WooCommerce status only creates or cancels them. */
  private async syncDelivery(tx: Tx, orderId: number, status: string) {
    const job = await tx.deliveryJob.findUnique({ where: { orderId } });
    if (!job && (status === 'processing' || status === 'on-hold')) {
      const created = await tx.deliveryJob.create({ data: { orderId, status: 'READY', events: { create: { toStatus: 'READY', occurredAt: new Date(), note: `Created from WooCommerce status ${status}` } } } });
      await refreshSuggestion(tx, created.id);
      return;
    }
    // Address may change while the job waits for a driver: keep the suggestion current.
    if (job && job.status === 'READY' && job.driverId == null) await refreshSuggestion(tx, job.id);
    if (job && RELEASED_STATUSES.has(status) && (ACTIVE_DELIVERY as readonly string[]).includes(job.status)) {
      await tx.deliveryJob.update({ where: { id: job.id }, data: { status: 'CANCELLED', version: { increment: 1 } } });
      await tx.deliveryEvent.create({ data: { deliveryJobId: job.id, fromStatus: job.status, toStatus: 'CANCELLED', occurredAt: new Date(), note: `WooCommerce order ${status}` } });
    }
  }

  private async syncPaymentRecon(tx: Tx, orderId: number, n: NormalizedOrder) {
    await tx.paymentReconciliation.upsert({
      where: { orderId },
      create: { orderId, expectedAmount: money(n.total - n.refundTotal), method: n.paymentMethod || null },
      update: { expectedAmount: money(n.total - n.refundTotal), method: n.paymentMethod || null },
    });
  }

  /**
   * LEDGER mode: Business Manager tracks quantities (WooCommerce manage_stock is off on omybuds.com).
   *  - committed orders deduct each stock line once (net of previous postings → no double deduction);
   *  - quantity edits on committed orders post only the difference;
   *  - cancelled/refunded orders do NOT restock automatically: a PENDING stock adjustment is
   *    created for warehouse review (goods may be lost, damaged or never left the shelf).
   * WOO_MANAGED mode: WooCommerce deducts stock itself; nothing is posted here.
   */
  private async syncInventory(tx: Tx, orderId: number, n: NormalizedOrder) {
    if ((await this.ledger.mode(tx)) !== 'LEDGER') return;
    const committed = COMMITTED_STATUSES.has(n.status);
    const released = RELEASED_STATUSES.has(n.status);
    for (const line of n.lines) {
      if (!line.isStockLine) continue;
      const prefix = `wc_order:${n.wcOrderId}:line:${line.wcLineItemId}`;
      const posted = await this.ledger.postedForPrefix(tx, prefix); // negative = deducted
      if (committed) {
        const delta = -line.quantity - posted;
        if (delta !== 0) {
          await this.ledger.post(tx, {
            wcProductId: line.wcProductId,
            wcVariationId: line.wcVariationId,
            label: line.name,
            type: delta < 0 ? 'SALE' : 'SALE_REVERSAL',
            quantityDelta: delta,
            reference: `${prefix}:m${n.dateModified.getTime()}`,
            note: `Order #${n.number} (${n.status})`,
          });
        }
      } else if (released && posted < 0) {
        await tx.stockAdjustment.upsert({
          where: { idempotencyKey: `restock:${prefix}` },
          create: {
            idempotencyKey: `restock:${prefix}`,
            wcProductId: line.wcProductId,
            wcVariationId: line.wcVariationId,
            quantityDelta: -posted,
            reason: 'RETURN',
            note: `Order #${n.number} ${n.status}: confirm items are back on the shelf before approving`,
            status: 'PENDING',
            requestedBy: 0,
          },
          update: {},
        });
      }
    }
  }

  private async syncProfitSnapshot(tx: Tx, orderId: number, n: NormalizedOrder, becameCompleted = false) {
    const existing = await tx.orderProfitSnapshot.findUnique({ where: { orderId } });
    // A snapshot taken at delivery is recomputed once when WooCommerce completes the order, in case the order was
    // edited after delivery. From then on it is frozen like any other snapshot.
    const provisional = existing && existing.method.endsWith('+delivered') && becameCompleted;
    if (existing && !provisional) {
      // Costs are frozen; only refunds may change revenue after the snapshot.
      const refunds = n.refundTotal;
      const prevRefunds = Math.round(Number(existing.refunds) * 100);
      if (refunds !== prevRefunds) {
        const npr = Math.round(Number(existing.netProductRevenue) * 100) + prevRefunds - refunds;
        await tx.orderProfitSnapshot.update({
          where: { orderId },
          data: { refunds: money(refunds), netProductRevenue: money(npr), grossProfit: money(npr - Math.round(Number(existing.cogs) * 100)) },
        });
      }
      return;
    }
    if (n.status !== 'completed') return;

    const keys = n.lines.filter((l) => l.isStockLine).map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId }));
    const costs = keys.length
      ? await tx.productCostHistory.findMany({ where: { OR: keys, effectiveFrom: { lte: n.dateCreated } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] })
      : [];
    const result = calculateOrderProfit(
      { lines: n.lines, feeTotal: n.feeTotal, shippingTotal: n.shippingTotal, taxTotal: n.taxTotal, refundTotal: n.refundTotal, orderDate: n.dateCreated },
      (p, v) => {
        const row = costs.find((c) => c.wcProductId === p && c.wcVariationId === v);
        return row ? { unitCost: row.unitCost.toString(), costRowId: row.id } : null;
      },
    );
    const data = {
        netProductRevenue: money(result.netProductRevenue),
        shippingRevenue: money(result.shippingRevenue),
        taxCollected: money(result.taxCollected),
        refunds: money(result.refunds),
        cogs: money(result.cogs),
        grossProfit: money(result.grossProfit),
        missingCostLines: result.missingCostLines,
        costBasis: result.costBasis,
        method: result.method,
    };
    if (existing) await tx.orderProfitSnapshot.update({ where: { orderId }, data: { ...data, snapshotAt: new Date() } });
    else await tx.orderProfitSnapshot.create({ data: { orderId, ...data } });
  }
}
