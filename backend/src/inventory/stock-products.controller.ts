import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { idsMatching } from '../common/search';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { InventoryLedgerService } from './inventory-ledger.service';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { WooClient } from '../woocommerce/woo-client';
import { GRAM_SCALE, GRAMS_PER_OZ, reservedByItem, toBaseUnits } from './stock-units';

const listSchema = z.object({ q: z.string().max(100).optional(), filter: z.enum(['all', 'uncounted', 'low', 'out']).default('all') });
const amountSchema = z.object({
  amount: z.number().min(0).max(100000),
  unit: z.enum(['g', 'oz', 'unit']),
});
const receiveSchema = amountSchema.extend({
  amount: z.number().positive().max(100000),
  /** Purchase price per entered unit (per g, per oz or per piece). Optional. */
  costPerUnit: z.string().regex(/^\d+(\.\d{1,4})?$/).optional(),
  note: z.string().max(255).optional(),
});
const countSchema = amountSchema.extend({ note: z.string().max(255).optional() });
const adjustSchema = z.object({ amount: z.number().positive().max(100000), unit: z.enum(['g', 'oz', 'unit']), direction: z.enum(['add', 'remove']), note: z.string().max(255).optional() });
const settingsSchema = z.object({ autoWebsiteStock: z.boolean() });
const webStatusSchema = z.object({
  wcProductId: z.number().int().positive(),
  /** A size; leave out to set every size of the product (or the simple product itself). */
  wcVariationId: z.number().int().positive().optional(),
  status: z.enum(['instock', 'outofstock']),
});

type Item = Prisma.InventoryItemGetPayload<object>;

const importSchema = z.object({ fileBase64: z.string().min(10).max(8_000_000), apply: z.boolean().default(false) });
const KEY_HEADER = 'Key (do not change)';

type ImportLine = { row: number; itemId: number; product: string; size: string; unit: 'oz' | 'pcs'; now: string; action: 'count' | 'receive'; amount: number; result: string };
type ImportError = { row: number; text: string };


const dec = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);

/** Owner-facing stock view grouped by product: grams/ounces for weight products, pieces otherwise. */
@Controller('inventory')
export class StockProductsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryLedgerService,
    private readonly audit: AuditService,
    private readonly queue: SyncQueueService,
    private readonly woo: WooClient,
  ) {}

  @Get('products')
  @RequirePermissions(P.INVENTORY_READ)
  async products(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const showCost = hasPermission(u, P.INVENTORY_COSTS_VIEW);
    const products = await this.prisma.productCache.findMany({
      where: { status: { not: 'trash' }, type: { in: ['simple', 'variable'] }, ...(q.q?.trim() ? { id: { in: await idsMatching(this.prisma, 'products_cache', ['name'], q.q) } } : {}) },
      include: { variations: true },
      orderBy: { name: 'asc' },
    });
    const ids = products.map((p) => p.wcProductId);
    const items = ids.length ? await this.prisma.inventoryItem.findMany({ where: { wcProductId: { in: ids } } }) : [];
    const counted = new Set((await this.prisma.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId));
    const reserved = await reservedByItem(this.prisma as never);
    const costs = showCost ? await this.currentCosts(items) : new Map<number, Prisma.Decimal>();

    const block = (it: Item, label: string) => {
      const grams = it.unit === 'GRAM';
      const isCounted = counted.has(it.id);
      const res = reserved.get(it.id) ?? 0;
      const free = it.onHand - res;
      const cost = costs.get(it.id);
      const show = (base: number) => (grams ? (base / GRAM_SCALE).toFixed(1).replace(/\.0$/, '') : String(base));
      return {
        itemId: it.id,
        label,
        unit: grams ? 'g' : 'pcs',
        counted: isCounted,
        onHand: show(it.onHand),
        reserved: show(res),
        available: show(free),
        /** Part of on-hand that drivers carry, and what is left in the store. */
        onHandOz: grams ? (it.onHand / GRAM_SCALE / GRAMS_PER_OZ).toFixed(2) : undefined,
        lowStockThreshold: show(it.lowStockThreshold),
        alert: !isCounted ? 'UNCOUNTED' : free <= 0 ? 'OUT' : free <= it.lowStockThreshold ? 'LOW' : null,
        costPerUnit: showCost && cost ? cost.toFixed(2) : undefined,
        costPerOz: showCost && cost && grams ? cost.mul(GRAMS_PER_OZ).toFixed(2) : undefined,
        stockValue: showCost && cost && it.onHand > 0 ? cost.mul(grams ? it.onHand / GRAM_SCALE : it.onHand).toFixed(2) : undefined,
      };
    };

    const rows = products.map((p) => {
      const mine = items.filter((i) => i.wcProductId === p.wcProductId);
      // A product pool: gram pool for weight sizes, piece pool for strain options (Hybrid / Indica / Sativa).
      const pool = p.type === 'variable' ? mine.find((i) => i.wcVariationId === 0 && mine.some((x) => x.poolItemId === i.id)) : undefined;
      const gramPool = pool?.unit === 'GRAM';
      const option = (attrs: unknown) => (Array.isArray(attrs) ? (attrs as { option?: string }[]).map((a) => a.option ?? '').join(' / ') : '');
      const variations = p.variations
        .slice()
        .sort((a, b) => Number(a.price ?? 0) - Number(b.price ?? 0))
        .map((v) => {
          const it = mine.find((i) => i.wcVariationId === v.wcVariationId);
          const grams = it?.gramsPerUnit ? Number(it.gramsPerUnit) : null;
          const free = pool ? pool.onHand - (reserved.get(pool.id) ?? 0) : null;
          const per = pool && grams ? (gramPool ? grams * GRAM_SCALE : 1) : null;
          return {
            wcVariationId: v.wcVariationId,
            itemId: it?.id ?? null,
            option: option(v.attributes),
            price: v.price?.toString() ?? null,
            grams: gramPool ? grams : null,
            websiteStatus: v.stockStatus,
            piecesLeft: pool && per && counted.has(pool.id) && free != null ? Math.max(0, Math.floor(free / per)) : null,
          };
        });
      const stocks = pool
        ? [block(pool, gramPool ? 'All sizes' : 'All strains')]
        : p.type === 'simple'
          ? mine.filter((i) => i.wcVariationId === 0).map((i) => block(i, p.name))
          : p.variations.map((v) => mine.find((i) => i.wcVariationId === v.wcVariationId)).filter((i): i is Item => !!i).map((i) => block(i, option(p.variations.find((v) => v.wcVariationId === i.wcVariationId)?.attributes)));
      return {
        wcProductId: p.wcProductId,
        name: p.name,
        imageUrl: p.imageUrl,
        price: p.price?.toString() ?? null,
        kind: gramPool ? 'WEIGHT' : 'PIECES',
        websiteStatus: p.stockStatus,
        stocks,
        variations,
      };
    });

    const worst = (r: (typeof rows)[number]) => r.stocks.map((s) => s.alert);
    const filtered = rows.filter((r) => {
      if (!r.stocks.length) return false;
      if (q.filter === 'uncounted') return worst(r).includes('UNCOUNTED');
      if (q.filter === 'low') return worst(r).includes('LOW');
      if (q.filter === 'out') return worst(r).includes('OUT');
      return true;
    });
    const all = rows.flatMap((r) => r.stocks);
    return {
      summary: {
        products: rows.filter((r) => r.stocks.length).length,
        uncounted: rows.filter((r) => worst(r).includes('UNCOUNTED')).length,
        low: rows.filter((r) => worst(r).includes('LOW')).length,
        out: rows.filter((r) => worst(r).includes('OUT')).length,
        stockValue: showCost ? all.reduce((a, s) => a.add(s.stockValue ?? 0), dec(0)).toFixed(2) : undefined,
      },
      website: { writeEnabled: this.woo.writeEnabled, autoWebsiteStock: await this.queue.autoWebsiteStock() },
      products: filtered,
    };
  }

  /**
   * Excel template for the daily stock update (Paul, 2026-12-17): one row per stock line with the website's own names
   * and a hidden key, so nothing is matched by typed names. The admin fills "Count now" (what is really there) or
   * "Received" (new stock to add) and uploads the file back. Weight products are in ounces (1 oz = 28 g).
   */
  @Get('template')
  @RequirePermissions(P.INVENTORY_APPROVE)
  async template(@CurrentUser() u: AuthUser, @Res() res: Response) {
    const list = await this.products(u, { filter: 'all' });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Omybuds Manager';
    const ws = wb.addWorksheet('Stock update', { views: [{ state: 'frozen', ySplit: 3, xSplit: 3 }] });
    ws.columns = [{ width: 12, hidden: true }, { width: 42 }, { width: 14 }, { width: 7 }, { width: 12 }, { width: 13 }, { width: 13 }];
    ws.addRow(['', 'Omybuds · stock update', '', '', '', '', '']).font = { bold: true, size: 14 };
    ws.addRow(['', 'Fill ONLY "Count now" (what is really there) or "Received" (new stock to add). Weight in ounces: 1/4 oz = 0.25, 1/2 oz = 0.5. Do not change product names or add rows.', '', '', '', '', '']).font = { italic: true, color: { argb: 'FF666666' } };
    const head = ws.addRow([KEY_HEADER, 'Product', 'Size', 'Unit', 'In app now', 'Count now', 'Received']);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D2E' } }; });
    for (const p of list.products) {
      for (const st of p.stocks) {
        const oz = st.unit === 'g';
        const now = oz ? Number(st.onHandOz ?? 0) : Number(st.onHand);
        const row = ws.addRow([`item:${st.itemId}`, p.name, st.label === p.name ? '' : st.label, oz ? 'oz' : 'pcs', st.counted ? now : 'not counted', null, null]);
        for (const c of [6, 7]) {
          row.getCell(c).protection = { locked: false };
          row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8E1' } };
        }
      }
    }
    await ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true });
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Omybuds-stock-update-${day}.xlsx"`);
    res.send(file);
  }

  /**
   * Reads a filled template. Without `apply` it only shows what would change and which rows are wrong; with `apply`
   * it posts the counts and receipts. Rows are matched by the hidden key only; the same file never applies twice.
   */
  @Post('template/import')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async importTemplate(@CurrentUser() u: AuthUser, @Body(new ZodPipe(importSchema)) b: z.infer<typeof importSchema>) {
    const buf = Buffer.from(b.fileBase64, 'base64');
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 20);
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as never);
    } catch {
      throw new BadRequestException('This is not an Excel (.xlsx) file');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException('The file is empty');
    let headRow = 0;
    ws.eachRow((r, n) => { if (!headRow && String(r.getCell(1).value ?? '').trim() === KEY_HEADER) headRow = n; });
    if (!headRow) throw new BadRequestException('Use the template from the app (Inventory → Excel template): the key column is missing');
    const num = (v: ExcelJS.CellValue): number | null | 'bad' => {
      const raw = v && typeof v === 'object' && 'result' in v ? (v as { result?: unknown }).result : v;
      if (raw == null || String(raw).trim() === '') return null;
      const n = Number(String(raw).replace(',', '.').trim());
      return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : 'bad';
    };
    const lines: ImportLine[] = [];
    const errors: ImportError[] = [];
    const ids: { row: number; itemId: number; count: number | null; received: number | null; product: string; size: string }[] = [];
    ws.eachRow((r, n) => {
      if (n <= headRow) return;
      const key = String(r.getCell(1).value ?? '').trim();
      const count = num(r.getCell(6).value);
      const received = num(r.getCell(7).value);
      if (count == null && received == null) return;
      const m = /^item:(\d+)$/.exec(key);
      if (!m) return void errors.push({ row: n, text: 'Row was added or its key changed: use the template rows only' });
      if (count === 'bad' || received === 'bad') return void errors.push({ row: n, text: 'Not a number' });
      if (count != null && received != null) return void errors.push({ row: n, text: 'Fill Count now OR Received, not both' });
      ids.push({ row: n, itemId: Number(m[1]), count, received, product: String(r.getCell(2).value ?? ''), size: String(r.getCell(3).value ?? '') });
    });
    const items = ids.length ? await this.prisma.inventoryItem.findMany({ where: { id: { in: ids.map((x) => x.itemId) } } }) : [];
    for (const x of ids) {
      const it = items.find((i) => i.id === x.itemId);
      if (!it) { errors.push({ row: x.row, text: 'This stock line no longer exists' }); continue; }
      const oz = it.unit === 'GRAM';
      const nowShown = oz ? (it.onHand / GRAM_SCALE / GRAMS_PER_OZ).toFixed(2) : String(it.onHand);
      const amount = (x.count ?? x.received)!;
      if (!oz && !Number.isInteger(amount)) { errors.push({ row: x.row, text: 'Pieces must be whole numbers' }); continue; }
      lines.push({ row: x.row, itemId: it.id, product: x.product, size: x.size, unit: oz ? 'oz' : 'pcs', now: nowShown, action: x.count != null ? 'count' : 'receive', amount, result: x.count != null ? String(amount) : (Number(nowShown) + amount).toFixed(oz ? 2 : 0) });
    }
    if (b.apply) {
      if (errors.length) throw new BadRequestException('Fix the rows with problems first, then upload again');
      for (const l of lines) {
        const key = `imp-${hash}-${l.itemId}`;
        const unit = l.unit === 'oz' ? 'oz' : 'unit';
        if (l.action === 'count') await this.count(u, key, l.itemId, { amount: l.amount, unit, note: `Excel stock update: counted ${l.amount} ${l.unit}` });
        else if (l.amount > 0) await this.receive(u, key, l.itemId, { amount: l.amount, unit, note: `Excel stock update: received ${l.amount} ${l.unit}` });
      }
      await this.audit.record({ actorUserId: u.id, action: 'inventory.import_template', entityType: 'inventory', entityId: hash, after: { lines: lines.length } });
    }
    return { applied: b.apply, lines, errors };
  }

  /** Stock arrived: add it (in g, oz or pieces) and, optionally, record what it cost. */
  @Post('items/:id/receive')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async receive(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(receiveSchema)) b: z.infer<typeof receiveSchema>) {
    const idem = parseIdempotencyKey(key);
    const item = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Unknown stock item');
    if (b.costPerUnit && !hasPermission(u, P.PRODUCT_COSTS_MANAGE)) throw new BadRequestException('You cannot set purchase prices');
    const qty = this.base(item, b.amount, b.unit);
    if (qty <= 0) throw new BadRequestException('Amount is too small');
    const perBase = b.costPerUnit ? this.costPerStockUnit(item, b.costPerUnit, b.unit) : null;
    const result = await this.prisma.$transaction(async (tx) => {
      const m = await this.ledger.post(tx, {
        wcProductId: item.wcProductId,
        wcVariationId: item.wcVariationId,
        type: 'PURCHASE_RECEIPT',
        quantityDelta: qty,
        reference: `rcv:${idem}`,
        unitCost: perBase?.toFixed(4) ?? null,
        actorUserId: u.id,
        note: b.note ?? `Received ${b.amount} ${b.unit}`,
      });
      if (m.applied && perBase) {
        await tx.productCostHistory.create({ data: { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, unitCost: perBase.toFixed(4), effectiveFrom: new Date(), note: `Stock received (${b.amount} ${b.unit})`, createdBy: u.id } });
      }
      await this.audit.record({ actorUserId: u.id, action: 'inventory.receive', entityType: 'inventory_item', entityId: id, after: { ...b, quantityDelta: qty, applied: m.applied } }, tx);
      return m;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    return result;
  }

  /** Stock count: set what is on the shelf now. The difference is posted to the ledger. */
  @Post('items/:id/count')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async count(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(countSchema)) b: z.infer<typeof countSchema>) {
    const idem = parseIdempotencyKey(key);
    const item = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Unknown stock item');
    const target = this.base(item, b.amount, b.unit);
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ on_hand: number }[]>`SELECT on_hand FROM inventory_items WHERE id = ${id} FOR UPDATE`;
      const current = Number(locked[0]?.on_hand ?? 0);
      const firstCount = (await tx.inventoryMovement.count({ where: { inventoryItemId: id } })) === 0;
      const delta = target - current;
      if (delta === 0 && !firstCount) return { applied: false, inventoryItemId: id, balanceAfter: current };
      // A first count of 0 still needs a movement, so the item counts as "counted" (0 = sold out, not unknown).
      const m = delta === 0
        ? await this.ledger.post(tx, { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, type: 'OPENING_BALANCE', quantityDelta: 1, reference: `count:${idem}:a`, actorUserId: u.id, note: 'Counted: 0' }).then(() =>
            this.ledger.post(tx, { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, type: 'ADJUSTMENT', quantityDelta: -1, reference: `count:${idem}:b`, actorUserId: u.id, note: 'Counted: 0' }),
          )
        : await this.ledger.post(tx, { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, type: firstCount ? 'OPENING_BALANCE' : 'ADJUSTMENT', quantityDelta: delta, reference: `count:${idem}`, actorUserId: u.id, note: b.note ?? `Counted ${b.amount} ${b.unit}` });
      await this.audit.record({ actorUserId: u.id, action: 'inventory.count', entityType: 'inventory_item', entityId: id, before: { onHand: current }, after: { onHand: target, ...b } }, tx);
      return m;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    return result;
  }

  /** Quick + / − from the Inventory list: add or take away an amount (no purchase price). Never below zero. */
  @Post('items/:id/adjust')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async adjust(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(adjustSchema)) b: z.infer<typeof adjustSchema>) {
    const idem = parseIdempotencyKey(key);
    const item = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Unknown stock item');
    const amount = this.base(item, b.amount, b.unit);
    if (amount <= 0) throw new BadRequestException('Amount is too small');
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ on_hand: number }[]>`SELECT on_hand FROM inventory_items WHERE id = ${id} FOR UPDATE`;
      const current = Number(locked[0]?.on_hand ?? 0);
      const firstCount = (await tx.inventoryMovement.count({ where: { inventoryItemId: id } })) === 0;
      const delta = b.direction === 'add' ? amount : -amount;
      if (current + delta < 0) throw new BadRequestException('Not enough stock to take away');
      const m = await this.ledger.post(tx, { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, type: firstCount ? 'OPENING_BALANCE' : 'ADJUSTMENT', quantityDelta: delta, reference: `adjust:${idem}`, actorUserId: u.id, note: b.note ?? `${b.direction === 'add' ? 'Added' : 'Taken away'} ${b.amount} ${b.unit}` });
      await this.audit.record({ actorUserId: u.id, action: 'inventory.adjust', entityType: 'inventory_item', entityId: id, before: { onHand: current }, after: { onHand: current + delta, ...b } }, tx);
      return m;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    return result;
  }

  @Post('items/:id/alert-level')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async alertLevel(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(amountSchema)) b: z.infer<typeof amountSchema>) {
    const item = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Unknown stock item');
    const level = this.base(item, b.amount, b.unit);
    await this.audit.record({ actorUserId: u.id, action: 'inventory.threshold', entityType: 'inventory_item', entityId: id, after: { lowStockThreshold: level } });
    return this.prisma.inventoryItem.update({ where: { id }, data: { lowStockThreshold: level } });
  }

  @Post('settings')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async settings(@CurrentUser() u: AuthUser, @Body(new ZodPipe(settingsSchema)) b: z.infer<typeof settingsSchema>) {
    await this.prisma.businessSetting.upsert({ where: { key: 'inventory.autoWebsiteStock' }, create: { key: 'inventory.autoWebsiteStock', value: b.autoWebsiteStock, updatedBy: u.id }, update: { value: b.autoWebsiteStock, updatedBy: u.id } });
    await this.audit.record({ actorUserId: u.id, action: 'inventory.settings', entityType: 'business_setting', entityId: 'inventory.autoWebsiteStock', after: b });
    const queued = b.autoWebsiteStock ? (await this.queue.pushStockStatusDiffs()).queued : 0;
    return { autoWebsiteStock: b.autoWebsiteStock, writeEnabled: this.woo.writeEnabled, queued };
  }

  /**
   * Owner switch: show a product or size as In stock / Out of stock on the website. Only the status is sent,
   * never quantities. Applied at once; the cron tick retries if WooCommerce is busy.
   */
  @Post('website-status')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async websiteStatus(@CurrentUser() u: AuthUser, @Body(new ZodPipe(webStatusSchema)) b: z.infer<typeof webStatusSchema>) {
    if (!this.woo.writeEnabled) throw new BadRequestException('Writing to the website is turned off on the server');
    const product = await this.prisma.productCache.findUnique({ where: { wcProductId: b.wcProductId }, include: { variations: true } });
    if (!product) throw new NotFoundException('Unknown product');
    const targets = b.wcVariationId
      ? [b.wcVariationId]
      : product.type === 'variable' ? product.variations.map((v) => v.wcVariationId) : [0];
    if (b.wcVariationId && !product.variations.some((v) => v.wcVariationId === b.wcVariationId)) throw new NotFoundException('Unknown size');
    const results: { wcVariationId: number; ok: boolean | null }[] = [];
    for (const v of targets) {
      const job = await this.queue.enqueueJob('PUSH_STOCK_STATUS', { wcProductId: b.wcProductId, wcVariationId: v, stockStatus: b.status }, { createdBy: u.id, priority: 2 });
      results.push({ wcVariationId: v, ok: await this.queue.runNow(job.id).catch(() => false) });
    }
    await this.audit.record({ actorUserId: u.id, action: 'inventory.website_status', entityType: 'product', entityId: b.wcProductId, after: b });
    return { status: b.status, done: results.filter((r) => r.ok).length, pending: results.filter((r) => !r.ok).length };
  }

  @Post('website-sync')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  websiteSync() {
    return this.queue.pushStockStatusDiffs();
  }

  private base(item: Item, amount: number, unit: 'g' | 'oz' | 'unit'): number {
    try {
      return toBaseUnits(item.unit, amount, unit);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Wrong unit');
    }
  }

  /** Cost rows are per piece, or per gram for a weight pool. */
  private costPerStockUnit(item: Item, cost: string, unit: 'g' | 'oz' | 'unit'): Prisma.Decimal {
    if (item.unit === 'UNIT') return dec(cost);
    return unit === 'oz' ? dec(cost).div(GRAMS_PER_OZ) : dec(cost);
  }

  private async currentCosts(items: Item[]): Promise<Map<number, Prisma.Decimal>> {
    if (!items.length) return new Map();
    const rows = await this.prisma.productCostHistory.findMany({
      where: { OR: items.map((i) => ({ wcProductId: i.wcProductId, wcVariationId: i.wcVariationId })), effectiveFrom: { lte: new Date() } },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
    });
    const out = new Map<number, Prisma.Decimal>();
    for (const i of items) {
      const r = rows.find((c) => c.wcProductId === i.wcProductId && c.wcVariationId === i.wcVariationId);
      if (r) out.set(i.id, dec(r.unitCost));
    }
    return out;
  }
}
