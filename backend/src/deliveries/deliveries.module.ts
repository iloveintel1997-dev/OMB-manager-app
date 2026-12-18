import { orderStockSummary } from '../inventory/driver-packs';
import { loadBlockList } from '../customers/blocking';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { DeliveryStatus, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { payKind } from './driver-shift';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, paginationSchema, ZodPipe } from '../common/validation';
import { canTransition } from './delivery-state';
import { SynchronizationModule } from '../synchronization/synchronization.module';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { freezeSnapshotFromCache, deliverySettlement } from '../financials/delivery-settlement';
import { refreshSuggestion } from './zones';
import { cityZone } from './website-cities';
import { ZonesController } from './zones.controller';
import { DriverOpsController } from './driver-ops.controller';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { syncOrderStock } from '../inventory/stock-units';

const STATUSES = ['READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'RETURNED', 'CANCELLED'] as const;

const statusUpdateSchema = z.object({
  toStatus: z.enum(STATUSES),
  /** Client-generated UUID; replays of the same offline operation are ignored. */
  operationId: z.string().min(8).max(80),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  note: z.string().max(500).optional(),
  idVerified: z.boolean().optional(),
  failureReason: z.string().max(255).optional(),
  expectedVersion: z.number().int().min(0).optional(),
});
type StatusUpdate = z.infer<typeof statusUpdateSchema>;

const assignSchema = z.object({ driverId: z.number().int().positive(), reason: z.string().max(255).optional() });
const bulkAssignSchema = z.object({ driverId: z.number().int().positive(), deliveryJobIds: z.array(z.number().int().positive()).min(1).max(50) });
const locationSchema = z.object({ points: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().int().min(0).max(10000).optional(), recordedAt: z.iso.datetime({ offset: true }) })).min(1).max(100) });

const driverCreateSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().max(40).optional(),
  whatsapp: z.string().max(40).optional(),
  email: z.email().max(191).optional(),
  userId: z.number().int().positive().optional(),
  assignedArea: z.string().max(120).optional(),
  /** Delivery zones this driver covers. */
  zoneIds: z.array(z.number().int().positive()).max(50).default([]),
  /** Website delivery cities this driver covers; each city gets its own zone (created on first use). */
  cities: z.array(z.string().trim().min(1).max(120)).max(60).default([]),
  vehicle: z.object({ description: z.string().min(1).max(120), plate: z.string().max(20).optional() }).optional(),
});
const driverUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  phone: z.string().max(40).nullable().optional(),
  whatsapp: z.string().max(40).nullable().optional(),
  email: z.email().max(191).nullable().optional(),
  employmentStatus: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'TERMINATED']).optional(),
  assignedArea: z.string().max(120).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  /** Replaces the zones this driver covers. */
  zoneIds: z.array(z.number().int().positive()).max(50).optional(),
  /** Replaces the website cities this driver covers (together with zoneIds). */
  cities: z.array(z.string().trim().min(1).max(120)).max(60).optional(),
  /** Work as a pair with this driver (null or 0 = no sharing). */
  shareStockWith: z.number().int().min(0).nullable().optional(),
  /** MERGED = one stock sheet for both (default, as before); SEPARATE = each keeps their own stock, shown side by side. */
  shareMode: z.enum(['MERGED', 'SEPARATE']).optional(),
});
const compensationSchema = z.object({ type: z.enum(['PER_DELIVERY', 'HOURLY', 'FLAT', 'BONUS', 'DEDUCTION']), amount: z.string().regex(/^\d+(\.\d{1,2})?$/), periodDate: z.iso.date(), deliveryJobId: z.number().int().positive().optional(), note: z.string().max(255).optional() });

/**
 * Replaces the zones a driver covers. A zone the driver keeps keeps its "primary driver" flag
 * (set per zone on the Zones screen); newly added zones start as non-primary.
 */
async function setDriverZones(tx: Prisma.TransactionClient, driverId: number, zoneIds: number[]) {
  const ids = [...new Set(zoneIds)];
  if (ids.length && (await tx.deliveryZone.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown delivery zone');
  await tx.driverZone.deleteMany({ where: { driverId, zoneId: { notIn: ids } } });
  if (ids.length) await tx.driverZone.createMany({ data: ids.map((zoneId) => ({ driverId, zoneId, isPrimary: false })), skipDuplicates: true });
}

/** Zone ids for website cities: an existing zone named after (or listing) the city, else a new zone for it. */
async function zonesForCities(tx: Prisma.TransactionClient, cities: string[]): Promise<number[]> {
  if (!cities.length) return [];
  const zones = await tx.deliveryZone.findMany();
  const ids: number[] = [];
  for (const city of [...new Set(cities.map((c) => c.trim()))]) {
    const found = cityZone(zones, city);
    if (found) {
      if (!found.isActive) await tx.deliveryZone.update({ where: { id: found.id }, data: { isActive: true } });
      ids.push(found.id);
      continue;
    }
    const created = await tx.deliveryZone.create({ data: { name: city.slice(0, 120), cities: [city], postcodePrefixes: [] } });
    zones.push(created);
    ids.push(created.id);
  }
  return ids;
}

/** Event note that names the drivers, e.g. "Assigned to Phung" or "Reassigned from Anna to Phung". */
async function assignmentNote(tx: Prisma.TransactionClient, previousDriverId: number | null, newName: string) {
  if (!previousDriverId) return `Assigned to ${newName}`.slice(0, 255);
  const prev = await tx.driver.findUnique({ where: { id: previousDriverId }, select: { name: true } });
  return `Reassigned from ${prev?.name ?? 'another driver'} to ${newName}`.slice(0, 255);
}

@Injectable()
export class DeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly queue: SyncQueueService,
    private readonly ledger: InventoryLedgerService,
  ) {}

  async assign(actor: AuthUser, jobId: number, driverId: number, reason?: string) {
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId } });
    if (!driver || driver.employmentStatus !== 'ACTIVE') throw new BadRequestException('Driver is not active');
    const result = await this.prisma.$transaction(async (tx) => {
      const job = await tx.deliveryJob.findUnique({ where: { id: jobId }, include: { order: { select: { wcOrderNumber: true, customerRefId: true, customerPhone: true, customerEmail: true } } } });
      if (!job) throw new NotFoundException('Delivery not found');
      if (!job.driverId && (await loadBlockList(tx)).match(job.order)) throw new ConflictException('This customer is blocked. Unblock them in Customers before giving the order to a driver.');
      if (job.driverId === driverId) return { job, previousDriverId: driverId, changed: false };
      const check = canTransition(job.status, 'ASSIGNED', 'STAFF');
      if (!check.ok) throw new ConflictException(check.reason);
      await tx.driverAssignment.updateMany({ where: { deliveryJobId: jobId, unassignedAt: null }, data: { unassignedAt: new Date(), reason: reason ?? 'reassigned' } });
      await tx.driverAssignment.create({ data: { deliveryJobId: jobId, driverId, assignedBy: actor.id } });
      // Only the delivery job changes. The WooCommerce order/payment status is never touched here.
      const updated = await tx.deliveryJob.update({ where: { id: jobId }, data: { driverId, status: 'ASSIGNED', version: { increment: 1 } } });
      await tx.deliveryEvent.create({ data: { deliveryJobId: jobId, fromStatus: job.status, toStatus: 'ASSIGNED', actorUserId: actor.id, occurredAt: new Date(), note: await assignmentNote(tx, job.driverId, driver.name) } });
      await this.audit.record({ actorUserId: actor.id, action: job.driverId ? 'delivery.reassign' : 'delivery.assign', entityType: 'delivery_job', entityId: jobId, before: { driverId: job.driverId, status: job.status }, after: { driverId, status: 'ASSIGNED' } }, tx);
      return { job: updated, previousDriverId: job.driverId, changed: true, orderNumber: job.order.wcOrderNumber };
    });
    if (result.changed) {
      if (driver.userId) await this.notifications.notifyUser(driver.userId, 'delivery.assigned', result.orderNumber ? `New delivery #${result.orderNumber} assigned to you` : 'New delivery assigned to you', `delivery.assigned:${jobId}:${driverId}:${result.job.version}`, { deliveryJobId: jobId });
      if (result.previousDriverId && result.previousDriverId !== driverId) {
        const prev = await this.prisma.driver.findUnique({ where: { id: result.previousDriverId } });
        if (prev?.userId) await this.notifications.notifyUser(prev.userId, 'delivery.reassigned', 'A delivery was reassigned', `delivery.reassigned:${jobId}:${result.job.version}`);
      }
    }
    return result.job;
  }

  /**
   * Status update from staff or driver (online or replayed from the Android offline queue).
   * Idempotent on operationId; authorization and business rules are re-validated server side.
   */
  async updateStatus(actor: AuthUser, jobId: number, input: StatusUpdate, asDriver: boolean) {
    const replay = await this.prisma.deliveryEvent.findUnique({ where: { operationId: input.operationId } });
    if (replay) {
      if (replay.deliveryJobId !== jobId) throw new ConflictException('operationId already used for another delivery');
      return { replayed: true, job: await this.prisma.deliveryJob.findUniqueOrThrow({ where: { id: jobId } }) };
    }
    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    if (occurredAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('occurredAt is in the future');

    const out = await this.prisma.$transaction(async (tx) => {
      const job = await tx.deliveryJob.findUnique({ where: { id: jobId }, include: { order: { select: { wcOrderId: true, wcOrderNumber: true, paymentMethod: true } } } });
      if (!job) throw new NotFoundException('Delivery not found');
      if (asDriver && (actor.driverId == null || job.driverId !== actor.driverId)) throw new ForbiddenException('Not your delivery');
      if (input.expectedVersion !== undefined && input.expectedVersion !== job.version) throw new ConflictException('Delivery was changed by someone else; refresh and retry');
      const to = input.toStatus as DeliveryStatus;
      const check = canTransition(job.status, to, asDriver ? 'DRIVER' : 'STAFF');
      if (!check.ok) throw new ConflictException(check.reason);
      if (to === 'DELIVERED' && !(input.idVerified ?? job.idVerified)) throw new BadRequestException('Government ID (19+) must be verified before completing a delivery');
      if (to === 'FAILED' && !input.failureReason) throw new BadRequestException('failureReason is required');

      const data: Prisma.DeliveryJobUpdateInput = { status: to, version: { increment: 1 } };
      if (input.idVerified !== undefined) data.idVerified = input.idVerified;
      if (to === 'DELIVERED') data.deliveredAt = occurredAt;
      if (to === 'FAILED') data.failureReason = input.failureReason;
      if (to === 'READY') {
        data.driver = { disconnect: true };
        await tx.driverAssignment.updateMany({ where: { deliveryJobId: jobId, unassignedAt: null }, data: { unassignedAt: new Date(), reason: 'returned to queue' } });
      }
      const updated = await tx.deliveryJob.update({ where: { id: jobId }, data });
      await tx.deliveryEvent.create({ data: { deliveryJobId: jobId, fromStatus: job.status, toStatus: to, actorUserId: actor.id, note: input.note ?? null, operationId: input.operationId, occurredAt } });

      if ((to === 'DELIVERED' || to === 'FAILED' || to === 'RETURNED') && job.driverId) {
        const firstEvent = await tx.deliveryEvent.findFirst({ where: { deliveryJobId: jobId, toStatus: 'PICKED_UP' }, orderBy: { occurredAt: 'asc' } });
        await tx.driverDeliveryHistory.upsert({
          where: { driverId_deliveryJobId: { driverId: job.driverId, deliveryJobId: jobId } },
          create: { driverId: job.driverId, deliveryJobId: jobId, outcome: to, completedAt: occurredAt, durationMin: firstEvent ? Math.round((occurredAt.getTime() - firstEvent.occurredAt.getTime()) / 60000) : null },
          update: { outcome: to, completedAt: occurredAt },
        });
      }
      await this.audit.record({ actorUserId: actor.id, action: 'delivery.status', entityType: 'delivery_job', entityId: jobId, before: { status: job.status }, after: { status: to, operationId: input.operationId } }, tx);

      // Optional mapping of delivery outcome to WooCommerce (off by default; requires approval).
      // Freeze revenue, cost and profit for the owner at the moment the goods are handed over.
      if (to === 'DELIVERED') await freezeSnapshotFromCache(tx, job.orderId);
      // Stock leaves the shelf now (LEDGER mode); a failed or returned delivery deducts nothing.
      if (to === 'DELIVERED') await syncOrderStock(tx, this.ledger, job.orderId);

      if (to === 'DELIVERED') {
        const setting = await tx.deliverySetting.findUnique({ where: { key: 'push_completed_on_delivered' } });
        if (setting?.value === true) await this.queue.enqueueJob('PUSH_ORDER_STATUS', { wcOrderId: job.order.wcOrderId, status: 'completed', requestedBy: actor.id }, { dedupeKey: `deliver-complete:${jobId}`, tx });
      }
      return { job: updated, orderNumber: job.order.wcOrderNumber };
    });
    if (input.toStatus === 'DELIVERED') {
      // Tell the owner exactly which stock the order took: the driver's own sheet (with packs left) or the main stock.
      const sum = await orderStockSummary(this.prisma, out.job.orderId).catch(() => ({ driverName: null, text: '' }));
      await this.notifications.notifyRoles(['ADMINISTRATOR'], 'delivery.completed', `✅ #${out.orderNumber} delivered${sum.driverName ? ` by ${sum.driverName}` : ''} · stock updated`, `delivery.completed:${jobId}`, { orderId: out.job.orderId, body: sum.text || undefined });
    }
    if (input.toStatus === 'FAILED') await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER'], 'delivery.failed', `Delivery for order #${out.orderNumber} failed`, `delivery.failed:${jobId}:${input.operationId}`, { orderId: out.job.orderId });
    return { replayed: false, job: out.job };
  }

  /** Driver-safe projection: only what is needed to deliver. No costs, margins or customer history. */
  async driverView(jobId: number) {
    const job = await this.prisma.deliveryJob.findUniqueOrThrow({
      where: { id: jobId },
      include: { order: { include: { items: { where: { isBundleContainer: false }, select: { name: true, quantity: true } }, paymentRecon: true } } },
    });
    const o = job.order;
    const collect = o.paymentMethod === 'cod' && o.paymentRecon?.status !== 'RECEIVED' ? o.paymentRecon?.expectedAmount.toString() ?? o.total.toString() : null;
    return {
      id: job.id,
      version: job.version,
      status: job.status,
      orderNumber: o.wcOrderNumber,
      customerFirstName: (o.customerName ?? '').split(' ')[0] || null,
      customerPhone: o.customerPhone,
      deliveryAddress: o.deliveryAddress,
      instructions: job.instructions ?? o.customerNote,
      items: o.items,
      paymentMethod: o.paymentMethodTitle,
      amountToCollect: collect,
      idVerified: job.idVerified,
      scheduledFor: job.scheduledFor,
    };
  }
}

/** Sent to the customer (WhatsApp / SMS from the owner's phone) once a driver has the order; editable before sending. */
export const CUSTOMER_ASSIGNED_TEXT = 'Eta 1-2 hours. Driver will message you 15m before arriving . Please make sure check the packages and notify us if anything unusual within 24hrs. Thank you 😊';

@Controller()
export class DeliveriesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: DeliveriesService,
    private readonly audit: AuditService,
  ) {}

  // ── Staff ──
  @Get('deliveries')
  @RequirePermissions(P.DRIVERS_READ)
  async list(@Query(new ZodPipe(paginationSchema.extend({ status: z.enum(STATUSES).optional(), driverId: z.coerce.number().int().optional() }))) q: { page: number; pageSize: number; status?: DeliveryStatus; driverId?: number }) {
    const where = { status: q.status, driverId: q.driverId };
    const [items, total] = await Promise.all([
      this.prisma.deliveryJob.findMany({ where, include: { driver: { select: { id: true, name: true, phone: true } }, zone: { select: { id: true, name: true } }, suggestedDriver: { select: { id: true, name: true } }, order: { select: { id: true, wcOrderNumber: true, customerName: true, total: true, status: true, dateCreated: true, deliveryAddress: true, paymentMethodTitle: true } } }, orderBy: { id: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.deliveryJob.count({ where }),
    ]);
    // Counts per status for the board's tabs (not limited by the selected status).
    const byStatus = await this.prisma.deliveryJob.groupBy({ by: ['status'], where: q.driverId ? { driverId: q.driverId } : {}, _count: { _all: true } });
    const counts = Object.fromEntries(byStatus.map((b) => [b.status, b._count._all]));
    return { items, total, page: q.page, pageSize: q.pageSize, counts };
  }

  @Post('deliveries/:id/assign')
  @RequirePermissions(P.DELIVERIES_ASSIGN)
  @HttpCode(200)
  assign(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(assignSchema)) b: z.infer<typeof assignSchema>) {
    return this.svc.assign(u, id, b.driverId, b.reason);
  }

  @Post('deliveries/assign-bulk')
  @RequirePermissions(P.DELIVERIES_ASSIGN)
  @HttpCode(200)
  async assignBulk(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bulkAssignSchema)) b: z.infer<typeof bulkAssignSchema>) {
    const results = [];
    for (const id of b.deliveryJobIds) {
      try {
        results.push({ id, ok: true, job: await this.svc.assign(u, id, b.driverId) });
      } catch (err) {
        results.push({ id, ok: false, error: (err as Error).message });
      }
    }
    return { results };
  }

  @Post('deliveries/:id/status')
  @RequirePermissions(P.DELIVERIES_ASSIGN)
  @HttpCode(200)
  staffStatus(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(statusUpdateSchema)) b: StatusUpdate) {
    return this.svc.updateStatus(u, id, b, false);
  }

  /**
   * A ready-to-send message for the driver of a delivery (WhatsApp or SMS from the owner's phone): order number,
   * customer name and phone, address, products, amount to collect and the customer's note. The owner can edit it in
   * the app before sending. No costs or profit. Pass ?driverId to draft it for another driver.
   */
  @Get('deliveries/:id/driver-message')
  @RequirePermissions(P.DELIVERIES_ASSIGN)
  async driverMessage(@Param('id', new ZodPipe(idParam)) id: number, @Query(new ZodPipe(z.object({ driverId: z.coerce.number().int().positive().optional() }))) q: { driverId?: number }) {
    const job = await this.prisma.deliveryJob.findUnique({
      where: { id },
      include: {
        zone: { select: { name: true } },
        order: { select: { wcOrderNumber: true, customerName: true, customerPhone: true, deliveryAddress: true, total: true, refundTotal: true, paymentMethod: true, paymentMethodTitle: true, customerNote: true, items: { where: { isBundleContainer: false }, orderBy: { id: 'asc' }, select: { name: true, quantity: true } } } },
      },
    });
    if (!job) throw new NotFoundException('Unknown delivery');
    const driverId = q.driverId ?? job.driverId;
    const driver = driverId ? await this.prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true, phone: true, whatsapp: true } }) : null;
    return {
      driver,
      text: buildDriverMessage(job.order, job.zone?.name ?? null, driver?.name ?? null),
      customerNote: job.order.customerNote?.trim() || null,
      orderNumber: job.order.wcOrderNumber,
      // For the optional message to the customer after assigning (Paul, 2026-12-18).
      customer: { name: job.order.customerName ?? null, phone: job.order.customerPhone?.trim() || null },
      customerText: CUSTOMER_ASSIGNED_TEXT,
    };
  }

  /** Recomputes the zone and suggested driver (e.g. after editing zones). Assigns nothing. */
  @Post('deliveries/:id/suggestion')
  @RequirePermissions(P.DELIVERIES_ASSIGN)
  @HttpCode(200)
  async suggestion(@Param('id', new ZodPipe(idParam)) id: number) {
    const job = await this.prisma.deliveryJob.findUnique({ where: { id }, select: { id: true } });
    if (!job) throw new NotFoundException();
    const r = await this.prisma.$transaction((tx) => refreshSuggestion(tx, id));
    return { zone: r.zone, suggestedDriver: r.suggestedDriver, reason: r.suggestionReason };
  }

  /** Owner view after delivery: revenue, cost, profit, driver pay and stock left for each item. */
  @Get('deliveries/:id/settlement')
  @RequirePermissions(P.FINANCIALS_VIEW)
  async settlement(@Param('id', new ZodPipe(idParam)) id: number) {
    const job = await this.prisma.deliveryJob.findUnique({ where: { id }, select: { id: true } });
    if (!job) throw new NotFoundException();
    return this.prisma.$transaction((tx) => deliverySettlement(tx, id));
  }

  /** Delivered orders in a period with their frozen profit, newest first. */
  @Get('deliveries/settlements')
  @RequirePermissions(P.FINANCIALS_VIEW)
  async settlements(@Query(new ZodPipe(paginationSchema.extend({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }))) q: { page: number; pageSize: number; from?: string; to?: string }) {
    const where: Prisma.DeliveryJobWhereInput = { status: 'DELIVERED', deliveredAt: { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } };
    const [rows, total] = await Promise.all([
      this.prisma.deliveryJob.findMany({
        where,
        include: { driver: { select: { id: true, name: true } }, zone: { select: { name: true } }, order: { select: { id: true, wcOrderNumber: true, total: true, profitSnapshot: { select: { grossProfit: true, cogs: true, netProductRevenue: true, missingCostLines: true } } } } },
        orderBy: { deliveredAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.deliveryJob.count({ where }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((j) => ({
        deliveryJobId: j.id,
        orderId: j.order.id,
        orderNumber: j.order.wcOrderNumber,
        deliveredAt: j.deliveredAt,
        driver: j.driver?.name ?? null,
        zone: j.zone?.name ?? null,
        orderTotal: j.order.total.toString(),
        netProductRevenue: j.order.profitSnapshot?.netProductRevenue.toString() ?? null,
        cogs: j.order.profitSnapshot?.cogs.toString() ?? null,
        grossProfit: j.order.profitSnapshot?.grossProfit.toString() ?? null,
        missingCostLines: j.order.profitSnapshot?.missingCostLines ?? 0,
      })),
    };
  }

  @Get('deliveries/:id/events')
  @RequirePermissions(P.DRIVERS_READ)
  events(@Param('id', new ZodPipe(idParam)) id: number) {
    return this.prisma.deliveryEvent.findMany({ where: { deliveryJobId: id }, orderBy: { occurredAt: 'asc' } });
  }

  // ── Driver mode ──
  @Get('driver/deliveries')
  @RequirePermissions(P.DELIVERIES_OWN)
  async myDeliveries(@CurrentUser() u: AuthUser, @Query('scope') scope?: string) {
    if (u.driverId == null) throw new ForbiddenException('No driver profile linked to this account');
    const statuses: DeliveryStatus[] = scope === 'history' ? ['DELIVERED', 'FAILED', 'RETURNED'] : ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];
    const jobs = await this.prisma.deliveryJob.findMany({ where: { driverId: u.driverId, status: { in: statuses } }, orderBy: { id: scope === 'history' ? 'desc' : 'asc' }, take: 50, select: { id: true } });
    return { items: await Promise.all(jobs.map((j) => this.svc.driverView(j.id))) };
  }

  @Get('driver/deliveries/:id')
  @RequirePermissions(P.DELIVERIES_OWN)
  async myDelivery(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const job = await this.prisma.deliveryJob.findUnique({ where: { id }, select: { driverId: true } });
    if (!job || job.driverId !== u.driverId) throw new NotFoundException();
    return this.svc.driverView(id);
  }

  @Post('driver/deliveries/:id/status')
  @RequirePermissions(P.DELIVERIES_OWN)
  @HttpCode(200)
  async driverStatus(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(statusUpdateSchema)) b: StatusUpdate) {
    const r = await this.svc.updateStatus(u, id, b, true);
    return { replayed: r.replayed, delivery: await this.svc.driverView(id) };
  }

  /** GPS breadcrumbs: accepted only while the delivery is picked up / out for delivery. */
  @Post('driver/deliveries/:id/locations')
  @RequirePermissions(P.DELIVERIES_OWN)
  @HttpCode(204)
  async locations(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(locationSchema)) b: z.infer<typeof locationSchema>) {
    const job = await this.prisma.deliveryJob.findUnique({ where: { id } });
    if (!job || job.driverId !== u.driverId || u.driverId == null) throw new NotFoundException();
    if (!['PICKED_UP', 'OUT_FOR_DELIVERY'].includes(job.status)) throw new ConflictException('Location tracking is only accepted during an active delivery');
    await this.prisma.deliveryLocation.createMany({ data: b.points.map((p) => ({ deliveryJobId: id, driverId: u.driverId!, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6), accuracyM: p.accuracyM ?? null, recordedAt: new Date(p.recordedAt) })) });
  }

  // ── Drivers admin ──
  @Get('drivers')
  @RequirePermissions(P.DRIVERS_READ)
  async drivers() {
    // Deleted drivers (kept only for their delivery history) are hidden.
    const drivers = await this.prisma.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, include: { profile: true, vehicles: { where: { isActive: true } }, zones: { include: { zone: { select: { id: true, name: true } } } } }, orderBy: { name: 'asc' } });
    const active = await this.prisma.deliveryJob.groupBy({ by: ['driverId'], where: { status: { in: ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } }, _count: { _all: true } });
    const done = await this.prisma.driverDeliveryHistory.groupBy({ by: ['driverId', 'outcome'], _count: { _all: true } });
    // What each driver is carrying now, for the dispatch board.
    const current = await this.prisma.deliveryJob.findMany({
      where: { driverId: { not: null }, status: { in: ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } },
      select: { id: true, driverId: true, status: true, orderId: true, updatedAt: true, zone: { select: { name: true } }, order: { select: { wcOrderNumber: true, customerName: true, deliveryAddress: true, total: true, paymentMethod: true, paymentMethodTitle: true, _count: { select: { items: { where: { isBundleContainer: false } } } } } } },
      orderBy: { id: 'asc' },
      take: 300,
    });
    const today = new Date(Date.now() - 24 * 3600_000);
    const recent = await this.prisma.driverDeliveryHistory.groupBy({ by: ['driverId'], where: { outcome: 'DELIVERED', completedAt: { gte: today } }, _count: { _all: true } });
    const rows = {
      items: drivers.map(({ zones, ...d }) => ({
        ...d,
        deliveredLast24h: recent.find((r) => r.driverId === d.id)?._count._all ?? 0,
        current: current
          .filter((j) => j.driverId === d.id)
          .map((j) => {
            const a = (j.order.deliveryAddress ?? {}) as Record<string, string | undefined>;
            const pay = payKind(j.order.paymentMethod, j.order.paymentMethodTitle);
            return { jobId: j.id, orderId: j.orderId, orderNumber: j.order.wcOrderNumber, status: j.status, customerName: j.order.customerName, zone: j.zone?.name ?? null, address: [a.address_1, a.city, a.postcode].filter(Boolean).join(', ') || null, total: j.order.total.toFixed(2), payment: pay, items: j.order._count.items, since: j.updatedAt.toISOString() };
          }),
        zones: zones.map((z) => ({ id: z.zone.id, name: z.zone.name, isPrimary: z.isPrimary })).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name)),
        activeDeliveries: active.find((a) => a.driverId === d.id)?._count._all ?? 0,
        delivered: done.find((x) => x.driverId === d.id && x.outcome === 'DELIVERED')?._count._all ?? 0,
        failed: done.find((x) => x.driverId === d.id && x.outcome === 'FAILED')?._count._all ?? 0,
      })),
    };
    // Drivers carrying orders first (most orders on top), then the rest by name.
    rows.items.sort((a, b) => b.activeDeliveries - a.activeDeliveries || a.name.localeCompare(b.name));
    return rows;
  }

  @Post('drivers')
  @RequirePermissions(P.DRIVERS_MANAGE)
  async createDriver(@CurrentUser() u: AuthUser, @Body(new ZodPipe(driverCreateSchema)) b: z.infer<typeof driverCreateSchema>) {
    const created = await this.prisma.$transaction(async (tx) => {
      if (b.userId) {
        const roles = await tx.userRole.findMany({ where: { userId: b.userId }, include: { role: true } });
        if (!roles.some((r) => r.role.code === 'DRIVER')) throw new BadRequestException('Linked user must have the DRIVER role');
      }
      const d = await tx.driver.create({
        data: {
          name: b.name,
          phone: b.phone,
          whatsapp: b.whatsapp === undefined ? undefined : b.whatsapp?.trim() || null,
          email: b.email,
          userId: b.userId,
          profile: { create: { assignedArea: b.assignedArea } },
          vehicles: b.vehicle ? { create: b.vehicle } : undefined,
        },
        include: { profile: true, vehicles: true },
      });
      const zoneIds = [...b.zoneIds, ...(await zonesForCities(tx, b.cities))];
      await setDriverZones(tx, d.id, zoneIds);
      await this.audit.record({ actorUserId: u.id, action: 'driver.create', entityType: 'driver', entityId: d.id, after: { name: d.name, userId: d.userId, zoneIds, cities: b.cities } }, tx);
      return d;
    });
    if (b.zoneIds.length || b.cities.length) await this.refreshWaitingSuggestions();
    return created;
  }

  /**
   * How two drivers share stock.
   * MERGED: one stock sheet for both. The sheet belongs to one driver (the holder); partners point at it, and all their
   *   deliveries come off it. Joining someone who already shares joins that holder's sheet.
   * SEPARATE: each keeps their own sheet (and Google Sheet). They are a team: a delivery comes off the driver's own
   *   sheet, or a teammate's when only the teammate has that product. The app shows both stocks side by side.
   * null: no sharing; the driver goes back to their own sheet.
   */
  private async setStockShare(tx: Prisma.TransactionClient, id: number, withId: number | null, mode: 'MERGED' | 'SEPARATE') {
    const me = await tx.driver.findUnique({ where: { id }, select: { id: true, stockHolderId: true, stockPartnerId: true, sheetUrl: true } });
    if (!me) throw new NotFoundException('Unknown driver');
    // Leaving a separate-stock team: if this driver led it, the next driver leads it.
    const leaveTeam = async () => {
      if (me.stockPartnerId != null) await tx.driver.update({ where: { id }, data: { stockPartnerId: null } });
      const followers = await tx.driver.findMany({ where: { stockPartnerId: id }, select: { id: true }, orderBy: { id: 'asc' } });
      if (followers.length) {
        const lead = followers[0].id;
        await tx.driver.update({ where: { id: lead }, data: { stockPartnerId: null } });
        if (followers.length > 1) await tx.driver.updateMany({ where: { id: { in: followers.slice(1).map((f) => f.id) } }, data: { stockPartnerId: lead } });
      }
    };
    if (withId == null) {
      await leaveTeam();
      if (me.stockHolderId != null) await tx.driver.update({ where: { id }, data: { stockHolderId: null } });
      return;
    }
    const other = await tx.driver.findUnique({ where: { id: withId }, select: { id: true, stockHolderId: true, stockPartnerId: true, employmentStatus: true } });
    if (!other || other.employmentStatus === 'TERMINATED') throw new BadRequestException('Unknown driver to share stock with');
    if (mode === 'SEPARATE') {
      // Back to an own sheet (if merged before), then join the partner's team.
      if (me.stockHolderId != null) await tx.driver.update({ where: { id }, data: { stockHolderId: null } });
      const root = other.stockPartnerId ?? other.id;
      if (root === id) return; // already leading this team
      await leaveTeam();
      // A driver merged into someone else's sheet joins through that sheet's holder.
      const lead = other.stockHolderId != null && other.stockPartnerId == null ? other.stockHolderId : root;
      if (lead === id) return;
      await tx.driver.update({ where: { id }, data: { stockPartnerId: lead } });
      return;
    }
    const holder = other.stockHolderId ?? other.id;
    if (holder === id) return; // already the sheet everyone uses
    const left = await tx.driverPackMovement.groupBy({ by: ['wcProductId', 'wcVariationId'], where: { holderDriverId: id }, _sum: { quantityDelta: true } });
    const customs = await tx.driverCustomLine.count({ where: { holderDriverId: id, quantity: { not: 0 } } });
    if (me.stockHolderId == null && (left.some((l) => (l._sum.quantityDelta ?? 0) !== 0) || customs || me.sheetUrl)) {
      throw new BadRequestException('This driver has their own stock (or Google Sheet). Choose "Keep separate stock", or empty their sheet first to use one shared sheet.');
    }
    await leaveTeam();
    await tx.driver.updateMany({ where: { stockHolderId: id }, data: { stockHolderId: holder } });
    await tx.driver.update({ where: { id }, data: { stockHolderId: holder } });
  }

  /** Re-suggest drivers for deliveries still waiting for assignment after a driver's zones change. */
  private async refreshWaitingSuggestions() {
    const jobs = await this.prisma.deliveryJob.findMany({ where: { status: 'READY', driverId: null }, select: { id: true }, take: 200 });
    for (const j of jobs) await this.prisma.$transaction((tx) => refreshSuggestion(tx, j.id));
  }

  @Patch('drivers/:id')
  @RequirePermissions(P.DRIVERS_MANAGE)
  async updateDriver(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(driverUpdateSchema)) b: z.infer<typeof driverUpdateSchema>) {
    const before = await this.prisma.driver.findUnique({ where: { id }, include: { profile: true } });
    if (!before) throw new NotFoundException();
    const updated = await this.prisma.$transaction(async (tx) => {
      const d = await tx.driver.update({
        where: { id },
        data: {
          name: b.name,
          phone: b.phone,
          whatsapp: b.whatsapp === undefined ? undefined : b.whatsapp?.trim() || null,
          email: b.email,
          employmentStatus: b.employmentStatus,
          profile: { upsert: { create: { assignedArea: b.assignedArea ?? null, notes: b.notes ?? null }, update: { assignedArea: b.assignedArea, notes: b.notes } } },
        },
        include: { profile: true },
      });
      const zoneIds = b.zoneIds || b.cities ? [...(b.zoneIds ?? []), ...(await zonesForCities(tx, b.cities ?? []))] : undefined;
      if (zoneIds) await setDriverZones(tx, id, zoneIds);
      if (b.shareStockWith !== undefined) await this.setStockShare(tx, id, b.shareStockWith && b.shareStockWith !== id ? b.shareStockWith : null, b.shareMode ?? 'MERGED');
      await this.audit.record({ actorUserId: u.id, action: 'driver.update', entityType: 'driver', entityId: id, before, after: { ...d, zoneIds, cities: b.cities } }, tx);
      return d;
    });
    if (b.zoneIds || b.cities) await this.refreshWaitingSuggestions();
    return updated;
  }

  /**
   * Delete a driver. Refused while they still carry deliveries. A driver with past deliveries or pay
   * records is archived (hidden, zones removed, login disabled) so history and profit figures stay
   * correct; a driver with no history is removed completely.
   */
  @Delete('drivers/:id')
  @HttpCode(200)
  @RequirePermissions(P.DRIVERS_MANAGE)
  async deleteDriver(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const d = await this.prisma.driver.findUnique({ where: { id }, include: { zones: true } });
    if (!d || d.employmentStatus === 'TERMINATED') throw new NotFoundException();
    const carrying = await this.prisma.deliveryJob.count({ where: { driverId: id, status: { in: ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } });
    if (carrying) throw new ConflictException(`This driver still has ${carrying} delivery(ies) in progress. Reassign or finish them first.`);
    const [assignments, history, comp, pay, jobs] = await Promise.all([
      this.prisma.driverAssignment.count({ where: { driverId: id } }),
      this.prisma.driverDeliveryHistory.count({ where: { driverId: id } }),
      this.prisma.driverCompensation.count({ where: { driverId: id } }),
      this.prisma.driverPayment.count({ where: { driverId: id } }),
      this.prisma.deliveryJob.count({ where: { driverId: id } }),
    ]);
    const archived = assignments + history + comp + pay + jobs > 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryJob.updateMany({ where: { suggestedDriverId: id }, data: { suggestedDriverId: null } });
      await tx.driverZone.deleteMany({ where: { driverId: id } });
      if (d.userId) {
        // Only a driver-only login is turned off. Staff (admin, manager, warehouse) linked to a driver profile keep
        // their account: they just lose the driver role.
        const roles = await tx.userRole.findMany({ where: { userId: d.userId }, include: { role: true } });
        if (roles.every((r) => r.role.code === 'DRIVER')) {
          await tx.user.update({ where: { id: d.userId }, data: { status: 'DISABLED' } });
          await tx.userSession.updateMany({ where: { userId: d.userId, revokedAt: null }, data: { revokedAt: new Date() } });
        } else {
          await tx.userRole.deleteMany({ where: { userId: d.userId, role: { code: 'DRIVER' } } });
        }
      }
      if (archived) {
        await tx.driver.update({ where: { id }, data: { employmentStatus: 'TERMINATED', userId: null } });
      } else {
        await tx.deliveryLocation.deleteMany({ where: { driverId: id } });
        await tx.driver.delete({ where: { id } });
      }
      await this.audit.record({ actorUserId: u.id, action: archived ? 'driver.archive' : 'driver.delete', entityType: 'driver', entityId: id, before: { name: d.name, userId: d.userId, zoneIds: d.zones.map((z) => z.zoneId) } }, tx);
    });
    await this.refreshWaitingSuggestions();
    return { ok: true, archived };
  }

  @Get('drivers/:id/history')
  @RequirePermissions(P.DRIVERS_READ)
  history(@Param('id', new ZodPipe(idParam)) id: number) {
    return this.prisma.driverDeliveryHistory.findMany({ where: { driverId: id }, orderBy: { completedAt: 'desc' }, take: 200 });
  }

  @Get('drivers/:id/compensation')
  @RequirePermissions(P.FINANCIALS_VIEW)
  compensation(@Param('id', new ZodPipe(idParam)) id: number) {
    return this.prisma.driverCompensation.findMany({ where: { driverId: id }, orderBy: { periodDate: 'desc' }, take: 200 });
  }

  @Post('drivers/:id/compensation')
  @RequirePermissions(P.FINANCIALS_MANAGE)
  async addCompensation(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(compensationSchema)) b: z.infer<typeof compensationSchema>) {
    const amount = b.type === 'DEDUCTION' ? `-${b.amount}` : b.amount;
    const row = await this.prisma.driverCompensation.create({ data: { driverId: id, type: b.type, amount, periodDate: new Date(b.periodDate), deliveryJobId: b.deliveryJobId, note: b.note, createdBy: u.id } });
    await this.audit.record({ actorUserId: u.id, action: 'driver.compensation.add', entityType: 'driver', entityId: id, after: row });
    return row;
  }
}

@Module({ imports: [SynchronizationModule], providers: [DeliveriesService], controllers: [DeliveriesController, ZonesController, DriverOpsController], exports: [DeliveriesService] })
export class DeliveriesModule {}


/** The order as a short text for the driver (plain lines, works in WhatsApp and SMS). */
export function buildDriverMessage(
  o: { wcOrderNumber: string; customerName: string | null; customerPhone: string | null; deliveryAddress: unknown; total: { sub(v: unknown): { toFixed(n: number): string } }; refundTotal: unknown; paymentMethod: string | null; paymentMethodTitle: string | null; customerNote: string | null; items: { name: string; quantity: number }[] },
  zone: string | null,
  driverName: string | null,
): string {
  const a = (o.deliveryAddress ?? {}) as Record<string, string | undefined>;
  const address = [[a.address_1, a.address_2].filter(Boolean).join(' '), a.city, [a.state, a.postcode].filter(Boolean).join(' ')].filter((x) => x && x.trim()).join(', ');
  const due = o.total.sub(o.refundTotal ?? 0).toFixed(2);
  const method = (o.paymentMethod ?? '').toLowerCase();
  const pay = method === 'cod' ? `Collect $${due} cash` : method === 'bacs' ? `$${due} by e-Transfer (EMT): check it is received` : `$${due} (${o.paymentMethodTitle ?? o.paymentMethod ?? 'payment'})`;
  const lines = [
    `${driverName ? `Hi ${driverName}, ` : ''}new delivery #${o.wcOrderNumber}`,
    '',
    `Customer: ${o.customerName ?? '-'}`,
    ...(o.customerPhone ? [`Phone: ${o.customerPhone}`] : []),
    `Address: ${address || '-'}`,
    ...(zone ? [`Zone: ${zone}`] : []),
    ...(address ? [`Map: https://maps.google.com/?q=${encodeURIComponent(address)}`] : []),
    '',
    'Items:',
    ...o.items.map((i) => `- ${i.quantity} x ${i.name.replace(/\s+/g, ' ').trim()}`),
    '',
    `Payment: ${pay}`,
    ...(o.customerNote?.trim() ? [`Note: ${o.customerNote.trim()}`] : []),
  ];
  return lines.join('\n');
}
