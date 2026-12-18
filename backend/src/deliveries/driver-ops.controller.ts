import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { packBalances, packsForOrders, shareOf, sizeRank, trackedLines } from '../inventory/driver-packs';
import { loadCatalog, shortSize } from '../inventory/driver-catalog';
import { applyCustomLines, applySheetLines, buildSheetLines, googleSheetId, sheetUndoInfo, SheetSyncError, sortLines, syncGoogleSheet, undoLastSheetSync } from '../inventory/driver-sheet-sync';
import { computeShift, currentShiftStart } from './driver-shift';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const closeSchema = z.object({ cashReceived: money.optional(), note: z.string().max(255).optional() });
// Other (non-website) items are sent with negative ids: wcVariationId = -line id, wcProductId = -first line id of that name.
const lineKey = { wcProductId: z.number().int().refine((n) => n !== 0), wcVariationId: z.number().int().default(0) };
const adjustSchema = z.object({ ...lineKey, delta: z.number().int().min(-10000).max(10000).refine((d) => d !== 0, 'Change by at least 1'), note: z.string().max(255).optional() });
const setSchema = z.object({ ...lineKey, quantity: z.number().int().min(0).max(100000), note: z.string().max(255).optional() });
const addSchema = z.object({ wcProductId: z.number().int().positive(), lines: z.array(z.object({ wcVariationId: z.number().int().min(0), quantity: z.number().int().min(0).max(100000) })).min(1).max(30) });
const removeSchema = z.object({ wcProductId: z.number().int().refine((n) => n !== 0), wcVariationId: z.number().int().optional() });
const importSchema = z.object({ fileBase64: z.string().min(10).max(1_500_000), apply: z.boolean().default(false), replace: z.boolean().default(false) });

const sheetLinkSchema = z.object({ url: z.string().max(500).nullable().optional() });

/** Section for items that are not website products. */
const OTHER_SECTION = 'Other items';

const sectionRank = (t: string) => {
  if (t === OTHER_SECTION) return 999;
  const i = SECTION_ORDER.indexOf(t.toLowerCase());
  return i < 0 ? 100 : i;
};

/** Preferred section order on a driver's sheet (website categories); others follow alphabetically. */
const SECTION_ORDER = ['flowers', 'edibles', 'concentrates', 'vapes', 'pre-rolls', 'accessories'];

/**
 * Driver stock sheets (each driver's own inventory, in packs per product and size, like their spreadsheets) and
 * shifts (what they delivered and the cash / e-Transfer to settle). Owners and managers see and edit every driver's
 * sheet; a driver sees only their own, never costs or profit.
 */
@Controller()
export class DriverOpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Shifts ──
  @Get('drivers/shifts')
  @RequirePermissions(P.DRIVERS_READ)
  async shifts() {
    const drivers = await this.prisma.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, employmentStatus: true } });
    const items: unknown[] = [];
    // Packs on each stock sheet (pairs share their holder's sheet).
    const packs = new Map((await this.prisma.driverPackMovement.groupBy({ by: ['holderDriverId'], _sum: { quantityDelta: true } })).map((r) => [r.holderDriverId, r._sum.quantityDelta ?? 0]));
    const holders = new Map((await this.prisma.driver.findMany({ where: { id: { in: drivers.map((d) => d.id) } }, select: { id: true, stockHolderId: true } })).map((d) => [d.id, d.stockHolderId ?? d.id]));
    for (const d of drivers) {
      const s = await computeShift(this.prisma, d.id, await currentShiftStart(this.prisma, d.id));
      const { orders: _orders, ...totals } = s;
      items.push({ driverId: d.id, name: d.name, employmentStatus: d.employmentStatus, ...totals, stockPacks: Math.max(0, packs.get(holders.get(d.id) ?? d.id) ?? 0) });
    }
    return { items };
  }

  @Get('drivers/:id/shift')
  @RequirePermissions(P.DRIVERS_READ)
  async shift(@Param('id', new ZodPipe(idParam)) id: number) {
    const d = await this.driver(id);
    const s = await computeShift(this.prisma, id, await currentShiftStart(this.prisma, id));
    const last = await this.prisma.driverShift.findMany({ where: { driverId: id }, orderBy: { closedAt: 'desc' }, take: 20 });
    return { driver: { id: d.id, name: d.name }, current: s, history: last.map((x) => this.shiftView(x)) };
  }

  /** End of shift: freezes the totals and records the cash handed in. The driver keeps their stock sheet. */
  @Post('drivers/:id/shift/close')
  @HttpCode(200)
  @RequirePermissions(P.DRIVERS_MANAGE)
  async close(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(closeSchema)) b: z.infer<typeof closeSchema>) {
    await this.driver(id);
    const now = new Date();
    const from = await currentShiftStart(this.prisma, id, now);
    const s = await computeShift(this.prisma, id, from, now);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.driverShift.create({
        data: {
          driverId: id, startedAt: from, closedAt: now, closedBy: u.id, deliveredCount: s.delivered, failedCount: s.failed,
          cashExpected: s.cash, emtExpected: s.emt, otherExpected: s.other, cashReceived: b.cashReceived ?? null, stockReturned: false, note: b.note ?? null,
          summary: { orders: s.orders } as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record({ actorUserId: u.id, action: 'driver.shift.close', entityType: 'driver', entityId: id, after: { shiftId: created.id, delivered: s.delivered, cash: s.cash, emt: s.emt, cashReceived: b.cashReceived ?? null } }, tx);
      return created;
    });
    return this.shiftView(row);
  }

  // ── Stock sheets ──
  /** Products and sizes that can go on a sheet (the same list as Inventory). */
  @Get('drivers/inventory/catalog')
  @RequirePermissions(P.DRIVERS_READ)
  async catalog() {
    return { items: (await loadCatalog(this.prisma)).map((p) => ({ wcProductId: p.wcProductId, name: p.name, section: p.section, imageUrl: p.imageUrl, sizes: p.variations.map((v) => ({ wcVariationId: v.wcVariationId, option: v.option })) })) };
  }

  /**
   * Every driver's stock on one screen (Inventory tab): one entry per sheet (pairs share one), with only the lines
   * on the sheet, flattened to "product · size · packs". Kept small on purpose; editing stays in the driver's page.
   */
  @Get('drivers/inventory/overview')
  @RequirePermissions(P.DRIVERS_READ)
  async overview() {
    const drivers = await this.prisma.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, select: { id: true, stockHolderId: true, stockPartnerId: true }, orderBy: { name: 'asc' } });
    // Separate-stock teams: sheets of one team are listed together (same `group`).
    const leads = new Set(drivers.filter((d) => d.stockPartnerId != null).map((d) => d.stockPartnerId!));
    const groupOf = new Map<number, number>();
    for (const d of drivers) {
      const team = d.stockPartnerId ?? (leads.has(d.id) ? d.id : null);
      if (team != null) groupOf.set(d.stockHolderId ?? d.id, team);
    }
    const holderIds = [...new Set(drivers.map((d) => d.stockHolderId ?? d.id))].sort((a, b) => (groupOf.get(a) ?? a) - (groupOf.get(b) ?? b));
    const out = [];
    for (const h of holderIds) {
      const v = await this.sheetView(h);
      const lines = v.sections.flatMap((s) =>
        (s.rows as { wcProductId: number; name: string; cells: { wcVariationId: number; option: string; onSheet: boolean; qty: number | null; forOrders: number }[] }[]).flatMap((r) =>
          r.cells.filter((c) => c.onSheet).map((c) => ({ section: s.title, wcProductId: r.wcProductId, wcVariationId: c.wcVariationId, name: r.name, size: c.option, qty: c.qty ?? 0, forOrders: c.forOrders })),
        ),
      );
      if (!lines.length && !v.googleSheet) continue;
      out.push({ holderId: h, group: groupOf.get(h) ?? null, share: v.share, team: v.team, totals: v.totals, googleSheet: v.googleSheet ? { checkedAt: v.googleSheet.checkedAt, changedAt: v.googleSheet.changedAt, error: v.googleSheet.error, undoAt: v.googleSheet.undoAt } : null, lines });
    }
    return { holders: out };
  }

  /** Reads every linked Google Sheet now (Inventory tab → Drivers → Sync all). */
  @Post('drivers/inventory/google-sheets/sync')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async syncAllSheets(@CurrentUser() u: AuthUser) {
    const holders = await this.prisma.driver.findMany({ where: { sheetUrl: { not: null }, employmentStatus: { not: 'TERMINATED' } }, select: { id: true } });
    const results = [];
    // Applied only where the sheet really changed, so a tap on Sync never wipes the day's deliveries (Paul, 2026-12-18).
    for (const h of holders) results.push(await syncGoogleSheet(this.prisma, h.id, { actorUserId: u.id }));
    return { results, ...(await this.overview()) };
  }

  @Get('drivers/:id/inventory')
  @RequirePermissions(P.DRIVERS_READ)
  async inventory(@Param('id', new ZodPipe(idParam)) id: number) {
    await this.driver(id);
    return this.sheetView(id);
  }

  /** + / − packs on one line (stock given to the driver, or taken back). */
  @Post('drivers/:id/inventory/adjust')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async adjust(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(adjustSchema)) b: z.infer<typeof adjustSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    if (b.wcVariationId < 0 || b.wcProductId < 0) {
      const line = await this.customLine(holder, b.wcVariationId);
      if (line.quantity + b.delta < 0) throw new BadRequestException(`Only ${line.quantity} left on this sheet`);
      await this.prisma.driverCustomLine.update({ where: { id: line.id }, data: { quantity: line.quantity + b.delta } });
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.adjust', entityType: 'driver', entityId: holder, before: { line: `${line.name} ${line.size}`, qty: line.quantity }, after: { qty: line.quantity + b.delta } });
      return this.sheetView(id);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.checkLine(tx, b.wcProductId, b.wcVariationId);
      const have = (await packBalances(tx, holder)).get(`${b.wcProductId}:${b.wcVariationId}`) ?? 0;
      if (have + b.delta < 0) throw new BadRequestException(`Only ${have} left on this sheet`);
      await tx.driverPackMovement.createMany({ data: [{ holderDriverId: holder, wcProductId: b.wcProductId, wcVariationId: b.wcVariationId, type: b.delta > 0 ? 'ADD' : 'REMOVE', quantityDelta: b.delta, reference: `pack:${idem}`, actorUserId: u.id, note: b.note ?? null }], skipDuplicates: true });
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.adjust', entityType: 'driver', entityId: holder, before: { line: `${b.wcProductId}:${b.wcVariationId}`, qty: have }, after: { qty: have + b.delta } }, tx);
    });
    return this.sheetView(id);
  }

  /** Set the counted number of packs on one line. */
  @Post('drivers/:id/inventory/set')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async setLine(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(setSchema)) b: z.infer<typeof setSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    if (b.wcVariationId < 0 || b.wcProductId < 0) {
      const line = await this.customLine(holder, b.wcVariationId);
      await this.prisma.driverCustomLine.update({ where: { id: line.id }, data: { quantity: b.quantity } });
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.count', entityType: 'driver', entityId: holder, after: { line: `${line.name} ${line.size}`, qty: b.quantity } });
      return this.sheetView(id);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.checkLine(tx, b.wcProductId, b.wcVariationId);
      await this.count(tx, holder, b.wcProductId, b.wcVariationId, b.quantity, `pack:${idem}`, u.id, b.note ?? 'Counted');
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.count', entityType: 'driver', entityId: holder, after: { line: `${b.wcProductId}:${b.wcVariationId}`, qty: b.quantity } }, tx);
    });
    return this.sheetView(id);
  }

  /** Put a product on the sheet with a count per size. */
  @Post('drivers/:id/inventory/add')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async addProduct(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(addSchema)) b: z.infer<typeof addSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    await this.prisma.$transaction(async (tx) => {
      for (const l of b.lines) {
        await this.checkLine(tx, b.wcProductId, l.wcVariationId);
        await this.count(tx, holder, b.wcProductId, l.wcVariationId, l.quantity, `pack:${idem}:${l.wcVariationId}`, u.id, 'Added to sheet');
      }
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.add', entityType: 'driver', entityId: holder, after: b }, tx);
    });
    return this.sheetView(id);
  }

  /** Take a product (or one size) off the sheet: what is left goes to 0 and orders use the main stock again. */
  @Post('drivers/:id/inventory/remove')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async removeLine(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(removeSchema)) b: z.infer<typeof removeSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    if (b.wcProductId < 0 || (b.wcVariationId ?? 0) < 0) {
      const line = await this.customLine(holder, b.wcVariationId != null && b.wcVariationId < 0 ? b.wcVariationId : b.wcProductId);
      const where = b.wcVariationId != null && b.wcVariationId < 0 ? { id: line.id } : { holderDriverId: holder, name: line.name };
      await this.prisma.driverCustomLine.deleteMany({ where });
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.remove', entityType: 'driver', entityId: holder, after: { line: `${line.name} ${b.wcVariationId != null ? line.size : ''}`.trim() } });
      return this.sheetView(id);
    }
    await this.prisma.$transaction(async (tx) => {
      const tracked = await trackedLines(tx, [holder]);
      const bal = await packBalances(tx, holder);
      const keys = [...tracked].map((k) => k.split(':').map(Number)).filter(([, p, v]) => p === b.wcProductId && (b.wcVariationId == null || v === b.wcVariationId));
      for (const [, p, v] of keys) {
        await tx.driverPackMovement.createMany({ data: [{ holderDriverId: holder, wcProductId: p, wcVariationId: v, type: 'CLEAR', quantityDelta: -(bal.get(`${p}:${v}`) ?? 0), reference: `pack:${idem}:${p}:${v}`, actorUserId: u.id, note: 'Removed from sheet' }], skipDuplicates: true });
      }
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.remove', entityType: 'driver', entityId: holder, after: b }, tx);
    });
    return this.sheetView(id);
  }

  /**
   * Import the driver's spreadsheet (.xlsx). Without `apply` it only shows what was recognised; with `apply` the
   * recognised lines are set to the counts in the file (and with `replace`, lines not in the file are removed).
   */
  @Post('drivers/:id/inventory/import')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async importSheet(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(importSchema)) b: z.infer<typeof importSchema>) {
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    let built: Awaited<ReturnType<typeof buildSheetLines>>;
    try {
      built = await buildSheetLines(this.prisma, Buffer.from(b.fileBase64, 'base64'));
    } catch (err) {
      if (err instanceof SheetSyncError) throw new BadRequestException(err.message);
      throw err;
    }
    const { lines, custom, unmatched } = built;
    const bal = await packBalances(this.prisma, holder);
    const preview = {
      sheets: built.sheets,
      matched: sortLines(lines.values()).map((l) => ({ ...l, current: bal.get(`${l.wcProductId}:${l.wcVariationId}`) ?? 0 })),
      custom: [...custom.values()].sort((a, c) => a.name.localeCompare(c.name)),
      unmatched,
      applied: false,
    };
    if (!b.apply) return preview;
    const idem = parseIdempotencyKey(key);
    await this.prisma.$transaction(async (tx) => {
      await applySheetLines(tx, holder, lines, { ref: `import:${idem}`, actorUserId: u.id, note: 'Imported from spreadsheet', replace: b.replace });
      await applyCustomLines(tx, holder, custom, b.replace);
      await this.audit.record({ actorUserId: u.id, action: 'driver.stock.import', entityType: 'driver', entityId: holder, after: { lines: lines.size, unmatched: unmatched.length, replace: b.replace } }, tx);
    });
    return { ...preview, applied: true };
  }

  /**
   * Links (or unlinks, with null) the driver's Google Sheet. The sheet becomes the master: it is read at once and then
   * every 30 minutes; whenever it changed, the app's sheet is set to it.
   */
  @Post('drivers/:id/inventory/google-sheet')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async linkGoogleSheet(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(sheetLinkSchema)) b: z.infer<typeof sheetLinkSchema>) {
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    const url = b.url?.trim() || null;
    if (url && !googleSheetId(url)) throw new BadRequestException('Paste the link of a Google Sheet (docs.google.com/spreadsheets/…).');
    await this.prisma.driver.update({ where: { id: holder }, data: { sheetUrl: url, sheetHash: null, sheetError: null, sheetCheckedAt: null, sheetChangedAt: null, sheetUnmatched: Prisma.DbNull } });
    await this.audit.record({ actorUserId: u.id, action: url ? 'driver.sheet.link' : 'driver.sheet.unlink', entityType: 'driver', entityId: holder, after: { url } });
    const result = url ? await syncGoogleSheet(this.prisma, holder, { force: true, actorUserId: u.id }) : null;
    return { result, sheet: await this.sheetView(id) };
  }

  /** Reads the linked Google Sheet now; applies it only when it changed since the last read. */
  @Post('drivers/:id/inventory/google-sheet/sync')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async syncSheetNow(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    const result = await syncGoogleSheet(this.prisma, holder, { actorUserId: u.id });
    return { result, sheet: await this.sheetView(id) };
  }

  /** Undoes the last Google Sheet read for this driver's stock (e.g. read before the driver had updated the sheet). */
  @Post('drivers/:id/inventory/google-sheet/undo')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async undoSheetSync(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const d = await this.driver(id);
    const holder = d.stockHolderId ?? d.id;
    let r: { undone: number; at: string };
    try {
      r = await this.prisma.$transaction((tx) => undoLastSheetSync(tx, holder, u.id));
    } catch (e) {
      if (e instanceof SheetSyncError) throw new BadRequestException(e.message);
      throw e;
    }
    await this.audit.record({ actorUserId: u.id, action: 'driver.sheet.undo', entityType: 'driver', entityId: holder, after: r });
    return { ...r, sheet: await this.sheetView(id) };
  }

  // ── Driver's own view ──
  @Get('driver/shift')
  @RequirePermissions(P.DELIVERIES_OWN)
  async myShift(@CurrentUser() u: AuthUser) {
    if (u.driverId == null) throw new ForbiddenException('No driver profile linked to this account');
    const s = await computeShift(this.prisma, u.driverId, await currentShiftStart(this.prisma, u.driverId));
    return { current: s };
  }

  @Get('driver/inventory')
  @RequirePermissions(P.DELIVERIES_OWN)
  async myInventory(@CurrentUser() u: AuthUser) {
    if (u.driverId == null) throw new ForbiddenException('No driver profile linked to this account');
    return this.sheetView(u.driverId, false);
  }

  // ── helpers ──
  private async driver(id: number) {
    const d = await this.prisma.driver.findUnique({ where: { id }, select: { id: true, name: true, employmentStatus: true, stockHolderId: true } });
    if (!d || d.employmentStatus === 'TERMINATED') throw new NotFoundException('Unknown driver');
    return d;
  }

  /** An other (non-website) item on the holder's sheet, by its negative id. */
  private async customLine(holder: number, negId: number) {
    const line = await this.prisma.driverCustomLine.findUnique({ where: { id: -negId } });
    if (!line || line.holderDriverId !== holder) throw new BadRequestException('Unknown item on this sheet');
    return line;
  }

  private async checkLine(tx: Prisma.TransactionClient, wcProductId: number, wcVariationId: number) {
    const p = await tx.productCache.findUnique({ where: { wcProductId }, select: { id: true } });
    if (!p) throw new BadRequestException('Unknown product');
    if (wcVariationId) {
      const v = await tx.productVariationCache.findUnique({ where: { wcVariationId }, select: { wcProductId: true } });
      if (!v || v.wcProductId !== wcProductId) throw new BadRequestException('Unknown size for this product');
    }
  }

  /** Sets a line to a counted number of packs (and puts it on the sheet). */
  private async count(tx: Prisma.TransactionClient, holder: number, p: number, v: number, quantity: number, reference: string, actor: number, note: string) {
    const have = (await packBalances(tx, holder)).get(`${p}:${v}`) ?? 0;
    await tx.driverPackMovement.createMany({ data: [{ holderDriverId: holder, wcProductId: p, wcVariationId: v, type: 'COUNT', quantityDelta: quantity - have, reference: reference.slice(0, 160), actorUserId: actor, note }], skipDuplicates: true });
  }

  /** The sheet as the app shows it: sections (website categories) with size columns, like the spreadsheets. */
  private async sheetView(driverId: number, withPrices = true) {
    const d = await this.prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true, stockHolderId: true } });
    if (!d) throw new NotFoundException('Unknown driver');
    const holderId = d.stockHolderId ?? d.id;
    const holder = await this.prisma.driver.findUnique({ where: { id: holderId }, select: { id: true, name: true, sheetUrl: true, sheetCheckedAt: true, sheetChangedAt: true, sheetError: true, sheetUnmatched: true } });
    const team = await this.prisma.driver.findMany({ where: { OR: [{ id: holderId }, { stockHolderId: holderId }], employmentStatus: { not: 'TERMINATED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const tracked = await trackedLines(this.prisma, [holderId]);
    const bal = await packBalances(this.prisma, holderId);
    const waiting = await packsForOrders(this.prisma, team.map((t) => t.id));
    const productIds = [...new Set([...tracked].map((k) => Number(k.split(':')[1])))];
    const catalog = productIds.length ? await loadCatalog(this.prisma, productIds) : [];
    // Website prices, so a phone order can be filled from this sheet.
    const priceOf = new Map<string, string>();
    if (productIds.length && withPrices) {
      for (const p of await this.prisma.productCache.findMany({ where: { wcProductId: { in: productIds } }, select: { wcProductId: true, price: true } })) if (p.price != null) priceOf.set(`${p.wcProductId}:0`, p.price.toFixed(2));
      for (const v of await this.prisma.productVariationCache.findMany({ where: { wcProductId: { in: productIds } }, select: { wcProductId: true, wcVariationId: true, price: true } })) if (v.price != null) priceOf.set(`${v.wcProductId}:${v.wcVariationId}`, v.price.toFixed(2));
    }
    const sections = new Map<string, { title: string; columns: Set<string>; rows: unknown[] }>();
    let packs = 0;
    let low = 0;
    for (const p of catalog) {
      const sizes = p.variations.length ? p.variations : [{ wcVariationId: 0, option: 'Qty' }];
      const cells = sizes
        .map((v) => {
          const k = `${p.wcProductId}:${v.wcVariationId}`;
          const on = tracked.has(`${holderId}:${k}`);
          const qty = bal.get(k) ?? 0;
          const forOrders = waiting.get(k) ?? 0;
          if (on) packs += Math.max(0, qty);
          if (on && qty - forOrders <= 0) low++;
          return { wcVariationId: v.wcVariationId, option: shortSize(v.option), onSheet: on, qty: on ? qty : null, forOrders, ...(withPrices ? { price: priceOf.get(k) ?? null } : {}) };
        })
        .sort((a, c) => sizeRank(a.option) - sizeRank(c.option));
      const sec = sections.get(p.section) ?? { title: p.section, columns: new Set<string>(), rows: [] };
      cells.forEach((c) => sec.columns.add(c.option));
      sec.rows.push({ wcProductId: p.wcProductId, name: p.name, imageUrl: p.imageUrl, cells, total: cells.reduce((a, c) => a + Math.max(0, c.qty ?? 0), 0) });
      sections.set(p.section, sec);
    }
    // Other items (not website products), grouped by name; one column per size as in the spreadsheet.
    const customs = await this.prisma.driverCustomLine.findMany({ where: { holderDriverId: holderId }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    let customProducts = 0;
    if (customs.length) {
      const byName = new Map<string, typeof customs>();
      for (const c of customs) byName.set(c.name.toLowerCase(), [...(byName.get(c.name.toLowerCase()) ?? []), c]);
      const sec = { title: OTHER_SECTION, columns: new Set<string>(), rows: [] as unknown[] };
      for (const group of byName.values()) {
        const cells = group
          .map((c) => {
            packs += Math.max(0, c.quantity);
            const forOrders = waiting.get(`${-group[0].id}:${-c.id}`) ?? 0;
            if (c.quantity - forOrders <= 0) low++;
            return { wcVariationId: -c.id, option: c.size, onSheet: true, qty: c.quantity, forOrders };
          })
          .sort((a, c) => sizeRank(a.option) - sizeRank(c.option));
        cells.forEach((c) => sec.columns.add(c.option));
        sec.rows.push({ wcProductId: -group[0].id, name: group[0].name, imageUrl: null, cells, total: cells.reduce((a, c) => a + Math.max(0, c.qty), 0) });
      }
      customProducts = byName.size;
      sections.set(OTHER_SECTION, sec);
    }
    const last = await this.prisma.driverPackMovement.findFirst({ where: { holderDriverId: holderId }, orderBy: { id: 'desc' }, select: { createdAt: true } });
    const recent = await this.prisma.driverPackMovement.findMany({ where: { holderDriverId: holderId }, orderBy: { id: 'desc' }, take: 25 });
    const names = new Map(catalog.map((p) => [p.wcProductId, p]));
    const share = await shareOf(this.prisma, d.id);
    // Separate stock: how much each teammate carries, so the page can point at their stock.
    const partners = [];
    for (const p of share.partners) {
      const pd = await this.prisma.driver.findUnique({ where: { id: p.id }, select: { stockHolderId: true } });
      const ph = pd?.stockHolderId ?? p.id;
      if (share.mode !== 'SEPARATE') { partners.push({ ...p, holderId: holderId, packs: packs }); continue; }
      const on = await trackedLines(this.prisma, [ph]);
      const pb = await packBalances(this.prisma, ph);
      let pk = 0;
      for (const k of on) pk += Math.max(0, pb.get(k.split(':').slice(1).join(':')) ?? 0);
      for (const c of await this.prisma.driverCustomLine.findMany({ where: { holderDriverId: ph }, select: { quantity: true } })) pk += Math.max(0, c.quantity);
      partners.push({ ...p, holderId: ph, packs: pk });
    }
    return {
      driver: { id: d.id, name: d.name },
      holder: { id: holderId, name: holder?.name ?? d.name },
      team,
      share: { mode: share.mode, partners },
      totals: { packs, products: catalog.length + customProducts, low },
      updatedAt: last?.createdAt.toISOString() ?? null,
      googleSheet: holder?.sheetUrl
        ? { url: holder.sheetUrl, checkedAt: holder.sheetCheckedAt?.toISOString() ?? null, changedAt: holder.sheetChangedAt?.toISOString() ?? null, error: holder.sheetError, unmatched: Array.isArray(holder.sheetUnmatched) ? holder.sheetUnmatched : [], undoAt: (await sheetUndoInfo(this.prisma, holderId))?.at ?? null }
        : null,
      sections: [...sections.values()]
        .sort((a, c) => sectionRank(a.title) - sectionRank(c.title) || a.title.localeCompare(c.title))
        .map((s) => ({ title: s.title, columns: [...s.columns].sort((a, c) => sizeRank(a) - sizeRank(c)), rows: (s.rows as { name: string }[]).sort((a, c) => a.name.localeCompare(c.name)) })),
      recent: recent.map((m) => {
        const p = names.get(m.wcProductId);
        return { id: m.id, type: m.type, delta: m.quantityDelta, product: p?.name ?? `#${m.wcProductId}`, size: shortSize(p?.variations.find((v) => v.wcVariationId === m.wcVariationId)?.option ?? ''), note: m.note, at: m.createdAt.toISOString() };
      }),
    };
  }

  private shiftView(x: Prisma.DriverShiftGetPayload<object>) {
    const cashExpected = x.cashExpected.toFixed(2);
    return {
      id: x.id, startedAt: x.startedAt.toISOString(), closedAt: x.closedAt.toISOString(), delivered: x.deliveredCount, failed: x.failedCount,
      cash: cashExpected, emt: x.emtExpected.toFixed(2), other: x.otherExpected.toFixed(2),
      cashReceived: x.cashReceived?.toFixed(2) ?? null,
      cashDifference: x.cashReceived ? x.cashReceived.sub(x.cashExpected).toFixed(2) : null,
      stockReturned: x.stockReturned, note: x.note,
    };
  }
}
