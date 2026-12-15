import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { holderOf, packKey, trackedLines } from './driver-packs';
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

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const lineSchema = z
  .object({
    wcProductId: z.number().int().positive(),
    /** A size of the product; 0 for a simple product or a custom weight. */
    wcVariationId: z.number().int().min(0).default(0),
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
});
const listSchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
  q: z.string().trim().max(80).optional(),
  status: z.enum(['ACTIVE', 'VOIDED', 'all']).default('all'),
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
    const all = q.status === 'all' && !q.q ? rows : await this.prisma.manualSale.findMany({ where: { createdAt: { gte: since }, status: 'ACTIVE' }, select: { total: true, costTotal: true, status: true } });
    const active = all.filter((r) => r.status === 'ACTIVE');
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const blocks = await loadBlockList(this.prisma);
    return {
      summary: {
        count: active.length,
        today: rows.filter((r) => r.status === 'ACTIVE' && r.createdAt >= startOfToday).length,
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
      messageOrders: mine.filter((x) => x.status === 'ACTIVE').length,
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

    const products = await this.prisma.productCache.findMany({ where: { wcProductId: { in: [...new Set(b.lines.map((l) => l.wcProductId))] } }, include: { variations: true } });
    const sale = await this.prisma.$transaction(async (tx) => {
      const costOf = await loadCostLookup(tx, b.lines.map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId })), new Date());
      const prepared: {
        wcProductId: number; wcVariationId: number; name: string; quantity: number; grams: number | null;
        unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal; unitCost: Prisma.Decimal | null; stockDelta: number;
        target: { wcProductId: number; wcVariationId: number };
      }[] = [];
      for (const l of b.lines) {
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
      // Lines on the delivering driver's own stock sheet leave the sheet; everything else leaves the main stock.
      const holder = b.driverId ? await holderOf(tx, b.driverId) : null;
      const onSheet = holder != null ? await trackedLines(tx, [holder]) : new Set<string>();
      for (const [i, line] of created.lines.entries()) {
        if (holder != null && !line.grams && onSheet.has(packKey(holder, line.wcProductId, line.wcVariationId))) {
          await tx.driverPackMovement.create({ data: { holderDriverId: holder, wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, type: 'SALE', quantityDelta: -line.quantity, reference: `pack:manual:${created.id}:line:${line.id}`, actorUserId: u.id, note: `Phone order M${created.id}` } });
          continue;
        }
        await this.ledger.post(tx, {
          wcProductId: prepared[i].target.wcProductId,
          wcVariationId: prepared[i].target.wcVariationId,
          label: line.name,
          type: 'SALE',
          quantityDelta: line.stockDelta,
          reference: `manual:${created.id}:line:${line.id}`,
          actorUserId: u.id,
          note: `Message order M${created.id}${b.customerName ? ` (${b.customerName})` : ''}`,
        });
      }
      await this.audit.record({ actorUserId: u.id, action: 'manual_sale.create', entityType: 'manual_sale', entityId: created.id, after: { ...b, total: created.total.toString() } }, tx);
      return created;
    });
    void this.queue.pushStockStatusDiffs().catch(() => undefined);
    return this.view(sale, true);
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
      driverId: s.driverId,
      paymentMethod: s.paymentMethod,
      total: s.total.toFixed(2),
      cost: showMoney ? s.costTotal?.toFixed(2) ?? null : null,
      profit: showMoney && s.costTotal != null ? s.total.sub(s.costTotal).toFixed(2) : null,
      lines: s.lines.map((l) => ({
        name: l.name,
        quantity: l.quantity,
        grams: l.grams?.toString() ?? null,
        lineTotal: l.lineTotal.toFixed(2),
        stockUsed: l.grams ? `${l.grams} g` : Math.abs(l.stockDelta) !== l.quantity ? `${Math.abs(l.stockDelta) / GRAM_SCALE} g` : `${l.quantity} pcs`,
      })),
    };
  }
}

