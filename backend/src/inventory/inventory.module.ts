import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Module, NotFoundException, Param, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { idsMatching } from '../common/search';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, paginationSchema, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { SynchronizationModule } from '../synchronization/synchronization.module';
import { InventoryLedgerService } from './inventory-ledger.service';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { WooClient } from '../woocommerce/woo-client';
import { costTimesQty, fromCents } from '../common/money';
import { StockProductsController } from './stock-products.controller';
import { ManualSalesController } from './manual-sales.controller';

const listSchema = paginationSchema.extend({ q: z.string().max(100).optional(), filter: z.enum(['low', 'out', 'all', 'uncounted']).default('all') });
const adjustSchema = z.object({
  wcProductId: z.number().int().positive(),
  wcVariationId: z.number().int().min(0).default(0),
  quantityDelta: z.number().int().refine((v) => v !== 0, 'must not be zero').refine((v) => Math.abs(v) <= 1000000, 'too large'),
  reason: z.enum(['COUNT_CORRECTION', 'DAMAGE', 'RETURN', 'OPENING_BALANCE', 'OTHER']),
  note: z.string().max(255).optional(),
  pushStockStatusToWoo: z.boolean().default(false),
});
const costSchema = z.object({
  wcProductId: z.number().int().positive(),
  wcVariationId: z.number().int().min(0).default(0),
  unitCost: z.string().regex(/^\d+(\.\d{1,4})?$/),
  effectiveFrom: z.iso.datetime({ offset: true }).or(z.iso.date()),
  supplierId: z.number().int().positive().optional(),
  note: z.string().max(255).optional(),
});
const thresholdSchema = z.object({ lowStockThreshold: z.number().int().min(0).max(10000) });

const REASON_TO_MOVEMENT = { COUNT_CORRECTION: 'ADJUSTMENT', DAMAGE: 'DAMAGE', RETURN: 'CUSTOMER_RETURN', OPENING_BALANCE: 'OPENING_BALANCE', OTHER: 'ADJUSTMENT' } as const;

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryLedgerService,
    private readonly audit: AuditService,
    private readonly queue: SyncQueueService,
    private readonly woo: WooClient,
    private readonly notifications: NotificationsService,
  ) {}

  @Get('items')
  @RequirePermissions(P.INVENTORY_READ)
  async items(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const items = await this.prisma.inventoryItem.findMany({ where: q.q?.trim() ? { id: { in: await idsMatching(this.prisma, 'inventory_items', ['label'], q.q) } } : {}, orderBy: { label: 'asc' } });
    // An item with no ledger movement yet has never been counted: its 0 is "unknown", not "out".
    const countedIds = new Set((await this.prisma.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId));
    const filtered = items.filter((i) => {
      const counted = countedIds.has(i.id);
      if (q.filter === 'uncounted') return !counted;
      if (q.filter === 'low') return counted && i.onHand > 0 && i.onHand <= i.lowStockThreshold;
      if (q.filter === 'out') return counted && i.onHand <= 0;
      return true;
    });
    const page = filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    const variationIds = page.map((i) => i.wcVariationId).filter(Boolean);
    const productIds = page.map((i) => i.wcProductId);
    const [vars, prods] = await Promise.all([
      this.prisma.productVariationCache.findMany({ where: { wcVariationId: { in: variationIds } } }),
      this.prisma.productCache.findMany({ where: { wcProductId: { in: productIds } } }),
    ]);
    const showCost = hasPermission(u, P.INVENTORY_COSTS_VIEW);
    const costs = showCost ? await this.currentCosts(page.map((i) => ({ wcProductId: i.wcProductId, wcVariationId: i.wcVariationId }))) : new Map();
    return {
      total: filtered.length,
      page: q.page,
      pageSize: q.pageSize,
      items: page.map((i) => {
        const v = vars.find((x) => x.wcVariationId === i.wcVariationId);
        const p = prods.find((x) => x.wcProductId === i.wcProductId);
        const cost = costs.get(`${i.wcProductId}:${i.wcVariationId}`) as string | undefined;
        return {
          ...i,
          retailPrice: (v?.price ?? p?.price)?.toString() ?? null,
          wooStockStatus: v?.stockStatus ?? p?.stockStatus ?? null,
          wooManageStock: v?.manageStock ?? p?.manageStock ?? null,
          wooStockQuantity: v?.stockQuantity ?? p?.stockQuantity ?? null,
          imageUrl: p?.imageUrl ?? null,
          counted: countedIds.has(i.id),
          alert: !countedIds.has(i.id) ? 'UNCOUNTED' : i.onHand <= 0 ? 'OUT' : i.onHand <= i.lowStockThreshold ? 'LOW' : null,
          unitCost: showCost ? (cost ?? null) : undefined,
          inventoryValue: showCost && cost && i.onHand > 0 ? fromCents(costTimesQty(cost, i.onHand)) : undefined,
        };
      }),
    };
  }

  @Get('items/:id/movements')
  @RequirePermissions(P.INVENTORY_READ)
  async movements(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const rows = await this.prisma.inventoryMovement.findMany({ where: { inventoryItemId: id }, orderBy: { id: 'desc' }, take: 200 });
    const showCost = hasPermission(u, P.INVENTORY_COSTS_VIEW);
    return rows.map((r) => ({ ...r, unitCost: showCost ? r.unitCost : undefined }));
  }

  @Post('items/:id/threshold')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async threshold(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(thresholdSchema)) b: z.infer<typeof thresholdSchema>) {
    const row = await this.prisma.inventoryItem.update({ where: { id }, data: { lowStockThreshold: b.lowStockThreshold } });
    await this.audit.record({ actorUserId: u.id, action: 'inventory.threshold', entityType: 'inventory_item', entityId: id, after: b });
    return row;
  }

  /**
   * Manual adjustment: 1 validate → 2 record (PENDING) → 3 apply to ledger → 4 optionally push stock status
   * to WooCommerce through the queue, which re-reads and verifies → 5 movement stored → 6 actor recorded
   * → 7 Idempotency-Key prevents duplicates. Negative adjustments by non-approvers stay PENDING.
   */
  @Post('adjustments')
  @RequirePermissions(P.INVENTORY_ADJUST)
  async adjust(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Body(new ZodPipe(adjustSchema)) b: z.infer<typeof adjustSchema>) {
    const idem = parseIdempotencyKey(key);
    const existing = await this.prisma.stockAdjustment.findUnique({ where: { idempotencyKey: idem } });
    if (existing) {
      if (existing.wcProductId !== b.wcProductId || existing.wcVariationId !== b.wcVariationId || existing.quantityDelta !== b.quantityDelta) throw new ConflictException('Idempotency-Key reused with a different request');
      return { replayed: true, adjustment: existing };
    }
    if (b.pushStockStatusToWoo && !this.woo.writeEnabled) throw new ServiceUnavailableException('Writing to WooCommerce is not enabled yet');
    const item = await this.prisma.inventoryItem.findUnique({ where: { wcProductId_wcVariationId: { wcProductId: b.wcProductId, wcVariationId: b.wcVariationId } } });
    if (!item) throw new NotFoundException('Unknown product/variation – sync products first');
    if (item.onHand + b.quantityDelta < 0) throw new BadRequestException(`Adjustment would make stock negative (on hand ${item.onHand})`);

    const needsApproval = !hasPermission(u, P.INVENTORY_APPROVE);
    const adj = await this.prisma.stockAdjustment.create({
      data: { idempotencyKey: idem, wcProductId: b.wcProductId, wcVariationId: b.wcVariationId, quantityDelta: b.quantityDelta, reason: b.reason, note: b.note, pushToWoo: b.pushStockStatusToWoo, requestedBy: u.id, status: 'PENDING' },
    });
    await this.audit.record({ actorUserId: u.id, action: 'inventory.adjustment.request', entityType: 'stock_adjustment', entityId: adj.id, after: b });
    if (needsApproval) return { replayed: false, adjustment: adj };
    return { replayed: false, adjustment: await this.apply(u, adj.id) };
  }

  @Get('adjustments')
  @RequirePermissions(P.INVENTORY_READ)
  adjustments(@Query('status') status?: string) {
    const s = z.enum(['PENDING', 'APPLIED', 'REJECTED', 'FAILED']).optional().parse(status);
    return this.prisma.stockAdjustment.findMany({ where: { status: s }, orderBy: { id: 'desc' }, take: 200 });
  }

  @Post('adjustments/:id/approve')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    return this.apply(u, id);
  }

  @Post('adjustments/:id/reject')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async reject(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const r = await this.prisma.stockAdjustment.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REJECTED', approvedBy: u.id } });
    if (!r.count) throw new ConflictException('Adjustment is not pending');
    await this.audit.record({ actorUserId: u.id, action: 'inventory.adjustment.reject', entityType: 'stock_adjustment', entityId: id });
    return this.prisma.stockAdjustment.findUnique({ where: { id } });
  }

  private async apply(u: AuthUser, id: number) {
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.stockAdjustment.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'APPLIED', approvedBy: u.id, appliedAt: new Date() } });
      if (!claimed.count) throw new ConflictException('Adjustment is not pending');
      const adj = await tx.stockAdjustment.findUniqueOrThrow({ where: { id } });
      const movement = await this.ledger.post(tx, {
        wcProductId: adj.wcProductId,
        wcVariationId: adj.wcVariationId,
        type: REASON_TO_MOVEMENT[adj.reason as keyof typeof REASON_TO_MOVEMENT] ?? 'ADJUSTMENT',
        quantityDelta: adj.quantityDelta,
        reference: `adj:${adj.id}`,
        actorUserId: u.id,
        note: adj.note,
        forbidNegative: true,
      });
      if (adj.pushToWoo) {
        await this.queue.enqueueJob('PUSH_STOCK_STATUS', { wcProductId: adj.wcProductId, wcVariationId: adj.wcVariationId, stockStatus: movement.balanceAfter > 0 ? 'instock' : 'outofstock', adjustmentId: adj.id }, { dedupeKey: `adj-stock:${adj.id}`, createdBy: u.id, priority: 2, tx });
      }
      await this.audit.record({ actorUserId: u.id, action: 'inventory.adjustment.apply', entityType: 'stock_adjustment', entityId: id, after: { balanceAfter: movement.balanceAfter } }, tx);
      return { adj, movement };
    });
    const item = await this.prisma.inventoryItem.findUnique({ where: { id: result.movement.inventoryItemId } });
    if (item && item.onHand <= 0) await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER', 'WAREHOUSE'], 'inventory.out', 'A product is out of stock', `inventory.out:${item.id}:${item.version}`);
    else if (item && item.onHand <= item.lowStockThreshold) await this.notifications.notifyRoles(['ADMINISTRATOR', 'MANAGER', 'WAREHOUSE'], 'inventory.low', 'A product is low on stock', `inventory.low:${item.id}:${item.version}`);
    return this.prisma.stockAdjustment.findUnique({ where: { id } });
  }

  /** Compares the ledger with WooCommerce stock status/quantity for every tracked item. Read-only. */
  @Post('reconciliation')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async reconcile(@CurrentUser() u: AuthUser) {
    const runId = randomUUID();
    const items = await this.prisma.inventoryItem.findMany({ where: { isTracked: true } });
    const [vars, prods] = await Promise.all([this.prisma.productVariationCache.findMany(), this.prisma.productCache.findMany()]);
    let mismatches = 0;
    const rows = items.map((i) => {
      const v = vars.find((x) => x.wcVariationId === i.wcVariationId);
      const p = prods.find((x) => x.wcProductId === i.wcProductId);
      const status = v?.stockStatus ?? p?.stockStatus ?? 'unknown';
      const qty = (v?.manageStock ? v.stockQuantity : p?.manageStock ? p.stockQuantity : null) ?? null;
      const statusMismatch = (i.onHand > 0 && status === 'outofstock') || (i.onHand <= 0 && status === 'instock');
      const qtyMismatch = qty !== null && qty !== i.onHand;
      const mismatch = statusMismatch || qtyMismatch;
      if (mismatch) mismatches++;
      return { wcProductId: i.wcProductId, wcVariationId: i.wcVariationId, ledgerOnHand: i.onHand, wooStockStatus: status, wooQuantity: qty, mismatch, runId };
    });
    await this.prisma.stockReconciliationLog.createMany({ data: rows });
    await this.prisma.synchronizationLog.create({ data: { runId, kind: 'RECONCILE_STOCK', startedAt: new Date(), finishedAt: new Date(), processed: rows.length, succeeded: rows.length - mismatches, failed: mismatches } });
    await this.audit.record({ actorUserId: u.id, action: 'inventory.reconcile', entityType: 'inventory', entityId: runId, after: { items: rows.length, mismatches } });
    return { runId, items: rows.length, mismatches, rows: rows.filter((r) => r.mismatch) };
  }

  // ── Product costs (append-only history) ──
  @Get('costs')
  @RequirePermissions(P.INVENTORY_COSTS_VIEW)
  costs(@Query('wcProductId') wcProductId?: string) {
    const pid = wcProductId ? z.coerce.number().int().parse(wcProductId) : undefined;
    return this.prisma.productCostHistory.findMany({ where: { wcProductId: pid }, orderBy: [{ wcProductId: 'asc' }, { effectiveFrom: 'desc' }], take: 500, include: { supplier: { select: { id: true, name: true } } } });
  }

  @Post('costs')
  @RequirePermissions(P.PRODUCT_COSTS_MANAGE)
  async addCost(@CurrentUser() u: AuthUser, @Body(new ZodPipe(costSchema)) b: z.infer<typeof costSchema>) {
    const effectiveFrom = new Date(b.effectiveFrom);
    if (effectiveFrom.getTime() > Date.now() + 365 * 86400_000) throw new BadRequestException('effectiveFrom too far in the future');
    // Never overwrite history: a new row is appended. Existing order snapshots keep the cost they used.
    const row = await this.prisma.productCostHistory.create({ data: { wcProductId: b.wcProductId, wcVariationId: b.wcVariationId, unitCost: b.unitCost, effectiveFrom, supplierId: b.supplierId, note: b.note, createdBy: u.id } });
    await this.audit.record({ actorUserId: u.id, action: 'product_cost.add', entityType: 'product_cost', entityId: row.id, after: b });
    return row;
  }

  private async currentCosts(keys: { wcProductId: number; wcVariationId: number }[]): Promise<Map<string, string>> {
    if (!keys.length) return new Map();
    const rows = await this.prisma.productCostHistory.findMany({ where: { OR: keys, effectiveFrom: { lte: new Date() } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
    const map = new Map<string, string>();
    for (const r of rows) {
      const k = `${r.wcProductId}:${r.wcVariationId}`;
      if (!map.has(k)) map.set(k, r.unitCost.toString());
    }
    return map;
  }
}

@Module({ imports: [SynchronizationModule], controllers: [InventoryController, StockProductsController, ManualSalesController] })
export class InventoryModule {}
