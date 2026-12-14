import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, parseIdempotencyKey, ZodPipe } from '../common/validation';
import { SynchronizationModule } from '../synchronization/synchronization.module';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';

const supplierSchema = z.object({
  name: z.string().min(1).max(160),
  contactName: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
  email: z.email().max(191).optional(),
  address: z.string().max(255).optional(),
  licenseNumber: z.string().max(80).optional(),
  notes: z.string().max(4000).optional(),
  isActive: z.boolean().optional(),
});
const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const poSchema = z.object({
  supplierId: z.number().int().positive(),
  reference: z.string().min(1).max(40),
  expectedAt: z.iso.date().optional(),
  invoiceNumber: z.string().max(80).optional(),
  freightCost: money.default('0'),
  items: z.array(z.object({ wcProductId: z.number().int().positive(), wcVariationId: z.number().int().min(0).default(0), quantityOrdered: z.number().int().positive().max(100000), unitCost: z.string().regex(/^\d+(\.\d{1,4})?$/) })).min(1).max(200),
});
const receiveSchema = z.object({ lines: z.array(z.object({ itemId: z.number().int().positive(), quantity: z.number().int().positive() })).min(1), updateProductCost: z.boolean().default(true) });
const paymentSchema = z.object({ purchaseOrderId: z.number().int().positive().optional(), amount: money, paidAt: z.iso.datetime({ offset: true }).or(z.iso.date()), method: z.string().min(1).max(40), reference: z.string().max(80).optional() });

@Controller()
export class SuppliersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: InventoryLedgerService,
  ) {}

  @Get('suppliers')
  @RequirePermissions(P.SUPPLIERS_READ)
  list() {
    return this.prisma.supplier.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('suppliers')
  @RequirePermissions(P.SUPPLIERS_MANAGE)
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(supplierSchema)) b: z.infer<typeof supplierSchema>) {
    const s = await this.prisma.supplier.create({ data: b });
    await this.audit.record({ actorUserId: u.id, action: 'supplier.create', entityType: 'supplier', entityId: s.id, after: { name: s.name } });
    return s;
  }

  @Patch('suppliers/:id')
  @RequirePermissions(P.SUPPLIERS_MANAGE)
  async update(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(supplierSchema.partial())) b: Partial<z.infer<typeof supplierSchema>>) {
    const s = await this.prisma.supplier.update({ where: { id }, data: b });
    await this.audit.record({ actorUserId: u.id, action: 'supplier.update', entityType: 'supplier', entityId: id, after: b });
    return s;
  }

  @Get('purchase-orders')
  @RequirePermissions(P.SUPPLIERS_READ)
  pos() {
    return this.prisma.purchaseOrder.findMany({ include: { supplier: { select: { id: true, name: true } }, items: true, payments: true }, orderBy: { id: 'desc' }, take: 200 });
  }

  @Post('purchase-orders')
  @RequirePermissions(P.SUPPLIERS_MANAGE)
  async createPo(@CurrentUser() u: AuthUser, @Body(new ZodPipe(poSchema)) b: z.infer<typeof poSchema>) {
    const po = await this.prisma.purchaseOrder.create({
      data: {
        supplierId: b.supplierId,
        reference: b.reference,
        status: 'ORDERED',
        orderedAt: new Date(),
        expectedAt: b.expectedAt ? new Date(b.expectedAt) : null,
        invoiceNumber: b.invoiceNumber,
        freightCost: b.freightCost,
        createdBy: u.id,
        items: { create: b.items },
      },
      include: { items: true },
    });
    await this.audit.record({ actorUserId: u.id, action: 'purchase_order.create', entityType: 'purchase_order', entityId: po.id, after: { reference: po.reference, lines: b.items.length } });
    return po;
  }

  /** Receiving stock posts PURCHASE_RECEIPT movements (idempotent per Idempotency-Key + line). */
  @Post('purchase-orders/:id/receive')
  @RequirePermissions(P.INVENTORY_RECEIVE)
  @HttpCode(200)
  async receive(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string | undefined, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(receiveSchema)) b: z.infer<typeof receiveSchema>) {
    const idem = parseIdempotencyKey(key);
    return this.prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
      if (!po) throw new NotFoundException();
      if (po.status === 'CANCELLED' || po.status === 'RECEIVED') throw new ConflictException(`Purchase order is ${po.status}`);
      const totalOrdered = po.items.reduce((a, i) => a + i.quantityOrdered, 0);
      for (const line of b.lines) {
        const item = po.items.find((i) => i.id === line.itemId);
        if (!item) throw new BadRequestException(`Line ${line.itemId} is not on this purchase order`);
        const m = await this.ledger.post(tx, {
          wcProductId: item.wcProductId,
          wcVariationId: item.wcVariationId,
          type: 'PURCHASE_RECEIPT',
          quantityDelta: line.quantity,
          reference: `po:${po.id}:item:${item.id}:${idem}`,
          unitCost: item.unitCost.toString(),
          actorUserId: u.id,
          note: `PO ${po.reference}`,
        });
        if (!m.applied) continue; // replay
        if (item.quantityReceived + line.quantity > item.quantityOrdered) throw new BadRequestException(`Receiving more than ordered on line ${item.id}`);
        await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { quantityReceived: { increment: line.quantity } } });
        const freightPerUnit = totalOrdered ? Number(po.freightCost) / totalOrdered : 0;
        await tx.purchaseCost.upsert({ where: { purchaseOrderItemId: item.id }, create: { purchaseOrderItemId: item.id, unitCost: item.unitCost, freightAllocated: freightPerUnit.toFixed(4) }, update: {} });
        if (b.updateProductCost) {
          const landed = (Number(item.unitCost) + freightPerUnit).toFixed(4);
          await tx.productCostHistory.create({ data: { wcProductId: item.wcProductId, wcVariationId: item.wcVariationId, unitCost: landed, effectiveFrom: new Date(), supplierId: po.supplierId, note: `Received on PO ${po.reference}`, createdBy: u.id } });
        }
      }
      const fresh = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } });
      const status = fresh.every((i) => i.quantityReceived >= i.quantityOrdered) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      await tx.purchaseOrder.update({ where: { id }, data: { status } });
      await this.audit.record({ actorUserId: u.id, action: 'purchase_order.receive', entityType: 'purchase_order', entityId: id, after: { lines: b.lines, status } }, tx);
      return tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
    });
  }

  @Post('suppliers/:id/payments')
  @RequirePermissions(P.FINANCIALS_MANAGE)
  async pay(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.supplierPayment.create({ data: { supplierId: id, purchaseOrderId: b.purchaseOrderId, amount: b.amount, paidAt: new Date(b.paidAt), method: b.method, reference: b.reference, createdBy: u.id } });
      await tx.financialTransaction.create({ data: { direction: 'OUTFLOW', category: 'SUPPLIER_PAYMENT', amount: b.amount, occurredAt: new Date(b.paidAt), reference: `supplier_payment:${p.id}`, description: `Supplier ${id}`, createdBy: u.id } });
      await this.audit.record({ actorUserId: u.id, action: 'supplier.payment', entityType: 'supplier', entityId: id, after: b }, tx);
      return p;
    });
  }
}

@Module({ imports: [SynchronizationModule], controllers: [SuppliersController] })
export class SuppliersModule {}
