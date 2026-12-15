import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { COUNT_TYPES, toBaseUnits } from '../inventory/stock-units';
import { assignedToDriver, bagBalances, inBagsByItem, showAmount } from '../inventory/driver-stock';
import { computeShift, currentShiftStart } from './driver-shift';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const line = z.object({ itemId: z.number().int().positive(), amount: z.number().positive().max(100000), unit: z.enum(['g', 'oz', 'unit']) });
const loadSchema = z.object({ lines: z.array(line).min(1).max(100), note: z.string().max(255).optional() });
const returnSchema = z.object({ lines: z.array(line).max(100).default([]), all: z.boolean().default(false), note: z.string().max(255).optional() }).refine((b) => b.all || b.lines.length, 'Choose what comes back');
const countSchema = z.object({ itemId: z.number().int().positive(), amount: z.number().min(0).max(100000), unit: z.enum(['g', 'oz', 'unit']), note: z.string().max(255).optional() });
const closeSchema = z.object({ cashReceived: money.optional(), note: z.string().max(255).optional(), returnStock: z.boolean().default(false) });

/**
 * Driver bags (the stock each driver carries) and shifts (what they delivered and the cash / e-Transfer to settle).
 * Owners and managers see every driver; a driver sees only their own shift and bag, never costs or profit.
 */
@Controller()
export class DriverOpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: InventoryLedgerService,
  ) {}

  // ── Shifts ──
  @Get('drivers/shifts')
  @RequirePermissions(P.DRIVERS_READ)
  async shifts() {
    const drivers = await this.prisma.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, employmentStatus: true } });
    const bags = await bagBalances(this.prisma);
    const items: unknown[] = [];
    for (const d of drivers) {
      const s = await computeShift(this.prisma, d.id, await currentShiftStart(this.prisma, d.id));
      const { orders: _orders, ...totals } = s;
      items.push({ driverId: d.id, name: d.name, employmentStatus: d.employmentStatus, ...totals, bagItems: [...(bags.get(d.id)?.values() ?? [])].filter((q) => q > 0).length });
    }
    return { items };
  }

  @Get('drivers/:id/shift')
  @RequirePermissions(P.DRIVERS_READ)
  async shift(@Param('id', new ZodPipe(idParam)) id: number) {
    const d = await this.driver(id);
    const s = await computeShift(this.prisma, id, await currentShiftStart(this.prisma, id));
    const last = await this.prisma.driverShift.findMany({ where: { driverId: id }, orderBy: { closedAt: 'desc' }, take: 20 });
    return { driver: { id: d.id, name: d.name }, current: s, bag: await this.bagView(id), history: last.map((x) => this.shiftView(x)) };
  }

  /** End of shift: freezes the totals, records the cash handed in and can bring the rest of the bag back to the store. */
  @Post('drivers/:id/shift/close')
  @HttpCode(200)
  @RequirePermissions(P.DRIVERS_MANAGE)
  async close(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(closeSchema)) b: z.infer<typeof closeSchema>) {
    await this.driver(id);
    const now = new Date();
    const from = await currentShiftStart(this.prisma, id, now);
    const s = await computeShift(this.prisma, id, from, now);
    const bagBefore = await this.bagView(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.driverShift.create({
        data: {
          driverId: id, startedAt: from, closedAt: now, closedBy: u.id, deliveredCount: s.delivered, failedCount: s.failed,
          cashExpected: s.cash, emtExpected: s.emt, otherExpected: s.other, cashReceived: b.cashReceived ?? null, stockReturned: b.returnStock, note: b.note ?? null,
          summary: { orders: s.orders, bag: bagBefore.items } as unknown as Prisma.InputJsonValue,
        },
      });
      if (b.returnStock) {
        for (const it of bagBefore.items.filter((x) => x.base > 0)) {
          await tx.driverStockMovement.create({ data: { driverId: id, inventoryItemId: it.itemId, type: 'RETURN', quantityDelta: -it.base, reference: `shift:${created.id}:return:${it.itemId}`, actorUserId: u.id, note: 'End of shift: back to store' } });
        }
      }
      await this.audit.record({ actorUserId: u.id, action: 'driver.shift.close', entityType: 'driver', entityId: id, after: { shiftId: created.id, delivered: s.delivered, cash: s.cash, emt: s.emt, cashReceived: b.cashReceived ?? null, returnStock: b.returnStock } }, tx);
      return created;
    });
    return this.shiftView(row);
  }

  // ── Bags ──
  @Get('drivers/:id/bag')
  @RequirePermissions(P.DRIVERS_READ)
  async bag(@Param('id', new ZodPipe(idParam)) id: number) {
    await this.driver(id);
    return this.bagView(id);
  }

  /** Give stock to a driver: it moves from the store into their bag (the shop's total does not change). */
  @Post('drivers/:id/bag/load')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async load(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(loadSchema)) b: z.infer<typeof loadSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    await this.prisma.$transaction(async (tx) => {
      const inBags = await inBagsByItem(tx);
      for (const l of b.lines) {
        const item = await tx.inventoryItem.findUnique({ where: { id: l.itemId } });
        if (!item) throw new BadRequestException('Unknown stock item');
        const base = this.base(item.unit, l.amount, l.unit);
        const counted = await tx.inventoryMovement.findFirst({ where: { inventoryItemId: item.id, type: { in: COUNT_TYPES } }, select: { id: true } });
        if (!counted) throw new BadRequestException(`${item.label}: count it in Inventory first, then give it to a driver`);
        const store = item.onHand - (inBags.get(item.id) ?? 0);
        if (base > store) throw new BadRequestException(`${item.label}: only ${showAmount(item.unit, Math.max(0, store))} ${item.unit === 'GRAM' ? 'g' : 'pcs'} left in the store`);
        await tx.driverStockMovement.createMany({ data: [{ driverId: id, inventoryItemId: item.id, type: 'LOAD', quantityDelta: base, reference: `load:${idem}:${item.id}`, actorUserId: u.id, note: b.note ?? null }], skipDuplicates: true });
        inBags.set(item.id, (inBags.get(item.id) ?? 0) + base);
      }
      await this.audit.record({ actorUserId: u.id, action: 'driver.bag.load', entityType: 'driver', entityId: id, after: { driver: d.name, lines: b.lines } }, tx);
    });
    return this.bagView(id);
  }

  /** Stock comes back from a driver to the store (some lines, or everything). */
  @Post('drivers/:id/bag/return')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async giveBack(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(returnSchema)) b: z.infer<typeof returnSchema>) {
    const idem = parseIdempotencyKey(key);
    await this.driver(id);
    await this.prisma.$transaction(async (tx) => {
      const bag = (await bagBalances(tx, id)).get(id) ?? new Map<number, number>();
      const wanted = b.all
        ? [...bag.entries()].filter(([, q]) => q > 0).map(([itemId, q]) => ({ itemId, base: q }))
        : await Promise.all(b.lines.map(async (l) => {
            const item = await tx.inventoryItem.findUnique({ where: { id: l.itemId } });
            if (!item) throw new BadRequestException('Unknown stock item');
            const base = this.base(item.unit, l.amount, l.unit);
            if (base > (bag.get(item.id) ?? 0)) throw new BadRequestException(`${item.label}: the driver only has ${showAmount(item.unit, Math.max(0, bag.get(item.id) ?? 0))}`);
            return { itemId: item.id, base };
          }));
      for (const w of wanted) {
        await tx.driverStockMovement.createMany({ data: [{ driverId: id, inventoryItemId: w.itemId, type: 'RETURN', quantityDelta: -w.base, reference: `return:${idem}:${w.itemId}`, actorUserId: u.id, note: b.note ?? null }], skipDuplicates: true });
      }
      await this.audit.record({ actorUserId: u.id, action: 'driver.bag.return', entityType: 'driver', entityId: id, after: { all: b.all, lines: wanted } }, tx);
    });
    return this.bagView(id);
  }

  /** Count what the driver really has. A shortfall (or surplus) changes the shop's total stock as well. */
  @Post('drivers/:id/bag/count')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async count(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(countSchema)) b: z.infer<typeof countSchema>) {
    const idem = parseIdempotencyKey(key);
    const d = await this.driver(id);
    const item = await this.prisma.inventoryItem.findUnique({ where: { id: b.itemId } });
    if (!item) throw new BadRequestException('Unknown stock item');
    const target = this.base(item.unit, b.amount, b.unit);
    await this.prisma.$transaction(async (tx) => {
      const current = (await bagBalances(tx, id)).get(id)?.get(item.id) ?? 0;
      const delta = target - current;
      if (delta === 0) return;
      await tx.driverStockMovement.createMany({ data: [{ driverId: id, inventoryItemId: item.id, type: 'COUNT_FIX', quantityDelta: delta, reference: `bagcount:${idem}`, actorUserId: u.id, note: b.note ?? `Counted in ${d.name}'s bag` }], skipDuplicates: true });
      await this.ledger.post(tx, { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, type: 'ADJUSTMENT', quantityDelta: delta, reference: `bagcount:${idem}`, actorUserId: u.id, note: `${d.name}'s bag counted: ${delta > 0 ? '+' : ''}${showAmount(item.unit, delta)}` });
      await this.audit.record({ actorUserId: u.id, action: 'driver.bag.count', entityType: 'driver', entityId: id, before: { itemId: item.id, bag: current }, after: { bag: target } }, tx);
    });
    return this.bagView(id);
  }

  // ── Driver's own view ──
  @Get('driver/shift')
  @RequirePermissions(P.DELIVERIES_OWN)
  async myShift(@CurrentUser() u: AuthUser) {
    if (u.driverId == null) throw new ForbiddenException('No driver profile linked to this account');
    const s = await computeShift(this.prisma, u.driverId, await currentShiftStart(this.prisma, u.driverId));
    return { current: s, bag: await this.bagView(u.driverId) };
  }

  // ── helpers ──
  private async driver(id: number) {
    const d = await this.prisma.driver.findUnique({ where: { id }, select: { id: true, name: true, employmentStatus: true } });
    if (!d || d.employmentStatus === 'TERMINATED') throw new NotFoundException('Unknown driver');
    return d;
  }

  private base(unit: 'UNIT' | 'GRAM', amount: number, entered: 'g' | 'oz' | 'unit') {
    try {
      const b = toBaseUnits(unit, amount, entered);
      if (b <= 0) throw new Error('Amount is too small');
      return b;
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  private async bagView(driverId: number) {
    const bal = (await bagBalances(this.prisma, driverId)).get(driverId) ?? new Map<number, number>();
    const assigned = await assignedToDriver(this.prisma, driverId);
    const ids = [...new Set([...bal.keys(), ...[...assigned.keys()].filter((k) => bal.has(k))])];
    const items = ids.length ? await this.prisma.inventoryItem.findMany({ where: { id: { in: ids } } }) : [];
    const names = new Map((await this.prisma.productCache.findMany({ where: { wcProductId: { in: items.map((i) => i.wcProductId) } }, select: { wcProductId: true, name: true } })).map((p) => [p.wcProductId, p.name]));
    const rows = items
      .map((it) => {
        const base = bal.get(it.id) ?? 0;
        const res = assigned.get(it.id) ?? 0;
        return {
          itemId: it.id,
          name: it.wcVariationId === 0 ? (names.get(it.wcProductId) ?? it.label) : it.label,
          unit: it.unit === 'GRAM' ? 'g' : 'pcs',
          base,
          onHand: showAmount(it.unit, base),
          forOrders: showAmount(it.unit, res),
          free: showAmount(it.unit, base - res),
          short: res > base,
        };
      })
      .filter((r) => r.base !== 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    return { items: rows };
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
