import { loadBlockList } from '../customers/blocking';
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { COMMITTED_STATUSES, money, NormalizedOrder, RELEASED_STATUSES } from '../woocommerce/order-mapper';
import { calculateOrderProfit } from '../financials/profit-calculator';
import { NotificationsService, orderTier } from '../notifications/notifications.service';
import { payKind } from '../deliveries/driver-shift';
import { refreshSuggestion } from '../deliveries/zones';
import { syncOrderStock } from '../inventory/stock-units';
import { loadCostLookup } from '../financials/cost-resolver';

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
        await this.syncInventory(tx, order.id);
        await this.syncProfitSnapshot(tx, order.id, n, statusChanged && n.status === 'completed');
        await this.refreshCustomerStats(tx, customer.id);

        return { result: existing ? ('updated' as const) : ('created' as const), orderId: order.id, statusChanged, previous: existing?.status ?? null };
      },
      { timeout: 20000 },
    );

    // Only recent orders alert staff: an import of older orders (e.g. when connecting a website) stays quiet.
    const fresh = Date.now() - n.dateCreated.getTime() < 6 * 3_600_000;
    if (outcome.result === 'created' && fresh) {
      // Order value (bigger orders stand out more), zone and suggested driver; never customer data.
      const job = await this.prisma.deliveryJob.findUnique({ where: { orderId: outcome.orderId }, include: { zone: { select: { name: true } }, suggestedDriver: { select: { name: true } } } });
      const ref = await this.prisma.orderCache.findUnique({ where: { id: outcome.orderId }, select: { customerRefId: true, customerPhone: true, customerEmail: true } });
      const blocked = ref ? (await loadBlockList(this.prisma)).match(ref) : null;
      if (blocked) {
        await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'order.new', `\u26D4 Order #${n.number} is from a BLOCKED customer`, `order.new:${n.wcOrderId}`, { body: 'Check it before delivery.', orderId: outcome.orderId, tier: 'huge' });
        return outcome.result;
      }
      const where = !job ? null : job.suggestedDriver ? `${job.zone?.name} · suggested: ${job.suggestedDriver.name.split(' ')[0]}` : job.zone ? `${job.zone.name} · no driver in zone` : 'Zone unknown';
      const total = n.total / 100;
      const tier = orderTier(total);
      const money = `$${total.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const pay = payKind(n.paymentMethod, n.paymentMethodTitle);
      const title = tier === 'huge' ? `\u{1F525} BIG ORDER ${money} · #${n.number}` : tier === 'big' ? `\u{1F4B0} ${money} · New order #${n.number}` : `\u{1F6D2} ${money} · New order #${n.number}`;
      const body = [where, pay === 'CASH' ? 'Cash' : pay === 'EMT' ? 'e-Transfer' : null].filter(Boolean).join(' · ');
      await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'order.new', title, `order.new:${n.wcOrderId}`, { body, orderId: outcome.orderId, tier });
    } else if (outcome.result === 'updated' && outcome.statusChanged && n.status === 'cancelled') {
      await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'order.cancelled', `Order #${n.number} cancelled`, `order.cancelled:${n.wcOrderId}`, { orderId: outcome.orderId });
      const job = await this.prisma.deliveryJob.findUnique({ where: { orderId: outcome.orderId }, include: { driver: true } });
      if (job?.driver?.userId) await this.notifications.notifyUser(job.driver.userId, 'delivery.cancelled', `Delivery #${n.number} cancelled`, `delivery.cancelled:${job.id}`, { deliveryJobId: job.id });
    }
    return outcome.result;
  }

  private async upsertCustomer(tx: Tx, n: NormalizedOrder) {
    const hash = emailHash(n.customerEmail, n.wcOrderId);
    // Latest order's contact details (only fields that are present, so an empty one never erases data).
    const contact = {
      ...(n.customerEmail ? { email: n.customerEmail.slice(0, 191) } : {}),
      ...(n.customerPhone ? { phone: n.customerPhone.slice(0, 40) } : {}),
      ...(n.deliveryAddress?.city ? { city: n.deliveryAddress.city.slice(0, 120) } : {}),
    };
    if (n.wcCustomerId) {
      const byWc = await tx.customerReferenceRecord.findUnique({ where: { wcCustomerId: n.wcCustomerId } });
      if (byWc) return tx.customerReferenceRecord.update({ where: { id: byWc.id }, data: { displayName: n.customerName || byWc.displayName, ...contact, syncedAt: new Date() } });
    }
    return tx.customerReferenceRecord.upsert({
      where: { emailHash: hash },
      create: { emailHash: hash, wcCustomerId: n.wcCustomerId, displayName: n.customerName || null, ...contact },
      update: { displayName: n.customerName || undefined, wcCustomerId: n.wcCustomerId ?? undefined, ...contact, syncedAt: new Date() },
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

  /** Stock rule lives in syncOrderStock: deduct on delivery, reserve before, never auto-restock. */
  private async syncInventory(tx: Tx, orderId: number) {
    await syncOrderStock(tx, this.ledger, orderId);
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
    const lookup = await loadCostLookup(tx, keys, n.dateCreated);
    const result = calculateOrderProfit(
      { lines: n.lines, feeTotal: n.feeTotal, shippingTotal: n.shippingTotal, taxTotal: n.taxTotal, refundTotal: n.refundTotal, orderDate: n.dateCreated },
      (p, v) => lookup(p, v),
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
