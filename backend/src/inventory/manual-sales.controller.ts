import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { manualStockSummary, packKey, sheetHoldersFor, trackedLines } from './driver-packs';
import { NotificationsService } from '../notifications/notifications.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { InventoryLedgerService } from './inventory-ledger.service';
import { SyncQueueService } from '../synchronization/sync-queue.service';
import { GRAM_SCALE, resolveTarget } from './stock-units';
import { loadCostLookup } from '../financials/cost-resolver';
import { idsByPhoneDigits, idsMatching } from '../common/search';
import { loadBlockList, phoneKey } from '../customers/blocking';
import { CUSTOMER_ASSIGNED_TEXT } from '../deliveries/deliveries.module';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const lineSchema = z
  .object({
    /** Website product; negative = an "Other items" line of the driver's sheet (its id as the sheet gives it). */
    wcProductId: z.number().int().refine((v) => v !== 0, 'Choose a product'),
    /** A size of the product; 0 for a simple product or a custom weight; negative for an "Other items" line. */
    wcVariationId: z.number().int().default(0),
    quantity: z.number().int().positive().max(1000).default(1),
    /** Custom weight from the product's gram pool (instead of a size). */
    grams: z.number().positive().max(100000).optional(),
    /** Price for the whole line; defaults to website price × quantity. */
    lineTotal: money.optional(),
  })
  .refine((l) => !(l.grams && l.wcVariationId), 'Choose a size or a weight, not both');
const createSchema = z.object({
  channel: z.string().max(40).optional(),
  customerName: z.string().max(120).optional(),
  customerPhone: z.string().max(40).optional(),
  address: z.string().max(255).optional(),
  note: z.string().max(500).optional(),
  lines: z.array(lineSchema).min(1).max(50),
  /** Final amount the customer pays; defaults to the sum of the lines. */
  total: money.optional(),
  /** Driver who delivers it: lines on their stock sheet come off the sheet instead of the main stock. */
  driverId: z.number().int().positive().optional(),
  paymentMethod: z.enum(['CASH', 'EMT', 'OTHER']).optional(),
  /** The driver still has to deliver it: stock is taken when it is marked delivered (needs a driver). */
  deliverLater: z.boolean().default(false),
});
const listSchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
  q: z.string().trim().max(80).optional(),
  status: z.enum(['ACTIVE', 'VOIDED', 'PENDING', 'all']).default('all'),
});
const lookupSchema = z.object({ phone: z.string().trim().min(7).max(40) });
const voidSchema = z.object({ reason: z.string().min(1).max(255) });

const dec = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);
const option = (attrs: unknown) => (Array.isArray(attrs) ? (attrs as { option?: string }[]).map((a) => a.option ?? '').join(' / ') : '');

/**
 * Orders taken outside the website (text message, WhatsApp, phone call).
 * Saving one deducts its stock right away; voiding one puts the stock back (owner's explicit action).
 */
@Controller('manual-sales')
export class ManualSalesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryLedgerService,
    private readonly audit: AuditService,
    private readonly queue: SyncQueueService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions(P.INVENTORY_READ)
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const showMoney = hasPermission(u, P.FINANCIALS_VIEW);
    const since = new Date(Date.now() - q.days * 86400_000);
    const where: Prisma.ManualSaleWhereInput = { createdAt: { gte: since } };
    if (q.status !== 'all') where.status = q.status;
    if (q.q) {
      const num = /^m?(\d+)$/i.exec(q.q.replace(/^#/, ''));
      const ids = await idsMatching(this.prisma, 'manual_sales', ['customer_name', 'customer_phone', 'address', 'note'], q.q);
      if (/^[\d\s()+.-]{4,}$/.test(q.q)) ids.push(...(await idsByPhoneDigits(this.prisma, 'manual_sales', 'customer_phone', q.q)));
      where.id = { in: [...ids, ...(num ? [Number(num[1])] : [])] };
    }
    const rows = await this.prisma.manualSale.findMany({ where, include: { lines: { orderBy: { id: 'asc' } } }, orderBy: { id: 'desc' }, take: 300 });
    // Summary always counts every non-cancelled order of the period, whatever the filter.
    const all = q.status === 'all' && !q.q ? rows : await this.prisma.manualSale.findMany({ where: { createdAt: { gte: since }, status: { not: 'VOIDED' } }, select: { total: true, costTotal: true, status: true } });
    const active = all.filter((r) => r.status !== 'VOIDED');
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const blocks = await loadBlockList(this.prisma);
    return {
      summary: {
        count: active.length,
        today: rows.filter((r) => r.status !== 'VOIDED' && r.createdAt >= startOfToday).length,
        waiting: rows.filter((r) => r.status === 'PENDING').length,
        total: showMoney ? active.reduce((a, r) => a.add(r.total), dec(0)).toFixed(2) : undefined,
        profit: showMoney && active.every((r) => r.costTotal != null) ? active.reduce((a, r) => a.add(r.total).sub(r.costTotal ?? 0), dec(0)).toFixed(2) : undefined,
      },
      items: rows.map((r) => ({ ...this.view(r, showMoney), customerBlocked: !!blocks.match({ customerRefId: null, customerPhone: r.customerPhone }) })),
    };
  }

  /**
   * Fills in a message order from the phone number: the website customer with that number (name, city, blocked)
   * and the last message order from it (name, address).
   */
  @Get('customer-lookup')
  @RequirePermissions(P.INVENTORY_APPROVE)
  async lookup(@CurrentUser() u: AuthUser, @Query(new ZodPipe(lookupSchema)) q: z.infer<typeof lookupSchema>) {
    const key = phoneKey(q.phone);
    if (!key) return { found: false };
    const digits = key.slice(-7);
    const candidates = await idsByPhoneDigits(this.prisma, 'customer_reference_records', 'phone', digits, 50);
    const customers = candidates.length ? await this.prisma.customerReferenceRecord.findMany({ where: { id: { in: candidates } }, orderBy: { lastOrderAt: 'desc' } }) : [];
    const customer = customers.find((c) => phoneKey(c.phone) === key) ?? null;
    const saleIds = await idsByPhoneDigits(this.prisma, 'manual_sales', 'customer_phone', digits, 50);
    const sales = saleIds.length ? await this.prisma.manualSale.findMany({ where: { id: { in: saleIds } }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { id: 'asc' } } } }) : [];
    const mine = sales.filter((x) => phoneKey(x.customerPhone) === key);
    const last = mine[0];
    const showCustomer = hasPermission(u, P.CUSTOMERS_READ);
    return {
      found: !!(customer || last),
      name: last?.customerName ?? customer?.displayName ?? null,
      address: last?.address ?? null,
      city: customer?.city ?? null,
      customerId: showCustomer ? customer?.id ?? null : null,
      websiteOrders: customer?.orderCount ?? 0,
      messageOrders: mine.filter((x) => x.status !== 'VOIDED').length,
      blocked: customer?.blockedAt ? { reason: customer.blockedReason } : (await loadBlockList(this.prisma)).match({ customerRefId: null, customerPhone: q.phone }) ? { reason: null } : null,
      lastOrder: last ? { number: `M${last.id}`, createdAt: last.createdAt.toISOString(), lines: last.lines.map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId, name: l.name, quantity: l.quantity, grams: l.grams?.toString() ?? null, lineTotal: l.lineTotal.toFixed(2) })) } : null,
    };
  }

  @Post()
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async create(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Body(new ZodPipe(createSchema)) b: z.infer<typeof createSchema>) {
    const idem = parseIdempotencyKey(key);
    const existing = await this.prisma.manualSale.findUnique({ where: { idempotencyKey: idem }, include: { lines: true } });
    if (existing) return this.view(existing, true);

    if (b.deliverLater && !b.driverId) throw new BadRequestException('Choose the driver who delivers it');
    if (b.lines.some((l) => l.wcProductId < 0) && !b.driverId) throw new BadRequestException("Items from a driver's sheet need that driver");
    const products = await this.prisma.productCache.findMany({ where: { wcProductId: { in: [...new Set(b.lines.filter((l) => l.wcProductId > 0).map((l) => l.wcProductId))] } }, include: { variations: true } });
    const holders = b.driverId ? await sheetHoldersFor(this.prisma, b.driverId) : [];
    const sale = await this.prisma.$transaction(async (tx) => {
      const costOf = await loadCostLookup(tx, b.lines.filter((l) => l.wcProductId > 0).map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId })), new Date());
      const prepared: {
        wcProductId: number; wcVariationId: number; name: string; quantity: number; grams: number | null;
        unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal; unitCost: Prisma.Decimal | null; stockDelta: number;
        target: { wcProductId: number; wcVariationId: number };
      }[] = [];
      for (const l of b.lines) {
        if (l.wcProductId < 0 || l.wcVariationId < 0) {
          // An "Other items" line of the driver's sheet (papers, pipes…): no website price, the owner types it.
          const c = await tx.driverCustomLine.findUnique({ where: { id: -(l.wcVariationId < 0 ? l.wcVariationId : l.wcProductId) } });
          if (!c || !holders.includes(c.holderDriverId)) throw new BadRequestException("This item is not on the driver's sheet");
          const lineTotal = l.lineTotal ? dec(l.lineTotal) : dec(0);
          prepared.push({
            wcProductId: l.wcProductId, wcVariationId: -c.id, name: c.size && c.size !== 'Qty' ? `${c.name} · ${c.size}` : c.name, quantity: l.quantity, grams: null,
            unitPrice: lineTotal.div(l.quantity).toDecimalPlaces(2), lineTotal, unitCost: null, stockDelta: -l.quantity, target: { wcProductId: l.wcProductId, wcVariationId: -c.id },
          });
          continue;
        }
        const p = products.find((x) => x.wcProductId === l.wcProductId);
        if (!p) throw new BadRequestException(`Unknown product ${l.wcProductId}`);
        if (l.grams) {
          const pool = await tx.inventoryItem.findUnique({ where: { wcProductId_wcVariationId: { wcProductId: p.wcProductId, wcVariationId: 0 } } });
          if (!pool || pool.unit !== 'GRAM') throw new BadRequestException(`${p.name} is not sold by weight`);
          const perGram = costOf(p.wcProductId, 0);
          const lineTotal = l.lineTotal ? dec(l.lineTotal) : null;
          if (!lineTotal) throw new BadRequestException(`Enter the price for ${l.grams} g of ${p.name}`);
          prepared.push({
            wcProductId: p.wcProductId, wcVariationId: 0, name: `${p.name} · ${l.grams} g`, quantity: 1, grams: l.grams,
            unitPrice: lineTotal, lineTotal, unitCost: perGram ? dec(perGram.unitCost).mul(l.grams) : null,
            stockDelta: -Math.round(l.grams * GRAM_SCALE), target: { wcProductId: p.wcProductId, wcVariationId: 0 },
          });
          continue;
        }
        const v = l.wcVariationId ? p.variations.find((x) => x.wcVariationId === l.wcVariationId) : null;
        if (l.wcVariationId && !v) throw new BadRequestException(`Unknown size for ${p.name}`);
        if (!l.wcVariationId && p.type === 'variable') throw new BadRequestException(`Choose a size for ${p.name}`);
        const listPrice = dec(v?.price ?? p.price ?? 0);
        const lineTotal = l.lineTotal ? dec(l.lineTotal) : listPrice.mul(l.quantity);
        const target = (await resolveTarget(tx, l.wcProductId, l.wcVariationId)) ?? { itemId: 0, wcProductId: l.wcProductId, wcVariationId: l.wcVariationId, factor: 1 };
        const cost = costOf(l.wcProductId, l.wcVariationId);
        prepared.push({
          wcProductId: l.wcProductId, wcVariationId: l.wcVariationId, name: v ? `${p.name} · ${option(v.attributes)}` : p.name,
          quantity: l.quantity, grams: null, unitPrice: lineTotal.div(l.quantity).toDecimalPlaces(2), lineTotal,
          unitCost: cost ? dec(cost.unitCost) : null, stockDelta: -l.quantity * target.factor,
          target: { wcProductId: target.wcProductId, wcVariationId: target.wcVariationId },
        });
      }
      const linesTotal = prepared.reduce((a, l) => a.add(l.lineTotal), dec(0));
      const costKnown = prepared.every((l) => l.unitCost != null);
      const created = await tx.manualSale.create({
        data: {
          idempotencyKey: idem,
          status: b.deliverLater ? 'PENDING' : 'ACTIVE',
          deliveredAt: b.deliverLater ? null : new Date(),
          driverId: b.driverId ?? null, paymentMethod: b.paymentMethod ?? null,
          channel: b.channel, customerName: b.customerName, customerPhone: b.customerPhone, address: b.address, note: b.note,
          total: b.total ? dec(b.total) : linesTotal,
          costTotal: costKnown ? prepared.reduce((a, l) => a.add(l.grams ? l.unitCost! : l.unitCost!.mul(l.quantity)), dec(0)).toDecimalPlaces(2) : null,
          createdBy: u.id,
          lines: {
            create: prepared.map((l) => ({
              wcProductId: l.wcProductId, wcVariationId: l.wcVariationId, name: l.name.slice(0, 255), quantity: l.quantity,
              grams: l.grams, unitPrice: l.unitPrice, lineTotal: l.lineTotal, unitCost: l.unitCost?.toDecimalPlaces(4) ?? null, stockDelta: l.stockDelta,
            })),
          },
        },
        include: { lines: { orderBy: { id: 'asc' } } },
      });
      if (!b.deliverLater) await this.takeStock(tx, created, u.id);
      await this.audit.record({ actorUserId: u.id, action: 'manual_sale.create', entityType: 'manual_sale', entityId: created.id, after: { ...b, total: created.total.toString() } }, tx);
      return created;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    if (sale.status === 'ACTIVE' && sale.driverId) return { ...this.view(sale, true), stockSummary: (await manualStockSummary(this.prisma, sale.id)).text };
    return this.view(sale, true);
  }

  /**
   * WhatsApp / SMS text for the driver of a phone order (Paul, 2026-12-21), laid out like the website orders' message;
   * the owner can edit it before sending from their own phone. Also the customer's number for the "ETA" message.
   */
  @Get(':id/driver-message')
  @RequirePermissions(P.INVENTORY_APPROVE)
  async driverMessage(@Param('id', new ZodPipe(idParam)) id: number, @Query(new ZodPipe(z.object({ driverId: z.coerce.number().int().positive().optional() }))) q: { driverId?: number }) {
    const s = await this.prisma.manualSale.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } });
    if (!s) throw new NotFoundException('Unknown message order');
    const driverId = q.driverId ?? s.driverId;
    const driver = driverId ? await this.prisma.driver.findUnique({ where: { id: driverId }, select: { id: true, name: true, phone: true, whatsapp: true } }) : null;
    return {
      driver,
      text: buildPhoneOrderMessage(s, driver?.name ?? null),
      customerNote: s.note?.trim() || null,
      orderNumber: `M${s.id}`,
      customer: { name: s.customerName ?? null, phone: s.customerPhone?.trim() || null },
      customerText: CUSTOMER_ASSIGNED_TEXT,
    };
  }

  /**
   * The driver handed a waiting phone order to the customer: its stock comes off now (lines on the driver's sheet
   * leave the sheet, the rest the main stock) and the owners get a notification of what was taken.
   */
  @Post(':id/deliver')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async deliver(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number) {
    const { sale, changed } = await this.prisma.$transaction(async (tx) => {
      const s = await tx.manualSale.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } });
      if (!s) throw new NotFoundException('Unknown message order');
      if (s.status === 'VOIDED') throw new BadRequestException('This order was cancelled');
      if (s.status === 'ACTIVE') return { sale: s, changed: false };
      const moved = await tx.manualSale.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'ACTIVE', deliveredAt: new Date() } });
      if (moved.count === 0) return { sale: s, changed: false };
      await this.takeStock(tx, s, u.id);
      await this.audit.record({ actorUserId: u.id, action: 'manual_sale.deliver', entityType: 'manual_sale', entityId: id }, tx);
      return { sale: (await tx.manualSale.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } }))!, changed: true };
    });
    const summary = await manualStockSummary(this.prisma, id);
    if (changed) {
      void this.queue.pushStockStatusDiffs().catch(() => undefined);
      await this.notifications
        .notifyRoles(['ADMINISTRATOR'], 'delivery.completed', `✅ M${id} delivered${summary.driverName ? ` by ${summary.driverName}` : ''} · stock updated`, `manual.delivered:${id}`, { body: summary.text || undefined })
        .catch(() => undefined);
    }
    return { ...this.view(sale, true), stockSummary: summary.text };
  }

  /**
   * Takes a phone order's stock: lines on the delivering driver's own sheet (website products or "Other items") leave
   * the sheet; everything else leaves the main stock. Each line is posted once (references are unique).
   */
  private async takeStock(tx: Prisma.TransactionClient, sale: Prisma.ManualSaleGetPayload<{ include: { lines: true } }>, actor: number) {
    const holders = sale.driverId ? await sheetHoldersFor(tx, sale.driverId) : [];
    const onSheet = holders.length ? await trackedLines(tx, holders) : new Set<string>();
    const note = `Phone order M${sale.id}${sale.customerName ? ` (${sale.customerName})` : ''}`;
    for (const line of sale.lines) {
      const ref = `pack:manual:${sale.id}:line:${line.id}`;
      if (line.wcProductId < 0 || line.wcVariationId < 0) {
        const c = await tx.driverCustomLine.findUnique({ where: { id: -line.wcVariationId } });
        const holder = c && holders.includes(c.holderDriverId) ? c.holderDriverId : holders[0];
        if (holder == null) continue;
        const done = await tx.driverPackMovement.createMany({ data: [{ holderDriverId: holder, wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, type: 'SALE', quantityDelta: -line.quantity, reference: ref, actorUserId: actor, note }], skipDuplicates: true });
        if (done.count && c && c.holderDriverId === holder) await tx.driverCustomLine.update({ where: { id: c.id }, data: { quantity: { decrement: line.quantity } } });
        continue;
      }
      const holder = line.grams ? undefined : holders.find((h) => onSheet.has(packKey(h, line.wcProductId, line.wcVariationId)));
      if (holder != null) {
        await tx.driverPackMovement.createMany({ data: [{ holderDriverId: holder, wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, type: 'SALE', quantityDelta: -line.quantity, reference: ref, actorUserId: actor, note }], skipDuplicates: true });
        continue;
      }
      const target = line.grams ? { wcProductId: line.wcProductId, wcVariationId: 0 } : ((await resolveTarget(tx, line.wcProductId, line.wcVariationId)) ?? { wcProductId: line.wcProductId, wcVariationId: line.wcVariationId });
      await this.ledger.post(tx, {
        wcProductId: target.wcProductId,
        wcVariationId: target.wcVariationId,
        label: line.name,
        type: 'SALE',
        quantityDelta: line.stockDelta,
        reference: `manual:${sale.id}:line:${line.id}`,
        actorUserId: actor,
        note,
      });
    }
  }

  /** Undo a message order entered by mistake or cancelled before the goods left: its stock goes back. */
  @Post(':id/void')
  @RequirePermissions(P.INVENTORY_APPROVE)
  @HttpCode(200)
  async void(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(voidSchema)) b: z.infer<typeof voidSchema>) {
    const sale = await this.prisma.$transaction(async (tx) => {
      const s = await tx.manualSale.findUnique({ where: { id }, include: { lines: true } });
      if (!s) throw new NotFoundException('Unknown message order');
      if (s.status === 'VOIDED') return s;
      for (const line of s.lines) {
        const sold = await tx.inventoryMovement.findUnique({ where: { type_reference: { type: 'SALE', reference: `manual:${s.id}:line:${line.id}` } }, include: { inventoryItem: true } });
        if (!sold) continue;
        await this.ledger.post(tx, {
          wcProductId: sold.inventoryItem.wcProductId,
          wcVariationId: sold.inventoryItem.wcVariationId,
          type: 'SALE_REVERSAL',
          quantityDelta: -sold.quantityDelta,
          reference: `manual:${s.id}:line:${line.id}:void`,
          actorUserId: u.id,
          note: `Message order M${s.id} voided: ${b.reason}`,
        });
      }
      const sheetSales = await tx.driverPackMovement.findMany({ where: { type: 'SALE', reference: { in: s.lines.map((l) => `pack:manual:${s.id}:line:${l.id}`) } } });
      for (const m of sheetSales) {
        if (m.wcVariationId < 0 || m.wcProductId < 0) {
          const back = await tx.driverPackMovement.createMany({ data: [{ holderDriverId: m.holderDriverId, wcProductId: m.wcProductId, wcVariationId: m.wcVariationId, type: 'SALE_REVERSAL', quantityDelta: -m.quantityDelta, reference: `${m.reference}:void`, actorUserId: u.id, note: `Phone order M${s.id} cancelled` }], skipDuplicates: true });
          const c = await tx.driverCustomLine.findUnique({ where: { id: -m.wcVariationId } });
          if (back.count && c && c.holderDriverId === m.holderDriverId) await tx.driverCustomLine.update({ where: { id: c.id }, data: { quantity: { increment: -m.quantityDelta } } });
          continue;
        }
        await tx.driverPackMovement.createMany({ data: [{ holderDriverId: m.holderDriverId, wcProductId: m.wcProductId, wcVariationId: m.wcVariationId, type: 'SALE_REVERSAL', quantityDelta: -m.quantityDelta, reference: `${m.reference}:void`, actorUserId: u.id, note: `Phone order M${s.id} cancelled` }], skipDuplicates: true });
      }
      const updated = await tx.manualSale.update({ where: { id }, data: { status: 'VOIDED', voidedAt: new Date(), voidedBy: u.id, voidReason: b.reason }, include: { lines: { orderBy: { id: 'asc' } } } });
      await this.audit.record({ actorUserId: u.id, action: 'manual_sale.void', entityType: 'manual_sale', entityId: id, after: b }, tx);
      return updated;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    return this.view(sale, true);
  }

  private view(s: Prisma.ManualSaleGetPayload<{ include: { lines: true } }>, showMoney: boolean) {
    return {
      id: s.id,
      number: `M${s.id}`,
      status: s.status,
      channel: s.channel,
      customerName: s.customerName,
      customerPhone: s.customerPhone,
      address: s.address,
      note: s.note,
      createdAt: s.createdAt.toISOString(),
      voidReason: s.voidReason,
      deliveredAt: s.deliveredAt?.toISOString() ?? null,
      driverId: s.driverId,
      paymentMethod: s.paymentMethod,
      total: s.total.toFixed(2),
      cost: showMoney ? s.costTotal?.toFixed(2) ?? null : null,
      profit: showMoney && s.costTotal != null ? s.total.sub(s.costTotal).toFixed(2) : null,
      lines: s.lines.map((l) => ({
        wcProductId: l.wcProductId,
        wcVariationId: l.wcVariationId,
        name: l.name,
        quantity: l.quantity,
        grams: l.grams?.toString() ?? null,
        lineTotal: l.lineTotal.toFixed(2),
        stockUsed: s.status === 'PENDING' ? `${l.quantity} pcs (when delivered)` : l.grams ? `${l.grams} g` : Math.abs(l.stockDelta) !== l.quantity ? `${Math.abs(l.stockDelta) / GRAM_SCALE} g` : `${l.quantity} pcs`,
      })),
    };
  }
}


/** Same layout as the website orders' driver message: who, where, what, how they pay. */
export function buildPhoneOrderMessage(
  s: { id: number; customerName: string | null; customerPhone: string | null; address: string | null; note: string | null; total: Prisma.Decimal; paymentMethod: string | null; lines: { name: string; quantity: number; grams: Prisma.Decimal | null }[] },
  driverName: string | null,
): string {
  const due = s.total.toFixed(2);
  const method = (s.paymentMethod ?? '').toUpperCase();
  const pay = method === 'CASH' ? `Collect $${due} cash` : method === 'EMT' ? `$${due} by e-Transfer (EMT): check it is received` : `$${due}`;
  const address = s.address?.replace(/\s+/g, ' ').trim() ?? '';
  return [
    `${driverName ? `Hi ${driverName}, ` : ''}new delivery M${s.id} (phone order)`,
    '',
    `Customer: ${s.customerName ?? '-'}`,
    ...(s.customerPhone ? [`Phone: ${s.customerPhone}`] : []),
    `Address: ${address || '-'}`,
    ...(address ? [`Map: https://maps.google.com/?q=${encodeURIComponent(address)}`] : []),
    '',
    'Items:',
    ...s.lines.map((l) => `- ${l.grams ? `${l.grams.toString()} g` : `${l.quantity} x`} ${l.name.replace(/\s+/g, ' ').trim()}`),
    '',
    `Payment: ${pay}`,
    ...(s.note?.trim() ? [`Note: ${s.note.trim()}`] : []),
  ].join('\n');
}
