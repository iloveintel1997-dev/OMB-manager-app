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

const customerListSchema = paginationSchema.extend({ q: z.string().max(100).optional(), segment: z.enum(['new', 'returning', 'inactive', 'no_orders', 'blocked']).optional() });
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
    const [items, total] = await Promise.all([
      this.prisma.customerReferenceRecord.findMany({ where, orderBy: [{ lastOrderAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { id: true, wcCustomerId: true, displayName: true, email: true, phone: true, city: true, points: true, registeredAt: true, orderCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true, blockedAt: true, blockedReason: true } }),
      this.prisma.customerReferenceRecord.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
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
    if (!this.woo.configured) return { account: null, points: null, pointsHistory: [], reviews: [] };
    let account: Record<string, unknown> | null = null;
    if (c.wcCustomerId) account = await this.woo.getCustomer(c.wcCustomerId).catch(() => null);
    const email = (account?.email as string | undefined) || c.email;
    const meta = Array.isArray(account?.meta_data) ? (account!.meta_data as { key: string; value: unknown }[]) : [];
    const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const points = num(meta.find((m) => m.key === 'wps_wpr_points')?.value);
    const history: { type: string; points: number; date: string | null; orderId: number | null }[] = [];
    const details = meta.find((m) => m.key === 'points_details')?.value;
    if (details && typeof details === 'object') {
      for (const [type, entries] of Object.entries(details as Record<string, unknown>)) {
        if (!Array.isArray(entries)) continue;
        for (const e of entries as Record<string, unknown>[]) {
          const pts = num(e[type]) ?? num(Object.entries(e).find(([k, v]) => k !== 'date' && !k.includes('order') && num(v) != null)?.[1]);
          if (pts == null) continue;
          history.push({ type, points: pts, date: typeof e.date === 'string' ? e.date : null, orderId: num(e.refered_order_id ?? e.order_id) });
        }
      }
    }
    if (points != null && points !== c.points) await this.prisma.customerReferenceRecord.update({ where: { id }, data: { points } });
    const reviews = email ? await this.woo.listReviewsByEmail(email).catch(() => []) : [];
    const addr = (a: unknown) => {
      const o = (a ?? {}) as Record<string, string>;
      return { name: `${o.first_name ?? ''} ${o.last_name ?? ''}`.trim() || null, phone: o.phone || null, email: o.email || null, address: [o.address_1, o.address_2, o.city, o.state, o.postcode].filter(Boolean).join(', ') || null };
    };
    return {
      account: account ? { username: account.username ?? null, email, registeredAt: account.date_created_gmt ?? null, billing: addr(account.billing), shipping: addr(account.shipping), isPayingCustomer: !!account.is_paying_customer } : null,
      points,
      pointsHistory: history.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, 50),
      reviews: reviews.map((r) => ({ id: r.id, product: r.product_name ?? null, productId: r.product_id ?? null, rating: num(r.rating), review: String(r.review ?? '').replace(/<[^>]+>/g, '').trim(), date: r.date_created ?? null, status: r.status ?? null, verified: !!r.verified })),
    };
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

const reviewListSchema = z.object({ status: z.enum(['hold', 'approved', 'all']).default('hold') });
const approveSchema = z.object({ points: z.number().int().min(0).max(5000).default(0) });
const strip = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/&#0?39;|&rsquo;/g, "'").replace(/&amp;/g, '&').trim();
const metaOf = (c: Record<string, unknown> | null, key: string) => (Array.isArray(c?.meta_data) ? (c!.meta_data as { key: string; value: unknown }[]) : []).find((m) => m.key === key)?.value;

/**
 * Product reviews from the website. Approving one publishes it; the owner can also give the customer loyalty points
 * for it (WPSwings Points & Rewards balance and its points log, entry type "comment" like the plugin's own review
 * points). If the plugin already gave points on approval, none are added twice.
 */
@Controller('reviews')
export class ReviewsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly woo: WooClient,
  ) {}

  @Get()
  @RequirePermissions(P.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(reviewListSchema)) q: z.infer<typeof reviewListSchema>) {
    const rows = await this.woo.listReviews(q.status);
    const emails = [...new Set(rows.map((r) => String(r.reviewer_email ?? '').toLowerCase()).filter(Boolean))];
    const customers = emails.length ? await this.prisma.customerReferenceRecord.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, points: true } }) : [];
    const byEmail = new Map(customers.map((c) => [(c.email ?? '').toLowerCase(), c]));
    const pending = q.status === 'hold' ? rows.length : (await this.woo.listReviews('hold', 100)).length;
    const def = await this.prisma.systemSetting.findUnique({ where: { key: 'reviews.defaultPoints' } });
    return {
      pending,
      defaultPoints: typeof def?.value === 'number' ? def.value : 0,
      reviews: rows.map((r) => {
        const c = byEmail.get(String(r.reviewer_email ?? '').toLowerCase());
        return {
          id: Number(r.id), status: String(r.status ?? ''), product: strip(r.product_name), productId: Number(r.product_id ?? 0) || null,
          reviewer: strip(r.reviewer) || null, email: r.reviewer_email ?? null, rating: Number(r.rating ?? 0) || null, review: strip(r.review), date: r.date_created ?? null,
          verified: !!r.verified, customerId: c?.id ?? null, points: c?.points ?? null,
        };
      }),
    };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async approve(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(approveSchema)) b: z.infer<typeof approveSchema>) {
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const review = await this.woo.getReview(id);
    const email = String(review.reviewer_email ?? '').trim();
    const account = email ? await this.woo.findCustomerByEmail(email).catch(() => null) : null;
    const pointsBefore = Number(metaOf(account, 'wps_wpr_points') ?? 0) || 0;
    if (review.status !== 'approved') await this.woo.setReviewStatus(id, 'approved');
    let awarded = 0;
    let note: string | null = null;
    if (b.points > 0) {
      if (!account) note = 'No website account with this email: no points given';
      else {
        // Re-read: the plugin may have given its own review points when the review was approved.
        const fresh = await this.woo.getCustomer(Number(account.id));
        const now = Number(metaOf(fresh, 'wps_wpr_points') ?? 0) || 0;
        if (now > pointsBefore) note = `The website already gave ${now - pointsBefore} points for this review`;
        else {
          const details = metaOf(fresh, 'points_details');
          const log = details && typeof details === 'object' && !Array.isArray(details) ? { ...(details as Record<string, unknown>) } : {};
          const d = new Date();
          const stamp = d.toLocaleString('sv-SE', { timeZone: 'America/Toronto' }).replace('T', ' ');
          const entries = Array.isArray(log.comment) ? [...(log.comment as unknown[])] : [];
          entries.push({ comment: b.points, date: stamp });
          log.comment = entries;
          await this.woo.updateCustomerMeta(Number(account.id), [{ key: 'wps_wpr_points', value: String(now + b.points) }, { key: 'points_details', value: log }]);
          awarded = b.points;
          await this.prisma.customerReferenceRecord.updateMany({ where: { email }, data: { points: now + b.points } });
        }
      }
    }
    // The amount used last time is offered next time.
    await this.prisma.systemSetting.upsert({ where: { key: 'reviews.defaultPoints' }, create: { key: 'reviews.defaultPoints', value: b.points }, update: { value: b.points } });
    await this.audit.record({ actorUserId: u.id, action: 'review.approve', entityType: 'review', entityId: String(id), after: { email: email || null, points: awarded, note } });
    return { approved: true, awarded, note };
  }

  /** Marks a review as spam on the website (it can be restored from WordPress → Products → Reviews). */
  @Post(':id/spam')
  @HttpCode(200)
  @RequirePermissions(P.ORDERS_UPDATE_STATUS)
  async spam(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    if (!this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    await this.woo.setReviewStatus(id, 'spam');
    await this.audit.record({ actorUserId: u.id, action: 'review.spam', entityType: 'review', entityId: String(id) });
    return { ok: true };
  }
}

@Module({ imports: [SynchronizationModule], controllers: [OrdersController, CustomersController, ReviewsController] })
export class OrdersModule {}
