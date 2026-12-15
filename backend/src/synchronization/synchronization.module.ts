import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { SkipThrottle } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { env } from '../config/env';
import { AuthedRequest, AuthUser, CurrentUser, Public, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, ZodPipe } from '../common/validation';
import { AuditService } from '../audit/audit.service';
import { WooClient } from '../woocommerce/woo-client';
import { isWooPing, verifyWooSignature } from '../woocommerce/woo-signature';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { OrderSyncService } from './order-sync.service';
import { ProductSyncService } from './product-sync.service';
import { SyncQueueService } from './sync-queue.service';

const ALLOWED_TOPICS = /^(order|product|customer)\.(created|updated|deleted|restored)$/;

export function webhookDedupeKey(topic: string, payload: Record<string, unknown>, raw: Buffer): string {
  const id = payload.id ?? '';
  const modified = payload.date_modified_gmt ?? payload.date_modified ?? '';
  const basis = modified ? `${topic}|${id}|${modified}` : `${topic}|${id}|${createHash('sha256').update(raw).digest('hex')}`;
  return createHash('sha256').update(basis).digest('hex');
}

@Controller()
export class WebhooksController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * WooCommerce webhook receiver. Verifies the HMAC signature on the raw body, validates the
   * topic, stores the event (idempotent on dedupe key) and returns 200 quickly. Processing
   * happens later in the cron tick, so WooCommerce delivery never waits on business logic.
   */
  @Public()
  @SkipThrottle()
  @Post('webhooks/woocommerce')
  @HttpCode(200)
  async receive(@Req() req: AuthedRequest & { rawBody?: Buffer }, @Headers() headers: Record<string, string | undefined>) {
    const raw = req.rawBody;
    if (!raw || raw.length === 0) throw new BadRequestException('Empty body');
    if (raw.length > 2_000_000) throw new BadRequestException('Payload too large');
    if (isWooPing(raw, headers['content-type'])) return { ok: true, ping: true };

    const secret = env().WOO_WEBHOOK_SECRET;
    if (!secret) throw new ForbiddenException('Webhook secret not configured');
    if (!verifyWooSignature(raw, headers['x-wc-webhook-signature'], secret)) throw new UnauthorizedException('Invalid signature');

    const topic = headers['x-wc-webhook-topic'] ?? '';
    if (!ALLOWED_TOPICS.test(topic)) return { ok: true, ignored: true };
    // Only the website the app is connected to counts (e.g. after moving from the staging copy to the live shop,
    // the staging copy's webhooks must not write its orders into the app).
    if (!sameSiteHost(headers['x-wc-webhook-source'], env().WOO_BASE_URL)) return { ok: true, ignored: true, reason: 'other website' };

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Body is not JSON');
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new BadRequestException('Body must be a JSON object');
    const resourceId = typeof payload.id === 'number' ? payload.id : null;
    const dedupeKey = webhookDedupeKey(topic, payload, raw);

    try {
      await this.prisma.webhookEvent.create({
        data: {
          dedupeKey,
          topic,
          resourceId,
          wcDeliveryId: headers['x-wc-webhook-delivery-id']?.slice(0, 64) ?? null,
          wcWebhookId: headers['x-wc-webhook-id']?.slice(0, 32) ?? null,
          payload: payload as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { ok: true, duplicate: true };
      throw err;
    }
    return { ok: true };
  }
}

/** True when the webhook's source site is the connected website (or either is unknown). */
export function sameSiteHost(source: string | undefined, base: string | undefined): boolean {
  if (!source || !base) return true;
  try {
    const host = (u: string) => new URL(u).host.replace(/^www\./, '').toLowerCase();
    return host(source) === host(base);
  } catch {
    return true;
  }
}

@Controller('internal/cron')
export class CronController {
  constructor(
    private readonly queue: SyncQueueService,
    private readonly prisma: PrismaService,
  ) {}

  private assertSecret(header: string | undefined) {
    const expected = Buffer.from(env().CRON_SECRET);
    const given = Buffer.from(header ?? '');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new UnauthorizedException();
  }

  /** Called by Hostinger cron every minute: curl -fsS -X POST -H "X-Cron-Secret: …" https://api.omybuds.com/internal/cron/tick */
  @Public()
  @SkipThrottle()
  @Post('tick')
  @HttpCode(200)
  async tick(@Headers('x-cron-secret') secret: string | undefined) {
    this.assertSecret(secret);
    return this.queue.tick();
  }

  /** Daily housekeeping: retention for GPS breadcrumbs, idempotency keys, old processed events. */
  @Public()
  @SkipThrottle()
  @Post('daily')
  @HttpCode(200)
  async daily(@Headers('x-cron-secret') secret: string | undefined) {
    this.assertSecret(secret);
    const gpsCutoff = new Date(Date.now() - env().GPS_RETENTION_DAYS * 86400_000);
    const [gps, keys, events, logs] = await Promise.all([
      this.prisma.deliveryLocation.deleteMany({ where: { recordedAt: { lt: gpsCutoff } } }),
      this.prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
      this.prisma.webhookEvent.deleteMany({ where: { status: { in: ['PROCESSED', 'IGNORED'] }, processedAt: { lt: new Date(Date.now() - 30 * 86400_000) } } }),
      this.prisma.synchronizationLog.deleteMany({ where: { startedAt: { lt: new Date(Date.now() - 14 * 86400_000) } } }),
    ]);
    return { gpsDeleted: gps.count, idempotencyKeysDeleted: keys.count, webhookEventsDeleted: events.count, syncLogsDeleted: logs.count };
  }
}

const resyncSchema = z.object({ days: z.number().int().min(1).max(30).default(7) });

@Controller('sync')
export class SyncDashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: SyncQueueService,
    private readonly audit: AuditService,
    private readonly woo: WooClient,
  ) {}

  @Get('status')
  @RequirePermissions(P.SYNC_VIEW)
  async status() {
    const [lastTick, lastSuccess, pendingEvents, failedEvents, deadEvents, pendingJobs, failedJobs, deadJobs, recentErrors, checkpoints] = await Promise.all([
      this.prisma.synchronizationLog.findFirst({ where: { kind: 'CRON_TICK' }, orderBy: { id: 'desc' } }),
      this.prisma.webhookEvent.findFirst({ where: { status: 'PROCESSED' }, orderBy: { processedAt: 'desc' }, select: { processedAt: true, topic: true } }),
      this.prisma.webhookEvent.count({ where: { status: { in: ['RECEIVED', 'PROCESSING'] } } }),
      this.prisma.webhookEvent.count({ where: { status: 'FAILED' } }),
      this.prisma.webhookEvent.count({ where: { status: 'DEAD' } }),
      this.prisma.synchronizationJob.count({ where: { status: { in: ['PENDING', 'RUNNING'] } } }),
      this.prisma.synchronizationJob.count({ where: { status: 'FAILED' } }),
      this.prisma.synchronizationJob.count({ where: { status: 'DEAD' } }),
      this.prisma.synchronizationFailure.findMany({ orderBy: { id: 'desc' }, take: 20 }),
      this.prisma.synchronizationCheckpoint.findMany(),
    ]);
    return {
      wooConfigured: this.woo.configured,
      wooWritesEnabled: this.woo.writeEnabled,
      lastCronTickAt: lastTick?.finishedAt ?? null,
      webhookSetup: (await this.prisma.systemSetting.findUnique({ where: { key: 'woo.webhooks.lastCheck' } }))?.value ?? null,
      lastSuccessfulEventAt: lastSuccess?.processedAt ?? null,
      webhooks: { pending: pendingEvents, failed: failedEvents, dead: deadEvents },
      jobs: { pending: pendingJobs, failed: failedJobs, dead: deadJobs },
      checkpoints,
      recentErrors,
    };
  }

  @Get('failed')
  @RequirePermissions(P.SYNC_VIEW)
  async failed() {
    const [events, jobs] = await Promise.all([
      this.prisma.webhookEvent.findMany({ where: { status: { in: ['FAILED', 'DEAD'] } }, orderBy: { id: 'desc' }, take: 100, select: { id: true, topic: true, resourceId: true, status: true, attempts: true, lastError: true, receivedAt: true, nextAttemptAt: true } }),
      this.prisma.synchronizationJob.findMany({ where: { status: { in: ['FAILED', 'DEAD'] } }, orderBy: { id: 'desc' }, take: 100 }),
    ]);
    return { events, jobs };
  }

  @Post('webhook-events/:id/retry')
  @RequirePermissions(P.SYNC_MANAGE)
  @HttpCode(200)
  async retryEvent(@CurrentUser() user: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const ev = await this.prisma.webhookEvent.findUnique({ where: { id } });
    if (!ev) throw new NotFoundException();
    if (!['FAILED', 'DEAD'].includes(ev.status)) throw new BadRequestException('Only failed events can be retried');
    await this.prisma.webhookEvent.update({ where: { id }, data: { status: 'RECEIVED', nextAttemptAt: new Date(), attempts: 0 } });
    await this.audit.record({ actorUserId: user.id, action: 'sync.webhook.retry', entityType: 'webhook_event', entityId: id });
    return { ok: await this.queue.processWebhookEvent(id) };
  }

  @Post('jobs/:id/retry')
  @RequirePermissions(P.SYNC_MANAGE)
  @HttpCode(200)
  async retryJob(@CurrentUser() user: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const job = await this.prisma.synchronizationJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException();
    if (!['FAILED', 'DEAD'].includes(job.status)) throw new BadRequestException('Only failed jobs can be retried');
    await this.prisma.synchronizationJob.update({ where: { id }, data: { status: 'PENDING', nextAttemptAt: new Date(), attempts: 0 } });
    await this.audit.record({ actorUserId: user.id, action: 'sync.job.retry', entityType: 'synchronization_job', entityId: id });
    return { queued: true };
  }

  /**
   * "Sync orders now": re-reads orders changed in the last N days (default 7) right away and
   * returns what happened, including any order that could not be saved.
   */
  @Post('reconcile/orders')
  @RequirePermissions(P.SYNC_MANAGE)
  @HttpCode(200)
  async reconcileOrders(@CurrentUser() user: AuthUser, @Body(new ZodPipe(resyncSchema)) b: z.infer<typeof resyncSchema>) {
    const startedAt = new Date();
    const r = await this.queue.reconcileOrders({ sinceDays: b.days });
    await this.audit.record({ actorUserId: user.id, action: 'sync.orders.resync', entityType: 'synchronization', after: { days: b.days, ...r } });
    const errors = r.failed ? await this.prisma.synchronizationFailure.findMany({ where: { createdAt: { gte: startedAt } }, orderBy: { id: 'desc' }, take: 10, select: { error: true, createdAt: true } }) : [];
    return { ...r, days: b.days, errors };
  }
}

@Module({
  providers: [WooClient, InventoryLedgerService, OrderSyncService, ProductSyncService, SyncQueueService],
  controllers: [WebhooksController, CronController, SyncDashboardController],
  exports: [WooClient, InventoryLedgerService, SyncQueueService, OrderSyncService, ProductSyncService],
})
export class SynchronizationModule {}
