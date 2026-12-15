import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Module, NotFoundException, Param, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, paginationSchema, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { SynchronizationModule } from '../synchronization/synchronization.module';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { WooClient } from '../woocommerce/woo-client';

/** Statuses staff may request on WooCommerce. Payment-related statuses (pending, failed, refunded) are excluded. */
export const STAFF_SETTABLE_STATUSES = ['processing', 'on-hold', 'completed', 'cancelled'] as const;

const listSchema = paginationSchema.extend({
  status: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
const noteSchema = z.object({ body: z.string().min(1).max(4000), pushToWoo: z.boolean().default(false) });
const statusSchema = z.object({ status: z.enum(STAFF_SETTABLE_STATUSES), reason: z.string().max(255).optional() });

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly queue: SyncQueueService,
    private readonly woo: WooClient,
  ) {}

  @Get()
  @RequirePermissions(P.ORDERS_READ)
  async list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const where: Prisma.OrderCacheWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.from || q.to) where.dateCreated = { gte: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined, lte: q.to ? new Date(`${q.to}T23:59:59Z`) : undefined };
    if (q.q) {
      const s = q.q.trim().replace(/^#/, '');
      where.OR = [{ wcOrderNumber: s }, { customerName: { contains: s } }, { customerPhone: { contains: s } }, { customerEmail: { contains: s } }];
    }
    const [items, total] = await Promise.all([
      this.prisma.orderCache.findMany({
        where,
        select: { id: true, wcOrderId: true, wcOrderNumber: true, status: true, total: true, currency: true, paymentMethodTitle: true, dateCreated: true, customerName: true, deliveryAddress: true, deliveryJob: { select: { id: true, status: true, driver: { select: { id: true, name: true } }, zone: { select: { id: true, name: true } }, suggestedDriver: { select: { id: true, name: true } } } } },
        orderBy: { dateCreated: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.orderCache.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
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
    return { ...rest, profitSnapshot: hasPermission(u, P.FINANCIALS_VIEW) ? profitSnapshot : undefined };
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
    const after = await this.prisma.orderCache.findUnique({ where: { id }, select: { status: true } });
    return { jobId: job.id, status: ok ? 'DONE' : ok === false ? 'RETRYING' : 'QUEUED', orderStatus: after?.status ?? order.status };
  }
}

const customerListSchema = paginationSchema.extend({ q: z.string().max(100).optional(), segment: z.enum(['new', 'returning', 'inactive']).optional() });
const customerNoteSchema = z.object({ body: z.string().min(1).max(4000) });

@Controller('customers')
export class CustomersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(P.CUSTOMERS_READ)
  async list(@Query(new ZodPipe(customerListSchema)) q: z.infer<typeof customerListSchema>) {
    const where: Prisma.CustomerReferenceRecordWhereInput = {};
    if (q.q) where.displayName = { contains: q.q };
    if (q.segment === 'new') where.orderCount = 1;
    if (q.segment === 'returning') where.orderCount = { gt: 1 };
    if (q.segment === 'inactive') where.lastOrderAt = { lt: new Date(Date.now() - 90 * 86400_000) };
    const [items, total] = await Promise.all([
      this.prisma.customerReferenceRecord.findMany({ where, orderBy: { lastOrderAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { id: true, wcCustomerId: true, displayName: true, orderCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true } }),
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

  @Post(':id/notes')
  @RequirePermissions(P.CUSTOMERS_NOTE)
  async note(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(customerNoteSchema)) b: z.infer<typeof customerNoteSchema>) {
    const n = await this.prisma.customerNote.create({ data: { customerId: id, authorUserId: u.id, body: b.body } });
    await this.audit.record({ actorUserId: u.id, action: 'customer.note.add', entityType: 'customer', entityId: id, after: { noteId: n.id } });
    return n;
  }
}

@Module({ imports: [SynchronizationModule], controllers: [OrdersController, CustomersController] })
export class OrdersModule {}
