import { loadBlockList } from '../customers/blocking';
import { refreshAllWaiting } from '../deliveries/zones';
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Module, NotFoundException, Param, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { idsMatching, likePattern, orderIdsMatching } from '../common/search';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, paginationSchema, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { SynchronizationModule } from '../synchronization/synchronization.module';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { WooClient } from '../woocommerce/woo-client';
import { normalizeOrder } from '../woocommerce/order-mapper';
import { OrderSyncService } from '../synchronization/order-sync.service';
import { NotificationsService } from '../notifications/notifications.service';
import { refreshSuggestion } from '../deliveries/zones';
import { orderStockSummary } from '../inventory/driver-packs';
import { bonusProgress, linkSpends, loyaltyOrder, LoyaltyOrder, metaValue, orderReview, pendingPoints, pointsLog, REVIEW_POINTS } from '../customers/loyalty';

/** Statuses staff may request on WooCommerce. Payment-related statuses (pending, failed, refunded) are excluded. */
export const STAFF_SETTABLE_STATUSES = ['processing', 'on-hold', 'completed', 'cancelled'] as const;

const listSchema = paginationSchema.extend({
  status: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
const noteSchema = z.object({ body: z.string().min(1).max(4000), pushToWoo: z.boolean().default(false) });
const addressSchema = z.object({
  address1: z.string().trim().min(3).max(200),
  address2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  postcode: z.string().trim().max(20).optional(),
  province: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(40).optional(),
});
const addrLine = (a: Record<string, string> | null | undefined) => (a ? [a.address_1, a.address_2, a.city, a.postcode].filter(Boolean).join(', ') : '');
/** Driver marked it delivered; the order is not completed on the website yet. */
const DELIVERED_OPEN = { status: { in: ['processing', 'on-hold'] }, deliveryJob: { status: 'DELIVERED' as const } };
const swapSchema = z.object({ wcLineItemId: z.number().int().positive(), wcProductId: z.number().int().positive(), wcVariationId: z.number().int().min(0), quantity: z.number().int().min(1).max(100) });
const statusSchema = z.object({ status: z.enum(STAFF_SETTABLE_STATUSES), reason: z.string().max(255).optional() });

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly queue: SyncQueueService,
    private readonly woo: WooClient,
    private readonly orderSync: OrderSyncService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Fixes the delivery address of an order (customer typed it wrong): saved on the website first, then the app's copy,
   * delivery zone and suggested driver are recomputed. The assigned driver (if any) and admins are told what changed.
   * Stock is not touched: it comes off whoever delivers the order, as before.
   */
  @Post(':id/address')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async changeAddress(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(addressSchema)) b: z.infer<typeof addressSchema>) {
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const order = await this.prisma.orderCache.findUnique({ where: { id }, include: { deliveryJob: { include: { zone: { select: { name: true } }, driver: { select: { id: true, name: true, userId: true } } } } } });
    if (!order) throw new NotFoundException();
    if (['completed', 'cancelled', 'refunded', 'failed', 'trash'].includes(order.status)) throw new BadRequestException('This order is closed; its address can no longer change');
    const before = (order.deliveryAddress ?? {}) as Record<string, string>;
    const shipping: Record<string, string> = {
      address_1: b.address1,
      address_2: b.address2 ?? '',
      city: b.city,
      postcode: (b.postcode ?? '').toUpperCase(),
      state: b.province ?? before.state ?? 'ON',
      country: before.country ?? 'CA',
    };
    // Keep the customer's name on the shipping address (an empty one would print without a name).
    const name = (order.customerName ?? '').trim().split(/\s+/);
    if (name[0]) Object.assign(shipping, { first_name: name[0], last_name: name.slice(1).join(' ') });
    let updated;
    try {
      updated = await this.woo.updateOrderAddress(order.wcOrderId, shipping, b.phone);
    } catch (err) {
      throw new ServiceUnavailableException(`The website did not accept the change: ${(err as Error).message.slice(0, 160)}`);
    }
    await this.orderSync.apply(normalizeOrder(updated));
    const job = order.deliveryJob;
    let after = job;
    if (job && !['DELIVERED', 'FAILED', 'CANCELLED'].includes(job.status)) {
      await this.prisma.$transaction((tx) => refreshSuggestion(tx, job.id));
      after = await this.prisma.deliveryJob.findUnique({ where: { id: job.id }, include: { zone: { select: { name: true } }, driver: { select: { id: true, name: true, userId: true } }, suggestedDriver: { select: { id: true, name: true } } } });
    }
    const fresh = await this.prisma.orderCache.findUniqueOrThrow({ where: { id }, select: { deliveryAddress: true, customerPhone: true } });
    const oldLine = addrLine(before);
    const newLine = addrLine(fresh.deliveryAddress as Record<string, string>);
    await this.prisma.orderNote.create({ data: { orderId: id, authorUserId: u.id, body: `Address changed: ${oldLine || '—'} → ${newLine}`.slice(0, 4000), isInternal: true } });
    await this.audit.record({ actorUserId: u.id, action: 'order.address.change', entityType: 'order', entityId: order.wcOrderId, before: { address: oldLine, zone: job?.zone?.name ?? null }, after: { address: newLine, zone: after?.zone?.name ?? null } });
    const zoneNote = after?.zone?.name && after.zone.name !== job?.zone?.name ? ` · now ${after.zone.name}` : '';
    const stamp = Date.now();
    if (after?.driver?.userId) {
      await this.notifications.notifyUser(after.driver.userId, 'delivery.reassigned', `📍 New address for #${order.wcOrderNumber}`, `order.address:${id}:${stamp}:driver`, { body: newLine, deliveryJobId: after.id });
    }
    await this.notifications.notifyRoles(['ADMINISTRATOR'], 'delivery.reassigned', `📍 Address changed #${order.wcOrderNumber}${zoneNote}`, `order.address:${id}:${stamp}`, {
      body: [newLine, after?.driver ? `Driver: ${after.driver.name}` : null].filter(Boolean).join(' · '),
      orderId: id,
    });
    // What the app offers next: switch to the driver of the new zone (their stock then holds the order) and message them.
    const suggested = after && 'suggestedDriver' in after ? (after.suggestedDriver as { id: number; name: string } | null) : null;
    return {
      address: fresh.deliveryAddress,
      phone: fresh.customerPhone,
      zone: after?.zone?.name ?? null,
      zoneChanged: (after?.zone?.name ?? null) !== (job?.zone?.name ?? null),
      jobId: after?.id ?? null,
      jobStatus: after?.status ?? null,
      driver: after?.driver ? { id: after.driver.id, name: after.driver.name } : null,
      suggestedDriver: suggested,
      canReassign: !!after && ['READY', 'ASSIGNED'].includes(after.status),
    };
  }

  /**
   * Swaps an item of an open order for another product (Paul, 2026-12-18: the item ran out before it was marked out of
   * stock). Saved on the website first, at the same price as the line it replaces, so the order total does not change;
   * then the app's copy follows, so the new item is what the delivery takes from stock. Not for delivered orders.
   */
  @Post(':id/items/swap')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async swapItem(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(swapSchema)) b: z.infer<typeof swapSchema>) {
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const order = await this.prisma.orderCache.findUnique({ where: { id }, include: { items: true, deliveryJob: { select: { id: true, status: true, driver: { select: { name: true, userId: true } } } } } });
    if (!order) throw new NotFoundException();
    if (!['processing', 'on-hold', 'pending'].includes(order.status) || order.deliveryJob?.status === 'DELIVERED') throw new BadRequestException('Only open orders that are not delivered yet can change their items');
    const line = order.items.find((l) => l.wcLineItemId === b.wcLineItemId);
    if (!line) throw new NotFoundException('This item is not on the order');
    // Any item can change, also a strain picked inside a deal (mix and match): Paul, 2026-12-21. Only the deal line
    // itself (its price and box) stays as it is.
    if (line.isBundleContainer) throw new BadRequestException('Change the items inside this deal, not the deal itself');
    const product = await this.prisma.productCache.findUnique({ where: { wcProductId: b.wcProductId }, include: { variations: { select: { wcVariationId: true, attributes: true } } } });
    if (!product) throw new BadRequestException('Unknown product');
    if (product.variations.length && !product.variations.some((v) => v.wcVariationId === b.wcVariationId)) throw new BadRequestException('Pick a size of this product');
    if (!product.variations.length && b.wcVariationId !== 0) throw new BadRequestException('This product has no sizes');
    if (product.wcProductId === line.wcProductId && b.wcVariationId === line.wcVariationId && b.quantity === line.quantity) throw new BadRequestException('Nothing changed');
    const option = (attrs: unknown) => (Array.isArray(attrs) ? (attrs as { option?: string }[]).map((a) => a.option ?? '').join(' / ') : '');
    const newName = product.name + (b.wcVariationId ? ` - ${option(product.variations.find((v) => v.wcVariationId === b.wcVariationId)?.attributes)}` : '');
    let updated;
    try {
      // The same line item gets the new product (WooCommerce keeps its price and, inside a deal, its link to the deal),
      // so the order total does not change.
      updated = await this.woo.updateOrderLines(order.wcOrderId, [
        { id: line.wcLineItemId, product_id: b.wcProductId, ...(b.wcVariationId ? { variation_id: b.wcVariationId } : {}), quantity: b.quantity, subtotal: line.subtotal.toFixed(2), total: line.total.toFixed(2) },
      ]);
    } catch (err) {
      throw new ServiceUnavailableException(`The website did not accept the change: ${(err as Error).message.slice(0, 160)}`);
    }
    const after = (updated as { line_items?: { id?: number; product_id?: number; variation_id?: number }[] }).line_items?.find((l) => l.id === line.wcLineItemId);
    if (!after || after.product_id !== b.wcProductId || (after.variation_id ?? 0) !== b.wcVariationId) {
      await this.orderSync.apply(normalizeOrder(updated));
      throw new ServiceUnavailableException('The website did not change the item. Open the order on the website and check it.');
    }
    await this.orderSync.apply(normalizeOrder(updated));
    const text = `Item changed: ${line.name} × ${line.quantity} → ${newName} × ${b.quantity}`;
    await this.woo.addOrderNote(order.wcOrderId, `${text} (Omybuds Manager)`).catch(() => undefined);
    await this.prisma.orderNote.create({ data: { orderId: id, authorUserId: u.id, body: text.slice(0, 4000), isInternal: true } });
    await this.audit.record({ actorUserId: u.id, action: 'order.item.swap', entityType: 'order', entityId: order.wcOrderId, before: { line: line.wcLineItemId, product: line.wcProductId, variation: line.wcVariationId, qty: line.quantity }, after: { product: b.wcProductId, variation: b.wcVariationId, qty: b.quantity } });
    const stamp = Date.now();
    if (order.deliveryJob?.driver?.userId) {
      await this.notifications.notifyUser(order.deliveryJob.driver.userId, 'delivery.reassigned', `🔁 Item changed on #${order.wcOrderNumber}`, `order.swap:${id}:${stamp}:driver`, { body: text, deliveryJobId: order.deliveryJob.id });
    }
    const fresh = await this.prisma.orderCache.findUniqueOrThrow({ where: { id }, select: { total: true, items: { select: { wcLineItemId: true, name: true, quantity: true, total: true } } } });
    return { text, total: fresh.total.toFixed(2), items: fresh.items.map((i) => ({ ...i, total: i.total.toFixed(2) })) };
  }

  /**
   * Red dot on the Orders tab (Paul, 2026-12-17): open orders still waiting for a driver, and phone orders not
   * delivered yet. `latestAt` lets the app tell whether anything new came in since the owner last looked.
   */
  @Get('attention')
  @RequirePermissions(P.ORDERS_READ)
  async attention() {
    const waiting = await this.prisma.deliveryJob.findMany({
      where: { status: 'READY', order: { status: { in: ['processing', 'on-hold', 'pending'] } } },
      select: { order: { select: { dateCreated: true } } },
    });
    const phone = await this.prisma.manualSale.count({ where: { status: 'PENDING', driverId: null } });
    const latest = waiting.reduce<Date | null>((m, w) => (!m || w.order.dateCreated > m ? w.order.dateCreated : m), null);
    const delivered = await this.prisma.orderCache.count({ where: DELIVERED_OPEN });
    const open = await this.prisma.orderCache.count({ where: { status: { in: ['processing', 'on-hold'] } } });
    const phoneOpen = await this.prisma.manualSale.count({ where: { status: 'PENDING' } });
    return { waitingForDriver: waiting.length, phoneWaiting: phone, total: waiting.length + phone, latestAt: latest?.toISOString() ?? null, deliveredNotCompleted: delivered, openOrders: open, phoneOpen };
  }

  /**
   * "Complete all" (Paul, 2026-12-18): every order the driver marked delivered but not completed yet is completed on
   * the website, one after another, exactly like tapping Complete on each. Orders still on the road are left alone.
   */
  @Post('complete-delivered')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async completeDelivered(@CurrentUser() u: AuthUser) {
    const orders = await this.prisma.orderCache.findMany({ where: DELIVERED_OPEN, select: { id: true, wcOrderId: true, wcOrderNumber: true, status: true }, orderBy: { dateCreated: 'asc' }, take: 100 });
    return this.completeOrders(u, orders);
  }

  /**
   * "Complete orders" (Paul, 2026-12-21): the owner ticks open orders (all ticked by default) and completes them in one
   * go, delivered by a driver in the app or not. Only open orders (processing / on-hold / pending) are touched.
   */
  @Post('complete-many')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async completeMany(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ orderIds: z.array(z.number().int().positive()).min(1).max(100) }))) b: { orderIds: number[] }) {
    const orders = await this.prisma.orderCache.findMany({ where: { id: { in: b.orderIds }, status: { in: ['processing', 'on-hold', 'pending'] } }, select: { id: true, wcOrderId: true, wcOrderNumber: true, status: true }, orderBy: { dateCreated: 'asc' } });
    return { ...(await this.completeOrders(u, orders)), skipped: b.orderIds.length - orders.length };
  }

  private async completeOrders(u: AuthUser, orders: { id: number; wcOrderId: number; wcOrderNumber: string; status: string }[]) {
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const done: string[] = [];
    const failed: string[] = [];
    for (const o of orders) {
      const j = await this.queue.enqueueJob('PUSH_ORDER_STATUS', { wcOrderId: o.wcOrderId, status: 'completed', requestedBy: u.id }, { dedupeKey: `order-complete-all:${o.wcOrderId}:${Date.now()}`, createdBy: u.id, priority: 2 });
      await this.audit.record({ actorUserId: u.id, action: 'order.status.request', entityType: 'order', entityId: o.wcOrderId, before: { status: o.status }, after: { status: 'completed', reason: 'Complete all', jobId: j.id } });
      const ok = await this.queue.runNow(j.id).catch(() => false);
      (ok ? done : failed).push(o.wcOrderNumber);
    }
    return { completed: done.length, failed: failed.length, orders: done, retrying: failed };
  }

  @Get()
  @RequirePermissions(P.ORDERS_READ)
  async list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const where: Prisma.OrderCacheWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.from || q.to) where.dateCreated = { gte: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined, lte: q.to ? new Date(`${q.to}T23:59:59Z`) : undefined };
    if (q.q?.trim()) where.id = { in: await orderIdsMatching(this.prisma, q.q) };
    const [items, total] = await Promise.all([
      this.prisma.orderCache.findMany({
        where,
        select: { id: true, wcOrderId: true, wcOrderNumber: true, status: true, total: true, currency: true, paymentMethodTitle: true, dateCreated: true, customerName: true, customerRefId: true, customerPhone: true, customerEmail: true, deliveryAddress: true, deliveryJob: { select: { id: true, status: true, driver: { select: { id: true, name: true } }, zone: { select: { id: true, name: true } }, suggestedDriver: { select: { id: true, name: true } } } } },
        orderBy: { dateCreated: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.orderCache.count({ where }),
    ]);
    const blocks = await loadBlockList(this.prisma);
    const rows = items.map(({ customerPhone, customerEmail, ...o }) => ({ ...o, customerBlocked: !!blocks.match({ customerRefId: o.customerRefId, customerPhone, customerEmail }) }));
    return { items: rows, total, page: q.page, pageSize: q.pageSize };
  }

  @Get(':id')
  @RequirePermissions(P.ORDERS_READ)
  async detail(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const order = await this.prisma.orderCache.findUnique({
      where: { id },
      include: {
        items: { orderBy: { id: 'asc' } },
        statusHistory: { orderBy: { changedAt: 'asc' } },
        notes: { orderBy: { createdAt: 'asc' } },
        deliveryJob: { include: { driver: { select: { id: true, name: true, phone: true } }, zone: { select: { id: true, name: true } }, suggestedDriver: { select: { id: true, name: true } }, events: { orderBy: { occurredAt: 'asc' } } } },
        paymentRecon: true,
        profitSnapshot: true,
      },
    });
    if (!order) throw new NotFoundException();
    // Profit data only for users allowed to see financials.
    const { profitSnapshot, ...rest } = order;
    // Older events stored "Reassigned from driver <id>": show the driver's name instead.
    const job = rest.deliveryJob;
    if (job?.events.some((e) => /^Reassigned from driver \d+$/.test(e.note ?? ''))) {
      const drivers = await this.prisma.driver.findMany({ select: { id: true, name: true } });
      for (const e of job.events) {
        const m = /^Reassigned from driver (\d+)$/.exec(e.note ?? '');
        if (m) e.note = `Reassigned from ${drivers.find((d) => d.id === Number(m[1]))?.name ?? 'another driver'}`;
      }
    }
    const blocked = (await loadBlockList(this.prisma)).match(rest);
    return { ...rest, customerBlocked: blocked ? { customerId: blocked.customerId, reason: blocked.reason } : null, profitSnapshot: hasPermission(u, P.FINANCIALS_VIEW) ? profitSnapshot : undefined };
  }

  @Post(':id/notes')
  @RequirePermissions(P.ORDERS_NOTE)
  async addNote(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(noteSchema)) b: z.infer<typeof noteSchema>) {
    const order = await this.prisma.orderCache.findUnique({ where: { id } });
    if (!order) throw new NotFoundException();
    return this.prisma.$transaction(async (tx) => {
      const note = await tx.orderNote.create({ data: { orderId: id, authorUserId: u.id, body: b.body, isInternal: !b.pushToWoo } });
      if (b.pushToWoo) {
        if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
        // Pushed as a PRIVATE order note (customer_note=false): customers never receive it.
        await this.queue.enqueueJob('PUSH_ORDER_NOTE', { noteId: note.id }, { dedupeKey: `note:${note.id}`, createdBy: u.id, tx });
      }
      await this.audit.record({ actorUserId: u.id, action: 'order.note.add', entityType: 'order', entityId: order.wcOrderId, after: { noteId: note.id, pushToWoo: b.pushToWoo } }, tx);
      return note;
    });
  }

  /**
   * Requests a WooCommerce status change. The change is queued (idempotent on the Idempotency-Key header),
   * applied by the cron tick, then verified by re-reading the order. WooCommerce stays the owner of status.
   */
  @Post(':id/status')
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  @HttpCode(202)
  async requestStatus(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(statusSchema)) b: z.infer<typeof statusSchema>) {
    const idem = parseIdempotencyKey(key);
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const order = await this.prisma.orderCache.findUnique({ where: { id } });
    if (!order) throw new NotFoundException();
    if (order.status === b.status) throw new BadRequestException('Order already has this status');
    const job = await this.prisma.$transaction(async (tx) => {
      const j = await this.queue.enqueueJob('PUSH_ORDER_STATUS', { wcOrderId: order.wcOrderId, status: b.status, requestedBy: u.id }, { dedupeKey: `order-status:${idem}`, createdBy: u.id, priority: 2, tx });
      await this.audit.record({ actorUserId: u.id, action: 'order.status.request', entityType: 'order', entityId: order.wcOrderId, before: { status: order.status }, after: { status: b.status, reason: b.reason, jobId: j.id } }, tx);
      return j;
    });
    // Apply it now so the owner sees the result at once; the cron tick retries if WooCommerce is slow or down.
    const ok = await this.queue.runNow(job.id).catch(() => false);
    const after = await this.prisma.orderCache.findUnique({ where: { id }, select: { status: true, deliveryJob: { select: { status: true } } } });
    // Completed here without the driver marking it delivered: stock came off now, so say where it came from.
    if (ok && b.status === 'completed' && after?.status === 'completed' && after.deliveryJob?.status !== 'DELIVERED') {
      const sum = await orderStockSummary(this.prisma, id).catch(() => ({ driverName: null, text: '' }));
      if (sum.text) await this.notifications.notifyRoles(['ADMINISTRATOR'], 'delivery.completed', `✅ #${order.wcOrderNumber} completed · stock updated`, `order.completed.stock:${id}`, { orderId: id, body: sum.text });
    }
    return { jobId: job.id, status: ok ? 'DONE' : ok === false ? 'RETRYING' : 'QUEUED', orderStatus: after?.status ?? order.status };
  }
}

const intQ = z.coerce.number().int().min(0).max(100_000_000).optional();
const customerListSchema = paginationSchema.extend({
  q: z.string().max(100).optional(),
  segment: z.enum(['new', 'returning', 'inactive', 'no_orders', 'blocked']).optional(),
  city: z.string().trim().max(120).optional(),
  minPoints: intQ, maxPoints: intQ, minOrders: intQ, maxOrders: intQ, minSpent: intQ,
  /** Ordered in the last N days / not ordered for N days. */
  orderedWithinDays: intQ, notOrderedDays: intQ,
  account: z.enum(['yes', 'no']).optional(),
  bonus: z.enum(['yes', 'no']).optional(),
  sort: z.enum(['recent', 'spent', 'orders', 'points', 'bonus', 'name', 'newest']).default('recent'),
});
const blockSchema = z.object({ reason: z.string().trim().min(1).max(255) });
const customerNoteSchema = z.object({ body: z.string().min(1).max(4000) });

@Controller('customers')
export class CustomersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly woo: WooClient,
  ) {}

  @Get()
  @RequirePermissions(P.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(customerListSchema)) q: z.infer<typeof customerListSchema>) {
    const where: Prisma.CustomerReferenceRecordWhereInput = {};
    if (q.q?.trim()) {
      // Name on the customer record, or name / phone / email on any of their orders.
      const [byName, byOrder] = await Promise.all([
        idsMatching(this.prisma, 'customer_reference_records', ['display_name'], q.q),
        this.prisma.$queryRaw<{ id: number }[]>`SELECT DISTINCT customer_ref_id AS id FROM orders_cache WHERE customer_ref_id IS NOT NULL AND (customer_name LIKE ${likePattern(q.q)} OR customer_phone LIKE ${likePattern(q.q)} OR customer_email LIKE ${likePattern(q.q)}) LIMIT 2000`,
      ]);
      where.id = { in: [...new Set([...byName, ...byOrder.map((r) => Number(r.id))])] };
    }
    if (q.segment === 'new') where.orderCount = 1;
    if (q.segment === 'returning') where.orderCount = { gt: 1 };
    if (q.segment === 'no_orders') where.orderCount = 0;
    if (q.segment === 'blocked') where.blockedAt = { not: null };
    if (q.segment === 'inactive') where.lastOrderAt = { lt: new Date(Date.now() - 90 * 86400_000) };
    const and: Prisma.CustomerReferenceRecordWhereInput[] = [];
    if (q.city) and.push({ id: { in: await idsMatching(this.prisma, 'customer_reference_records', ['city'], q.city) } });
    if (q.minPoints != null || q.maxPoints != null) and.push({ points: { ...(q.minPoints != null ? { gte: q.minPoints } : {}), ...(q.maxPoints != null ? { lte: q.maxPoints } : {}) } });
    if (q.minOrders != null || q.maxOrders != null) and.push({ orderCount: { ...(q.minOrders != null ? { gte: q.minOrders } : {}), ...(q.maxOrders != null ? { lte: q.maxOrders } : {}) } });
    if (q.minSpent != null) and.push({ totalSpent: { gte: q.minSpent } });
    if (q.orderedWithinDays != null) and.push({ lastOrderAt: { gte: new Date(Date.now() - q.orderedWithinDays * 86400_000) } });
    if (q.notOrderedDays != null) and.push({ OR: [{ lastOrderAt: { lt: new Date(Date.now() - q.notOrderedDays * 86400_000) } }, { lastOrderAt: null }] });
    if (q.account) and.push({ wcCustomerId: q.account === 'yes' ? { not: null } : null });
    if (q.bonus) and.push({ bonusCount: q.bonus === 'yes' ? { gt: 0 } : 0 });
    if (and.length) where.AND = and;
    const orderBy: Prisma.CustomerReferenceRecordOrderByWithRelationInput[] = {
      recent: [{ lastOrderAt: { sort: 'desc', nulls: 'last' } }],
      spent: [{ totalSpent: 'desc' }],
      orders: [{ orderCount: 'desc' }],
      points: [{ points: { sort: 'desc', nulls: 'last' } }],
      bonus: [{ bonusCount: 'desc' }, { bonusLastAt: { sort: 'desc', nulls: 'last' } }],
      name: [{ displayName: { sort: 'asc', nulls: 'last' } }],
      newest: [{ registeredAt: { sort: 'desc', nulls: 'last' } }],
    }[q.sort] as Prisma.CustomerReferenceRecordOrderByWithRelationInput[];
    const [items, total] = await Promise.all([
      this.prisma.customerReferenceRecord.findMany({ where, orderBy: [...orderBy, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { id: true, wcCustomerId: true, displayName: true, email: true, phone: true, city: true, points: true, bonusCount: true, bonusLastAt: true, registeredAt: true, orderCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true, blockedAt: true, blockedReason: true } }),
      this.prisma.customerReferenceRecord.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  /** Cities customers live in (for the city filter), most customers first. */
  @Get('cities')
  @RequirePermissions(P.CUSTOMERS_READ)
  async cities() {
    const rows = await this.prisma.$queryRaw<{ city: string; n: bigint }[]>`SELECT TRIM(city) AS city, COUNT(*) AS n FROM customer_reference_records WHERE city IS NOT NULL AND TRIM(city) <> '' GROUP BY TRIM(city) ORDER BY n DESC LIMIT 60`;
    // "toronto" and "Toronto " are one city.
    const merged = new Map<string, { city: string; count: number }>();
    for (const r of rows) {
      const k = r.city.toLowerCase();
      const cur = merged.get(k);
      if (cur) cur.count += Number(r.n);
      else merged.set(k, { city: r.city.replace(/\b\w/g, (x) => x.toUpperCase()), count: Number(r.n) });
    }
    return { cities: [...merged.values()].sort((a, b) => b.count - a.count) };
  }

  @Get(':id')
  @RequirePermissions(P.CUSTOMERS_READ)
  async profile(@Param('id', new ZodPipe(idParam)) id: number) {
    const c = await this.prisma.customerReferenceRecord.findUnique({ where: { id }, include: { notes: { orderBy: { createdAt: 'desc' } } } });
    if (!c) throw new NotFoundException();
    const orders = await this.prisma.orderCache.findMany({ where: { customerRefId: id }, orderBy: { dateCreated: 'desc' }, take: 100, select: { id: true, wcOrderNumber: true, status: true, total: true, dateCreated: true, deliveryAddress: true } });
    const spent = Number(c.totalSpent);
    const firstMs = c.firstOrderAt?.getTime();
    const lastMs = c.lastOrderAt?.getTime();
    const spanDays = firstMs && lastMs ? Math.max(1, (lastMs - firstMs) / 86400_000) : null;
    const addresses = [...new Map(orders.map((o) => [JSON.stringify(o.deliveryAddress), o.deliveryAddress])).values()].slice(0, 10);
    return {
      ...c,
      averageOrderValue: c.orderCount ? (spent / c.orderCount).toFixed(2) : '0.00',
      ordersPer30Days: spanDays && c.orderCount > 1 ? ((c.orderCount - 1) / spanDays * 30).toFixed(2) : null,
      isReturning: c.orderCount > 1,
      isInactive: !!lastMs && Date.now() - lastMs > 90 * 86400_000,
      addressHistory: addresses,
      orders,
    };
  }

  /**
   * Live from the website: account, addresses, loyalty points with history, and product reviews.
   * Read-only; nothing is stored except the points balance on the customer record.
   */
  @Get(':id/website')
  @RequirePermissions(P.CUSTOMERS_READ)
  async website(@Param('id', new ZodPipe(idParam)) id: number) {
    const c = await this.prisma.customerReferenceRecord.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    const empty = { account: null, points: null, pointsHistory: [], reviews: [], orders: [], pending: [], earned: 0, spent: 0, pendingTotal: 0, onHold: 0 };
    if (!this.woo.configured) return empty;
    let account: Record<string, unknown> | null = null;
    if (c.wcCustomerId) account = await this.woo.getCustomer(c.wcCustomerId).catch(() => null);
    const email = (account?.email as string | undefined) || c.email;
    const meta = account?.meta_data;
    const raw = metaValue(meta, 'wps_wpr_points');
    const points = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Math.round(Number(raw)) : null;
    const log = pointsLog(metaValue(meta, 'points_details'));
    // Orders from the website (with their points and review); guests: the orders the app has for them.
    let orders: LoyaltyOrder[] = [];
    if (c.wcCustomerId) orders = (await this.woo.listCustomerOrders(c.wcCustomerId).catch(() => [])).map((o) => loyaltyOrder(o, log));
    if (!orders.length) {
      const cached = await this.prisma.orderCache.findMany({ where: { customerRefId: id }, orderBy: { dateCreated: 'desc' }, take: 100, select: { wcOrderId: true, wcOrderNumber: true, status: true, total: true, dateCreated: true } });
      orders = cached.map((o) => loyaltyOrder({ id: o.wcOrderId, number: o.wcOrderNumber, status: o.status, total: o.total.toFixed(2), date_created: o.dateCreated.toISOString() }, log));
    }
    const history = linkSpends(log, orders);
    const inApp = new Map((await this.prisma.orderCache.findMany({ where: { wcOrderId: { in: orders.map((o) => o.wcOrderId) } }, select: { id: true, wcOrderId: true } })).map((o) => [o.wcOrderId, o.id]));
    const pending = pendingPoints(orders);
    if (points != null && points !== c.points) await this.prisma.customerReferenceRecord.update({ where: { id }, data: { points } });
    const productReviews = email ? await this.woo.listReviewsByEmail(email).catch(() => []) : [];
    const bonus = account ? bonusProgress(meta, orders.filter((o) => o.status === 'completed').length) : null;
    if (bonus && bonus.count !== c.bonusCount) await this.prisma.customerReferenceRecord.update({ where: { id }, data: { bonusCount: bonus.count } });
    // Order reviews are also product reviews on the website (the same comments): list each once.
    const orderCommentIds = new Set(orders.flatMap((o) => o.review?.items.map((it) => it.commentId).filter((x): x is number => x != null) ?? []));
    const addr = (a: unknown) => {
      const o = (a ?? {}) as Record<string, string>;
      return { name: `${o.first_name ?? ''} ${o.last_name ?? ''}`.trim() || null, phone: o.phone || null, email: o.email || null, address: [o.address_1, o.address_2, o.city, o.state, o.postcode].filter(Boolean).join(', ') || null };
    };
    const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      account: account ? { username: account.username ?? null, email, registeredAt: account.date_created_gmt ?? null, billing: addr(account.billing), shipping: addr(account.shipping), isPayingCustomer: !!account.is_paying_customer } : null,
      points,
      earned: log.filter((e) => e.points > 0).reduce((a, e) => a + e.points, 0),
      spent: -log.filter((e) => e.points < 0).reduce((a, e) => a + e.points, 0),
      pendingTotal: pending.reduce((a, p) => a + p.points, 0),
      pending: pending.map((p) => ({ ...p, orderId: inApp.get(p.wcOrderId) ?? null })),
      onHold: orders.filter((o) => o.status === 'on-hold').length,
      bonus,
      pointsHistory: history.slice(0, 100).map((e) => ({ ...e, orderId: e.wcOrderId != null ? inApp.get(e.wcOrderId) ?? null : null })),
      orders: orders.map((o) => ({ ...o, orderId: inApp.get(o.wcOrderId) ?? null })),
      // Order reviews (approved on the website) first, then any product-page reviews.
      reviews: [
        ...orders.filter((o) => o.review).flatMap((o) => o.review!.items.map((it, i) => ({ id: it.commentId ?? -(o.wcOrderId * 100 + i), commentId: it.commentId, wcOrderId: o.wcOrderId, product: it.product, productId: null, rating: it.rating, review: it.text, date: o.review!.at, status: o.review!.status, verified: true, orderNumber: o.number }))),
        ...productReviews
          .filter((r) => !orderCommentIds.has(Number(r.id)) && r.status !== 'trash' && r.status !== 'spam')
          .map((r) => ({ id: Number(r.id), commentId: Number(r.id), wcOrderId: null, product: r.product_name ?? null, productId: r.product_id ?? null, rating: num(r.rating), review: String(r.review ?? '').replace(/<[^>]+>/g, '').trim(), date: r.date_created ?? null, status: r.status ?? null, verified: !!r.verified, orderNumber: null })),
      ],
    };
  }

  /**
   * Deletes a review the customer wrote (not valid, spam…): it goes to the website's trash and leaves the product
   * page. A review of an order still waiting for approval is rejected as on the website (no points). Points already
   * given for an approved review stay.
   */
  @Post(':id/reviews/:commentId/delete')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async deleteReview(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Param('commentId', new ZodPipe(z.coerce.number().int().positive())) commentId: number) {
    const c = await this.prisma.customerReferenceRecord.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    if (!this.woo.configured || !this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to the website is not enabled');
    const r = await this.woo.getReview(commentId).catch(() => null);
    if (!r) throw new NotFoundException('Review not found on the website');
    const email = String(r.reviewer_email ?? '').trim().toLowerCase();
    if (!c.email || email !== c.email.trim().toLowerCase()) throw new BadRequestException("This review was not written by this customer");
    // The order whose review holds this comment, if any.
    let order: Record<string, unknown> | null = null;
    if (c.wcCustomerId) {
      for (const o of await this.woo.listCustomerOrders(c.wcCustomerId).catch(() => [])) {
        const rv = orderReview(o.meta_data);
        if (rv?.items.some((it) => it.commentId === commentId)) { order = o; break; }
      }
    }
    let rejected = false;
    if (order && orderReview(order.meta_data)?.status === 'pending') {
      await rejectReviewOnSite(this.woo, order);
      rejected = true;
    } else {
      await this.woo.setReviewStatus(commentId, 'trash');
      if (order) await this.woo.addOrderNote(Number(order.id), `Customer review of ${String(r.product_name ?? 'a product')} deleted (not valid).`).catch(() => undefined);
    }
    await this.audit.record({ actorUserId: u.id, action: 'review.delete', entityType: 'customer', entityId: id, after: { commentId, wcOrderId: order ? Number(order.id) : null, rejected } });
    return { deleted: true, rejected, wcOrderId: order ? Number(order.id) : null };
  }

  /**
   * Blocks a customer who spams orders. Their open and future orders get no driver suggestion and cannot be given to
   * a driver until unblocked; admins are alerted on each new order. Orders on the website are not touched.
   */
  @Post(':id/block')
  @HttpCode(200)
  @RequirePermissions(P.CUSTOMERS_NOTE)
  async block(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(blockSchema)) b: z.infer<typeof blockSchema>) {
    const c = await this.prisma.customerReferenceRecord.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    const updated = await this.prisma.customerReferenceRecord.update({ where: { id }, data: { blockedAt: new Date(), blockedReason: b.reason, blockedBy: u.id } });
    await this.audit.record({ actorUserId: u.id, action: 'customer.block', entityType: 'customer', entityId: id, after: { reason: b.reason } });
    await refreshAllWaiting(this.prisma);
    return { id, blockedAt: updated.blockedAt, blockedReason: updated.blockedReason };
  }

  @Post(':id/unblock')
  @HttpCode(200)
  @RequirePermissions(P.CUSTOMERS_NOTE)
  async unblock(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const c = await this.prisma.customerReferenceRecord.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    await this.prisma.customerReferenceRecord.update({ where: { id }, data: { blockedAt: null, blockedReason: null, blockedBy: null } });
    await this.audit.record({ actorUserId: u.id, action: 'customer.unblock', entityType: 'customer', entityId: id, before: { reason: c.blockedReason } });
    await refreshAllWaiting(this.prisma);
    return { id, blockedAt: null, blockedReason: null };
  }

  @Post(':id/notes')
  @RequirePermissions(P.CUSTOMERS_NOTE)
  async note(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(customerNoteSchema)) b: z.infer<typeof customerNoteSchema>) {
    const n = await this.prisma.customerNote.create({ data: { customerId: id, authorUserId: u.id, body: b.body } });
    await this.audit.record({ actorUserId: u.id, action: 'customer.note.add', entityType: 'customer', entityId: id, after: { noteId: n.id } });
    return n;
  }
}

const reviewListSchema = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'all']).default('pending'), fresh: z.coerce.boolean().optional() });

/** Rejects an order review the way the website's Reviews page does: comments to the trash, no points, order noted. */
export async function rejectReviewOnSite(woo: WooClient, o: Record<string, unknown>) {
  const wcOrderId = Number(o.id);
  for (const it of orderReview(o.meta_data)?.items ?? []) if (it.commentId) await woo.setReviewStatus(it.commentId, 'trash').catch(() => undefined);
  await woo.updateOrderMeta(wcOrderId, [{ key: '_omb_rv_status', value: 'rejected' }, { key: '_omb_rv_done', value: String(Math.floor(Date.now() / 1000)) }]);
  await woo.addOrderNote(wcOrderId, 'Customer review rejected.').catch(() => undefined);
}

/** "2026-12-16 03:58:58am": the date format the points plugin writes, in site time (Toronto). */
export function siteStamp(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).formatToParts(d).map((x) => [x.type, x.value]));
  const h = String(Number(p.hour) % 12 === 0 ? 12 : Number(p.hour) % 12).padStart(2, '0');
  return `${p.year}-${p.month}-${p.day} ${h}:${p.minute}:${p.second}${String(p.dayPeriod ?? '').toLowerCase().replace(/[^apm]/g, '')}`;
}

/** Where the owner approves order reviews on the website (approving gives the customer REVIEW_POINTS there). */
export const REVIEWS_ADMIN_URL = '/wp-admin/admin.php?page=omb-order-reviews';

/**
 * Order reviews as the website has them. Customers review a completed order within 30 days; the owner approves them
 * on the website (wp-admin → Reviews) or in the app; both run the website's own approval (5 points).
 */
@Controller('reviews')
export class ReviewsController {
  private cache: { at: number; rows: Record<string, unknown>[] } | null = null;
  constructor(
    private readonly prisma: PrismaService,
    private readonly woo: WooClient,
    private readonly audit: AuditService,
  ) {}

  /** The order and its review; refuses unless the review is still waiting. */
  private async pendingReview(wcOrderId: number) {
    if (!this.woo.configured) throw new ServiceUnavailableException('The website is not connected');
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to the website is not enabled');
    const o = await this.woo.getOrderRaw(wcOrderId).catch(() => null);
    if (!o) throw new NotFoundException('Order not found on the website');
    const status = metaValue(o.meta_data, '_omb_rv_status');
    if (typeof status !== 'string' || !status) throw new NotFoundException('This order has no review');
    const data = metaValue(o.meta_data, '_omb_rv_data');
    const commentIds = data && typeof data === 'object' ? Object.values(data as Record<string, Record<string, unknown>>).map((d) => Number(d?.c)).filter((n) => Number.isInteger(n) && n > 0) : [];
    return { o, status, commentIds, number: String(o.number ?? o.id) };
  }

  /**
   * Approves an order review exactly as the website's Reviews page does. Approving one of the review's product
   * comments makes the website itself approve the whole order review (its comment hook): it publishes the comments,
   * adds the points once (it keeps its own "already paid" mark), emails the customer and notes the order. Only a
   * review with stars but no text has no comment; then the app does the same steps itself.
   */
  @Post(':wcOrderId/approve')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async approve(@CurrentUser() u: AuthUser, @Param('wcOrderId', new ZodPipe(z.coerce.number().int().positive())) wcOrderId: number) {
    const r = await this.pendingReview(wcOrderId);
    if (r.status === 'approved') return { wcOrderId, status: 'approved', points: 0, already: true };
    if (r.status !== 'pending') throw new BadRequestException('This review was already ' + r.status);
    let via = 'website';
    let points = REVIEW_POINTS;
    if (r.commentIds.length) {
      await this.woo.setReviewStatus(r.commentIds[0], 'approved');
    } else {
      via = 'app';
      points = await this.approveWithoutComments(r.o, r.number);
    }
    const after = await this.woo.getOrderRaw(wcOrderId);
    const status = String(metaValue(after.meta_data, '_omb_rv_status') ?? '');
    if (status !== 'approved') {
      // The website hook did not run (snippet off?): finish the same steps here so the review is not left half done.
      via = 'app';
      for (const c of r.commentIds) await this.woo.setReviewStatus(c, 'approved').catch(() => undefined);
      points = await this.approveWithoutComments(after, r.number);
    }
    this.cache = null;
    await this.audit.record({ actorUserId: u.id, action: 'review.approve', entityType: 'order', entityId: wcOrderId, after: { via, points } });
    return { wcOrderId, status: 'approved', points, already: false };
  }

  /** Points, "paid" mark, order meta and note, the same way the website snippet writes them. */
  private async approveWithoutComments(o: Record<string, unknown>, number: string): Promise<number> {
    const wcOrderId = Number(o.id);
    const uid = Number(o.customer_id ?? 0);
    let given = 0;
    if (uid > 0) {
      const c = await this.woo.getCustomer(uid);
      const paidKey = '_omb_rv_paid_' + wcOrderId;
      if (metaValue(c.meta_data, paidKey) == null) {
        const now = Number(metaValue(c.meta_data, 'wps_wpr_points') ?? 0) || 0;
        const raw = metaValue(c.meta_data, 'points_details');
        const log = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
        const entries = Array.isArray(log.order__rewards_points) ? [...(log.order__rewards_points as unknown[])] : [];
        entries.push({ order__rewards_points: REVIEW_POINTS, date: siteStamp(new Date()), reason: 'Review for order #' + number, icon: '\u{1F4DD}' });
        log.order__rewards_points = entries;
        await this.woo.updateCustomerMeta(uid, [
          { key: 'wps_wpr_points', value: String(now + REVIEW_POINTS) },
          { key: 'points_details', value: log },
          { key: paidKey, value: String(Math.floor(Date.now() / 1000)) },
        ]);
        await this.prisma.customerReferenceRecord.updateMany({ where: { wcCustomerId: uid }, data: { points: now + REVIEW_POINTS } });
        given = REVIEW_POINTS;
      }
    }
    await this.woo.updateOrderMeta(wcOrderId, [{ key: '_omb_rv_status', value: 'approved' }, { key: '_omb_rv_done', value: String(Math.floor(Date.now() / 1000)) }]);
    await this.woo.addOrderNote(wcOrderId, `Customer review approved - ${given} points added.`).catch(() => undefined);
    return given;
  }

  /** Rejects an order review as the website does: its comments go to the trash, no points, the order is noted. */
  @Post(':wcOrderId/reject')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async reject(@CurrentUser() u: AuthUser, @Param('wcOrderId', new ZodPipe(z.coerce.number().int().positive())) wcOrderId: number) {
    const r = await this.pendingReview(wcOrderId);
    if (r.status === 'rejected') return { wcOrderId, status: 'rejected', already: true };
    if (r.status !== 'pending') throw new BadRequestException('This review was already ' + r.status);
    await rejectReviewOnSite(this.woo, r.o);
    this.cache = null;
    await this.audit.record({ actorUserId: u.id, action: 'review.reject', entityType: 'order', entityId: wcOrderId, after: { comments: r.commentIds.length } });
    return { wcOrderId, status: 'rejected', already: false };
  }

  /** Completed orders of the last 60 days (reviews can only be on those), cached for 2 minutes. */
  private async recentCompleted(fresh = false): Promise<Record<string, unknown>[]> {
    if (!fresh && this.cache && Date.now() - this.cache.at < 120_000) return this.cache.rows;
    const after = new Date(Date.now() - 60 * 86400_000);
    const rows: Record<string, unknown>[] = [];
    for (let page = 1; page <= 15; page++) {
      const batch = await this.woo.listOrdersCreatedAfter(after, 'completed', page, 100);
      rows.push(...batch);
      if (batch.length < 100) break;
    }
    this.cache = { at: Date.now(), rows };
    return rows;
  }

  @Get()
  @RequirePermissions(P.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(reviewListSchema)) q: z.infer<typeof reviewListSchema>) {
    const base = (process.env.WOO_BASE_URL ?? '').replace(/\/$/, '');
    if (!this.woo.configured) return { pending: 0, reviewPoints: REVIEW_POINTS, manageUrl: null, reviews: [] };
    const rows = (await this.recentCompleted(!!q.fresh)).map((o) => ({ o, review: orderReview(o.meta_data) })).filter((x) => x.review);
    const pending = rows.filter((x) => x.review!.status === 'pending').length;
    const shown = rows.filter((x) => q.status === 'all' || x.review!.status === q.status).sort((a, b) => (b.review!.at ?? '').localeCompare(a.review!.at ?? '')).slice(0, 100);
    const ids = shown.map((x) => Number(x.o.id));
    const inApp = new Map((await this.prisma.orderCache.findMany({ where: { wcOrderId: { in: ids } }, select: { id: true, wcOrderId: true, customerRefId: true } })).map((o) => [o.wcOrderId, o]));
    return {
      pending,
      reviewPoints: REVIEW_POINTS,
      manageUrl: base ? base + REVIEWS_ADMIN_URL : null,
      reviews: shown.map(({ o, review }) => {
        const b = (o.billing ?? {}) as Record<string, string>;
        const app = inApp.get(Number(o.id));
        return {
          wcOrderId: Number(o.id), orderNumber: String(o.number ?? o.id), orderId: app?.id ?? null, customerId: app?.customerRefId ?? null,
          customer: `${b.first_name ?? ''} ${b.last_name ?? ''}`.trim() || null, email: b.email || null,
          status: review!.status, at: review!.at, points: review!.status === 'approved' ? REVIEW_POINTS : review!.status === 'pending' ? REVIEW_POINTS : 0,
          items: review!.items,
        };
      }),
    };
  }
}

@Module({ imports: [SynchronizationModule], controllers: [OrdersController, CustomersController, ReviewsController] })
export class OrdersModule {}
