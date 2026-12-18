import { bonusHistory } from '../customers/loyalty';
import { reportMinutes, torontoClock } from '../reports/driver-stock-report';
import { dayBounds, runDailyReport } from '../reports/daily-report';

/** "21:15" → minutes since midnight. */
function hhmm(v: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { GRAM_SCALE, poolFactor, reservedByItem } from '../inventory/stock-units';
import { env } from '../config/env';
import { syncWebsiteCities } from '../deliveries/website-cities';
import { syncAllGoogleSheets } from '../inventory/driver-sheet-sync';
import { parseWooOrder, WooApiError, WooClient, WooOrderDataError } from '../woocommerce/woo-client';
import { wooOrderSchema, wooProductSchema, wooCustomerSchema, wooGmt } from '../woocommerce/woo-schemas';
import { normalizeOrder } from '../woocommerce/order-mapper';
import { emailHash, OrderSyncService } from './order-sync.service';
import { ProductSyncService } from './product-sync.service';
import { NotificationsService } from '../notifications/notifications.service';

export const MAX_WEBHOOK_ATTEMPTS = 8;

/** Exponential backoff: 1, 2, 4 … minutes, capped at 6 hours. */
export function backoffMs(attempt: number): number {
  return Math.min(2 ** Math.max(0, attempt - 1) * 60_000, 6 * 3600_000);
}

export class PermanentSyncError extends Error {}

export interface TickSummary {
  runId: string;
  webhooks: { processed: number; failed: number };
  jobs: { processed: number; failed: number };
  reconcile: string | null;
  durationMs: number;
}

export const WEBHOOK_TOPICS = ['order.created', 'order.updated', 'order.deleted', 'product.created', 'product.updated', 'customer.updated'] as const;

/**
 * Durable MySQL-backed queue. No permanent worker: the Hostinger cron calls /internal/cron/tick
 * every minute and this service drains a bounded batch within a time budget, then returns.
 * Rows are claimed with SELECT … FOR UPDATE SKIP LOCKED so overlapping ticks never double-process.
 */
@Injectable()
export class SyncQueueService {
  private readonly log = new Logger(SyncQueueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly woo: WooClient,
    private readonly orders: OrderSyncService,
    private readonly products: ProductSyncService,
    private readonly notifications: NotificationsService,
    private readonly ledger: InventoryLedgerService,
  ) {}

  async tick(now = new Date()): Promise<TickSummary> {
    const started = Date.now();
    const runId = randomUUID();
    const deadline = started + env().SYNC_TICK_BUDGET_MS;
    const webhooks = { processed: 0, failed: 0 };
    const jobs = { processed: 0, failed: 0 };

    while (Date.now() < deadline) {
      const batch = await this.claimWebhookEvents(env().SYNC_BATCH_SIZE);
      if (!batch.length) break;
      for (const id of batch) {
        if (Date.now() >= deadline) break;
        (await this.processWebhookEvent(id)) ? webhooks.processed++ : webhooks.failed++;
      }
    }
    while (Date.now() < deadline) {
      const batch = await this.claimJobs(env().SYNC_BATCH_SIZE);
      if (!batch.length) break;
      for (const id of batch) {
        if (Date.now() >= deadline) break;
        (await this.processJob(id)) ? jobs.processed++ : jobs.failed++;
      }
    }
    const reconcile = Date.now() < deadline ? await this.scheduleReconciliation(now) : null;
    // Website in/out of stock follows the app's counts (every 5 minutes; edits in the app also trigger it at once).
    if (Date.now() < deadline && now.getUTCMinutes() % 5 === 0) {
      try {
        await this.pushStockStatusDiffs();
      } catch (err) {
        this.log.warn(`stock status compare failed: ${err instanceof Error ? err.message : err}`);
      }
    }
    // Drivers' Google Sheets (back on 2026-12-18): read every 30 minutes, as a job so a slow download never holds up this tick.
    if (Date.now() < deadline) {
      const linked = await this.prisma.driver.count({ where: { sheetUrl: { not: null } } });
      if (linked) await this.enqueueJob('SYNC_DRIVER_SHEETS', {}, { dedupeKey: `driver-sheets:${Math.floor(now.getTime() / 1_800_000)}`, priority: 6 });
    }
    // 9:15 PM Toronto: remind admins to finish the day's open orders; 9:30 PM: the daily report by email.
    if (Date.now() < deadline) {
      const clock = torontoClock(now);
      if (clock.minutes >= hhmm(env().ORDERS_REMINDER_TIME, 21 * 60 + 15) && clock.minutes < reportMinutes() + 60) await this.enqueueJob('ORDERS_REMINDER', { date: clock.date }, { dedupeKey: `orders-reminder:${clock.date}`, priority: 7 });
      if (clock.minutes >= reportMinutes()) await this.enqueueJob('DRIVER_STOCK_REPORT', { date: clock.date }, { dedupeKey: `driver-stock-report:${clock.date}`, priority: 7 });
    }
    const webhookSetup = Date.now() < deadline ? await this.ensureWebhooks(now) : null;

    await this.prisma.synchronizationLog.create({
      data: { runId, kind: 'CRON_TICK', startedAt: new Date(started), finishedAt: new Date(), processed: webhooks.processed + jobs.processed, succeeded: webhooks.processed + jobs.processed, failed: webhooks.failed + jobs.failed, summary: { webhooks, jobs, reconcile, webhookSetup } },
    });
    return { runId, webhooks, jobs, reconcile, durationMs: Date.now() - started };
  }

  /**
   * Evening reminder (Paul, 2026-12-17): before the daily report, tell admins how many of today's orders are not
   * finished yet (delivered but not completed, still with a driver, or waiting for a driver), so the report is complete.
   */
  async remindOpenOrders(date: string): Promise<{ open: number }> {
    const { from, to } = dayBounds(date);
    const open = await this.prisma.orderCache.findMany({
      where: { status: { in: ['processing', 'on-hold', 'pending'] }, dateCreated: { lt: to, gte: new Date(from.getTime() - 6 * 86400_000) } },
      select: { deliveryJob: { select: { status: true } } },
    });
    const delivered = open.filter((o) => o.deliveryJob?.status === 'DELIVERED').length;
    const out = open.filter((o) => o.deliveryJob && ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(o.deliveryJob.status)).length;
    const waiting = open.filter((o) => !o.deliveryJob || o.deliveryJob.status === 'READY').length;
    const phone = await this.prisma.manualSale.count({ where: { status: 'PENDING', createdAt: { lt: to } } });
    const total = delivered + out + waiting + phone;
    if (total === 0) return { open: 0 };
    const parts = [delivered && `${delivered} delivered, not completed`, out && `${out} still with drivers`, waiting && `${waiting} without a driver`, phone && `${phone} phone orders not delivered`].filter(Boolean).join(' · ');
    await this.notifications.notifyRoles(['ADMINISTRATOR'], 'orders.reminder', `⏰ ${total} orders to finish before the daily report`, `orders.reminder:${date}`, { body: `${parts}. Open Orders and complete them so tonight's report is right.` });
    return { open: total };
  }

  async enqueueJob(type: string, payload: Prisma.InputJsonValue, opts: { dedupeKey?: string; priority?: number; createdBy?: number | null; tx?: Prisma.TransactionClient } = {}) {
    const db = opts.tx ?? this.prisma;
    if (opts.dedupeKey) {
      const existing = await db.synchronizationJob.findUnique({ where: { dedupeKey: opts.dedupeKey } });
      if (existing) return existing;
    }
    return db.synchronizationJob.create({ data: { type, payload, dedupeKey: opts.dedupeKey ?? null, priority: opts.priority ?? 5, createdBy: opts.createdBy ?? null } });
  }

  private async claimWebhookEvents(limit: number): Promise<number[]> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM webhook_events
        WHERE (status IN ('RECEIVED','FAILED') AND next_attempt_at <= NOW(3))
           OR (status = 'PROCESSING' AND locked_until < NOW(3))
        ORDER BY id ASC LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
      const ids = rows.map((r) => Number(r.id));
      if (ids.length) {
        await tx.webhookEvent.updateMany({ where: { id: { in: ids } }, data: { status: 'PROCESSING', lockedUntil: new Date(Date.now() + 120_000), attempts: { increment: 1 } } });
      }
      return ids;
    });
  }

  private async claimJobs(limit: number): Promise<number[]> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM synchronization_jobs
        WHERE (status IN ('PENDING','FAILED') AND next_attempt_at <= NOW(3))
           OR (status = 'RUNNING' AND locked_until < NOW(3))
        ORDER BY priority ASC, id ASC LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
      const ids = rows.map((r) => Number(r.id));
      if (ids.length) {
        await tx.synchronizationJob.updateMany({ where: { id: { in: ids } }, data: { status: 'RUNNING', lockedUntil: new Date(Date.now() + 120_000), attempts: { increment: 1 } } });
      }
      return ids;
    });
  }

  async processWebhookEvent(id: number): Promise<boolean> {
    const ev = await this.prisma.webhookEvent.findUniqueOrThrow({ where: { id } });
    try {
      const status = await this.handleWebhook(ev.topic, ev.payload);
      await this.prisma.webhookEvent.update({ where: { id }, data: { status, processedAt: new Date(), lockedUntil: null, lastError: null } });
      return true;
    } catch (err) {
      const permanent = err instanceof PermanentSyncError || err instanceof WooOrderDataError || (err instanceof WooApiError && !err.retryable);
      const dead = permanent || ev.attempts >= MAX_WEBHOOK_ATTEMPTS;
      const message = (err as Error).message.slice(0, 1000);
      await this.prisma.webhookEvent.update({
        where: { id },
        data: { status: dead ? 'DEAD' : 'FAILED', lastError: message, lockedUntil: null, nextAttemptAt: new Date(Date.now() + backoffMs(ev.attempts)) },
      });
      await this.prisma.synchronizationFailure.create({ data: { webhookEventId: id, error: message, attempt: ev.attempts } });
      if (dead) await this.notifications.notifyRoles(['ADMINISTRATOR'], 'sync.failure', 'Sync event failed permanently', `sync.dead.webhook:${id}`);
      return false;
    }
  }

  private async handleWebhook(topic: string, payload: unknown): Promise<'PROCESSED' | 'IGNORED'> {
    const [resource, action] = topic.split('.');
    if (resource === 'order') {
      const id = (payload as { id?: unknown })?.id;
      if (typeof id !== 'number') throw new PermanentSyncError('order payload without numeric id');
      if (action === 'deleted') {
        // Trashed/deleted in WooCommerce: mark cached copy, keep history (never hard-delete business data).
        const order = await this.prisma.orderCache.findUnique({ where: { wcOrderId: id } });
        if (order && order.status !== 'trash') {
          await this.prisma.$transaction([
            this.prisma.orderCache.update({ where: { id: order.id }, data: { status: 'trash' } }),
            this.prisma.orderStatusHistory.create({ data: { orderId: order.id, fromStatus: order.status, toStatus: 'trash', source: 'WOOCOMMERCE' } }),
          ]);
        }
        return 'PROCESSED';
      }
      const source = env().WOO_REFETCH_ON_WEBHOOK && this.woo.configured ? await this.woo.getOrder(id) : this.parseOrThrow(wooOrderSchema, payload);
      await this.orders.apply(normalizeOrder(source));
      return 'PROCESSED';
    }
    if (resource === 'product') {
      const p = this.parseOrThrow(wooProductSchema, payload);
      await this.products.applyProduct(p, this.woo.configured);
      return 'PROCESSED';
    }
    if (resource === 'customer') {
      const c = this.parseOrThrow(wooCustomerSchema, payload);
      const name = `${c.first_name} ${c.last_name}`.trim();
      await this.prisma.customerReferenceRecord.updateMany({ where: { wcCustomerId: c.id }, data: { displayName: name || undefined, syncedAt: new Date() } });
      return 'PROCESSED';
    }
    return 'IGNORED';
  }

  private parseOrThrow<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { message: string } } }, payload: unknown): T {
    const r = schema.safeParse(payload);
    if (!r.success) throw new PermanentSyncError(`Invalid payload: ${r.error.message.slice(0, 500)}`);
    return r.data;
  }

  /**
   * Runs one queued job right away (e.g. the owner tapped Complete) instead of waiting for the next cron tick.
   * Claims it the same way the tick does, so the tick never runs it twice. Returns null if someone else holds it.
   */
  async runNow(id: number): Promise<boolean | null> {
    const claimed = await this.prisma.synchronizationJob.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'RUNNING', lockedUntil: new Date(Date.now() + 120_000), attempts: { increment: 1 } },
    });
    if (!claimed.count) return null;
    return this.processJob(id);
  }

  async processJob(id: number): Promise<boolean> {
    const job = await this.prisma.synchronizationJob.findUniqueOrThrow({ where: { id } });
    try {
      await this.handleJob(job.type, job.payload as Record<string, unknown>);
      await this.prisma.synchronizationJob.update({ where: { id }, data: { status: 'DONE', finishedAt: new Date(), lockedUntil: null, lastError: null } });
      return true;
    } catch (err) {
      const permanent = err instanceof PermanentSyncError || err instanceof WooOrderDataError || (err instanceof WooApiError && !err.retryable);
      const dead = permanent || job.attempts >= job.maxAttempts;
      const message = (err as Error).message.slice(0, 1000);
      await this.prisma.synchronizationJob.update({ where: { id }, data: { status: dead ? 'DEAD' : 'FAILED', lastError: message, lockedUntil: null, nextAttemptAt: new Date(Date.now() + backoffMs(job.attempts)) } });
      await this.prisma.synchronizationFailure.create({ data: { jobId: id, error: message, attempt: job.attempts } });
      if (dead) await this.notifications.notifyRoles(['ADMINISTRATOR'], 'sync.failure', 'Sync job failed permanently', `sync.dead.job:${id}`);
      return false;
    }
  }

  private async handleJob(type: string, p: Record<string, unknown>): Promise<void> {
    switch (type) {
      case 'PULL_ORDER':
        await this.orders.apply(normalizeOrder(await this.woo.getOrder(Number(p.wcOrderId))));
        return;
      case 'PUSH_ORDER_STATUS': {
        const updated = await this.woo.updateOrderStatus(Number(p.wcOrderId), String(p.status));
        if (updated.status !== p.status) throw new Error(`WooCommerce kept status ${updated.status}`);
        await this.orders.apply(normalizeOrder(updated));
        return;
      }
      case 'PUSH_ORDER_NOTE': {
        const note = await this.prisma.orderNote.findUniqueOrThrow({ where: { id: Number(p.noteId) }, include: { order: true } });
        if (note.wcNoteId) return; // already pushed (idempotent)
        const created = await this.woo.addOrderNote(note.order.wcOrderId, note.body, false);
        await this.prisma.orderNote.update({ where: { id: note.id }, data: { wcNoteId: created.id } });
        return;
      }
      case 'PUSH_STOCK_STATUS': {
        const status = p.stockStatus === 'outofstock' ? 'outofstock' : 'instock';
        await this.woo.updateStockStatus(Number(p.wcProductId), Number(p.wcVariationId ?? 0), status);
        const verify = await this.woo.getStock(Number(p.wcProductId), Number(p.wcVariationId ?? 0));
        if (verify.stock_status !== status) throw new Error(`Stock status verification failed: ${verify.stock_status}`);
        if (p.adjustmentId) await this.prisma.stockAdjustment.update({ where: { id: Number(p.adjustmentId) }, data: { wooVerifiedValue: verify.stock_status } });
        // Keep the local catalogue copy in step so the next comparison does not push again.
        if (Number(p.wcVariationId ?? 0)) await this.prisma.productVariationCache.updateMany({ where: { wcVariationId: Number(p.wcVariationId) }, data: { stockStatus: verify.stock_status } });
        else await this.prisma.productCache.updateMany({ where: { wcProductId: Number(p.wcProductId) }, data: { stockStatus: verify.stock_status } });
        return;
      }
      case 'RECONCILE_ORDERS':
        await this.reconcileOrders({ sinceDays: typeof p.sinceDays === 'number' ? p.sinceDays : undefined });
        return;
      case 'SYNC_DRIVER_SHEETS': {
        const r = await syncAllGoogleSheets(this.prisma);
        const bad = r.filter((x) => x.status === 'error');
        if (bad.length) this.log.warn(`driver sheets: ${bad.map((x) => `#${x.holderId} ${x.error}`).join('; ')}`);
        return;
      }
      case 'DRIVER_STOCK_REPORT': {
        const r = await runDailyReport(this.prisma, { scheduled: true, date: typeof p.date === 'string' ? p.date : undefined });
        if (r.error) this.log.warn(`daily report: ${r.error}`);
        return;
      }
      case 'ORDERS_REMINDER':
        await this.remindOpenOrders(typeof p.date === 'string' ? p.date : torontoClock(new Date()).date);
        return;
      case 'SYNC_WEBSITE_CITIES':
        await syncWebsiteCities(this.prisma);
        return;
      case 'IMPORT_CUSTOMERS':
        await this.importCustomers(typeof p.startPage === 'number' && p.startPage > 1 ? p.startPage : 1);
        return;
      case 'RECONCILE_PRODUCTS': {
        const r = await this.products.reconcile();
        // A big catalogue (e.g. right after connecting a website) continues on the next tick.
        if (r.more) await this.enqueueJob('RECONCILE_PRODUCTS', {}, { dedupeKey: `reconcile-products:more:${Date.now()}`, priority: 9 });
        return;
      }
      default:
        throw new PermanentSyncError(`Unknown job type ${type}`);
    }
  }

  /**
   * Brings every website customer account into the app (also those who never ordered), with email, phone,
   * city, registration date and loyalty points. Matches existing records by customer id, then by email.
   */
  /**
   * Imports website accounts a few pages per run (gentle on the shared host); when more remain it queues the next
   * pages as a follow-up job, so a large customer list is spread over several cron ticks.
   */
  async importCustomers(startPage = 1): Promise<{ imported: number; nextPage: number | null }> {
    if (!this.woo.configured) return { imported: 0, nextPage: null };
    let imported = 0;
    const PAGES_PER_RUN = 4;
    let nextPage: number | null = null;
    for (let page = startPage; page < startPage + PAGES_PER_RUN && page <= 400; page++) {
      const rows = await this.woo.listCustomers(page, 50);
      for (const c of rows) {
        const id = Number(c.id);
        const email = typeof c.email === 'string' && c.email ? c.email.trim() : null;
        if (!id || !email) continue;
        const billing = (c.billing ?? {}) as Record<string, string>;
        const shipping = (c.shipping ?? {}) as Record<string, string>;
        const meta = Array.isArray(c.meta_data) ? (c.meta_data as { key: string; value: unknown }[]) : [];
        const pointsRaw = meta.find((m) => m.key === 'wps_wpr_points')?.value;
        const points = pointsRaw != null && pointsRaw !== '' && Number.isFinite(Number(pointsRaw)) ? Math.round(Number(pointsRaw)) : null;
        const name = `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || `${billing.first_name ?? ''} ${billing.last_name ?? ''}`.trim() || null;
        const bonus = bonusHistory(meta.find((m) => m.key === 'points_details')?.value);
        const bonusAt = bonus[0]?.date ? new Date(bonus[0].date.replace(' ', 'T') + 'Z') : null;
        const data = {
          bonusCount: bonus.length,
          bonusLastAt: bonusAt && !Number.isNaN(bonusAt.getTime()) ? bonusAt : null,
          email: email.slice(0, 191),
          ...(billing.phone ? { phone: billing.phone.slice(0, 40) } : {}),
          ...((shipping.city || billing.city) ? { city: (shipping.city || billing.city).slice(0, 120) } : {}),
          registeredAt: wooGmt(typeof c.date_created_gmt === 'string' ? c.date_created_gmt : null),
          points,
          syncedAt: new Date(),
        };
        const hash = emailHash(email, 0);
        const existing = (await this.prisma.customerReferenceRecord.findUnique({ where: { wcCustomerId: id } })) ?? (await this.prisma.customerReferenceRecord.findUnique({ where: { emailHash: hash } }));
        if (existing) {
          await this.prisma.customerReferenceRecord.update({ where: { id: existing.id }, data: { ...data, displayName: existing.displayName ?? name, wcCustomerId: existing.wcCustomerId ?? id } });
        } else {
          await this.prisma.customerReferenceRecord.create({ data: { ...data, emailHash: hash, wcCustomerId: id, displayName: name } });
        }
        imported++;
      }
      if (rows.length < 50) {
        nextPage = null;
        break;
      }
      nextPage = page + 1;
    }
    if (nextPage) await this.enqueueJob('IMPORT_CUSTOMERS', { startPage: nextPage }, { dedupeKey: `import-customers:${Date.now()}:p${nextPage}`, priority: 9 });
    return { imported, nextPage };
  }

  /**
   * The app no longer writes stock to the website (owner decision 2026-12-15: WordPress is only for adding
   * products; quantities live in the app). Kept as a switch point so the push code stays testable.
   */
  async autoWebsiteStock(): Promise<boolean> {
    if (process.env.WEBSITE_STOCK_SYNC !== 'true') return false;
    const s = await this.prisma.businessSetting.findUnique({ where: { key: 'inventory.autoWebsiteStock' } });
    return s?.value === true;
  }

  /**
   * Compares what the website shows with the app's counts and queues a verified stock status update for each
   * difference. Only counted items take part (an uncounted 0 means "unknown", never "sold out"). A variation
   * that draws from a weight pool is in stock while the pool, minus stock reserved by undelivered orders,
   * still holds at least one piece of that weight.
   */
  async pushStockStatusDiffs(): Promise<{ queued: number }> {
    if (!this.woo.writeEnabled || !(await this.autoWebsiteStock()) || (await this.ledger.mode()) !== 'LEDGER') return { queued: 0 };
    const counted = new Set((await this.prisma.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId));
    if (!counted.size) return { queued: 0 };
    const items = await this.prisma.inventoryItem.findMany();
    const reserved = await reservedByItem(this.prisma as never);
    const [vars, prods] = await Promise.all([this.prisma.productVariationCache.findMany({ select: { wcVariationId: true, stockStatus: true } }), this.prisma.productCache.findMany({ select: { wcProductId: true, type: true, stockStatus: true } })]);
    let queued = 0;
    for (const it of items) {
      if (it.wcVariationId === 0 && items.some((x) => x.poolItemId === it.id)) continue; // the pool itself is not a website product
      const pooled = it.poolItemId != null && it.gramsPerUnit != null;
      const source = pooled ? items.find((x) => x.id === it.poolItemId) : it;
      if (!source || !counted.has(source.id)) continue;
      const need = pooled ? poolFactor(source.unit, it.gramsPerUnit!) : 1;
      const free = source.onHand - (reserved.get(source.id) ?? 0);
      const wanted = free >= need ? 'instock' : 'outofstock';
      const current = it.wcVariationId ? vars.find((v) => v.wcVariationId === it.wcVariationId)?.stockStatus : prods.find((p) => p.wcProductId === it.wcProductId && p.type === 'simple')?.stockStatus;
      if (!current) continue;
      const showsInStock = current !== 'outofstock';
      if (showsInStock === (wanted === 'instock')) continue;
      await this.enqueueJob('PUSH_STOCK_STATUS', { wcProductId: it.wcProductId, wcVariationId: it.wcVariationId, stockStatus: wanted, auto: true }, { dedupeKey: `auto-stock:${it.id}:${wanted}:${source.version}:${reserved.get(source.id) ?? 0}`, priority: 3 });
      queued++;
    }
    return { queued };
  }

  /**
   * Incremental pull of orders modified since the checkpoint (catches missed or disabled webhooks).
   * One order that fails to save is recorded and skipped, so it cannot block every later order; the
   * checkpoint then stops just before that order, so the next run tries it again.
   * `sinceDays` (manual "sync orders now") re-reads a fixed window instead and keeps the checkpoint.
   */
  async reconcileOrders(opts: { sinceDays?: number } = {}): Promise<{ pulled: number; failed: number }> {
    if (!this.woo.configured) return { pulled: 0, failed: 0 };
    const manual = typeof opts.sinceDays === 'number' && opts.sinceDays > 0;
    const cp = manual ? null : await this.prisma.synchronizationCheckpoint.findUnique({ where: { name: 'orders.modified_after' } });
    const since = manual ? new Date(Date.now() - opts.sinceDays! * 86400_000) : cp ? new Date(cp.value) : new Date(Date.now() - 3 * 86400_000);
    let page = 1;
    let pulled = 0;
    let failed = 0;
    let maxModified = since;
    let firstFailedModified: Date | null = null;
    for (;;) {
      const rows = await this.woo.listOrdersModifiedAfter(since, page, 50);
      for (const o of rows) {
        try {
          const n = normalizeOrder(parseWooOrder(o));
          await this.orders.apply(n);
          if (n.dateModified > maxModified) maxModified = n.dateModified;
          pulled++;
        } catch (err) {
          failed++;
          const id = (o as { id?: unknown }).id;
          const message = `Order ${String(id)}: ${(err as Error).message}`.slice(0, 1000);
          this.log.warn(`reconcile skipped ${message}`);
          await this.prisma.synchronizationFailure.create({ data: { error: message, attempt: 1 } });
          const modified = new Date(`${String((o as { date_modified_gmt?: unknown }).date_modified_gmt ?? '').replace(/Z?$/, 'Z')}`);
          if (!Number.isNaN(modified.getTime()) && (!firstFailedModified || modified < firstFailedModified)) firstFailedModified = modified;
        }
      }
      if (rows.length < 50 || page >= 10) break;
      page++;
    }
    if (!manual) {
      let next = maxModified;
      if (firstFailedModified) next = new Date(Math.max(since.getTime(), Math.min(maxModified.getTime(), firstFailedModified.getTime() - 1000)));
      await this.prisma.synchronizationCheckpoint.upsert({ where: { name: 'orders.modified_after' }, create: { name: 'orders.modified_after', value: next.toISOString() }, update: { value: next.toISOString() } });
    }
    return { pulled, failed };
  }

  /** Enqueues the periodic safety-net pulls (orders every 30 min, products every 6 h, customers daily by default). */
  /**
   * Makes sure one active WooCommerce webhook per topic points at this API. Runs at most once an
   * hour, only with WOO_MANAGE_WEBHOOKS=true. Never edits or deletes webhooks it did not create.
   */
  async ensureWebhooks(now = new Date(), force = false): Promise<string | null> {
    const e = env();
    if (!this.woo.configured || !e.WOO_MANAGE_WEBHOOKS || !e.WOO_WEBHOOK_SECRET) return null;
    const key = 'woo.webhooks.lastCheck';
    const last = await this.prisma.systemSetting.findUnique({ where: { key } });
    const lastAt = (last?.value as { at?: string; site?: string } | null)?.at;
    const site = e.WOO_BASE_URL ?? '';
    // Hourly check, and at once when the connected website changed since the last check.
    const sameSite = (last?.value as { site?: string } | null)?.site === site;
    if (!force && lastAt && sameSite && now.getTime() - new Date(lastAt).getTime() < 3_600_000) return null;
    const deliveryUrl = `${e.PUBLIC_API_URL.replace(/\/+$/, '')}/webhooks/woocommerce`;
    let result: string;
    try {
      const existing = await this.woo.listWebhooks();
      const have = new Set(existing.filter((w) => w.delivery_url === deliveryUrl && w.status === 'active').map((w) => w.topic));
      const created: string[] = [];
      for (const topic of WEBHOOK_TOPICS) {
        if (have.has(topic)) continue;
        await this.woo.createWebhook({ name: `Omybuds Manager ${topic}`, topic, delivery_url: deliveryUrl, secret: e.WOO_WEBHOOK_SECRET });
        created.push(topic);
      }
      result = created.length ? `created ${created.join(', ')}` : 'all present';
    } catch (err) {
      result = `failed: ${(err as Error).message.slice(0, 200)}`;
      this.log.warn(`Webhook setup ${result}`);
    }
    await this.prisma.systemSetting.upsert({ where: { key }, create: { key, value: { at: now.toISOString(), result, site } }, update: { value: { at: now.toISOString(), result, site } } });
    return result;
  }

  private async scheduleReconciliation(now: Date): Promise<string | null> {
    if (!this.woo.configured) return null;
    // Webhooks bring changes at once; these pulls only catch anything missed, so they run sparsely to keep load on
    // the shared website host low (intervals in env: RECONCILE_ORDERS_MINUTES, RECONCILE_PRODUCTS_HOURS, IMPORT_CUSTOMERS_HOURS).
    const e = env();
    const slotOrders = Math.floor(now.getTime() / (e.RECONCILE_ORDERS_MINUTES * 60_000));
    const slotProducts = Math.floor(now.getTime() / (e.RECONCILE_PRODUCTS_HOURS * 3_600_000));
    const slotCustomers = Math.floor(now.getTime() / (e.IMPORT_CUSTOMERS_HOURS * 3_600_000));
    await this.enqueueJob('RECONCILE_ORDERS', {}, { dedupeKey: `reconcile-orders:${e.RECONCILE_ORDERS_MINUTES}:${slotOrders}`, priority: 8 });
    await this.enqueueJob('RECONCILE_PRODUCTS', {}, { dedupeKey: `reconcile-products:${e.RECONCILE_PRODUCTS_HOURS}:${slotProducts}`, priority: 9 });
    await this.enqueueJob('IMPORT_CUSTOMERS', {}, { dedupeKey: `import-customers:${e.IMPORT_CUSTOMERS_HOURS}:${slotCustomers}`, priority: 9 });
    await this.enqueueJob('SYNC_WEBSITE_CITIES', {}, { dedupeKey: `website-cities:${Math.floor(now.getTime() / 86_400_000)}`, priority: 9 });
    return `orders:${slotOrders}`;
  }
}
