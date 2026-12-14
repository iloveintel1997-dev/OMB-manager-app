import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, ZodPipe } from '../common/validation';
import { toCents } from '../common/money';

const paymentSchema = z.object({
  receivedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  method: z.string().max(60).optional(),
  note: z.string().max(255).optional(),
  status: z.enum(['RECEIVED', 'PARTIAL', 'DISPUTED', 'WRITTEN_OFF']).optional(),
});

/** Whitelisted, typed settings. Anything not listed here cannot be written through the API. */
const SETTINGS = {
  business: { 'inventory.mode': z.enum(['LEDGER', 'WOO_MANAGED']), timezone: z.string().max(60) },
  delivery: { push_completed_on_delivered: z.boolean(), gps_tracking_enabled: z.boolean() },
  financial: { low_margin_alert_percent: z.number().min(0).max(100) },
} as const;
type Group = keyof typeof SETTINGS;

@Controller()
export class FinancialsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Records money actually received for an order (e-Transfer arrived, COD collected). */
  @Post('orders/:id/payment')
  @RequirePermissions(P.PAYMENTS_RECORD)
  async recordPayment(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(paymentSchema)) b: z.infer<typeof paymentSchema>) {
    const recon = await this.prisma.paymentReconciliation.findUnique({ where: { orderId: id }, include: { order: true } });
    if (!recon) throw new NotFoundException();
    const received = toCents(b.receivedAmount);
    const expected = toCents(recon.expectedAmount);
    const status = b.status ?? (received >= expected ? 'RECEIVED' : received > 0 ? 'PARTIAL' : 'UNPAID');
    if (received > expected * 2 + 100) throw new BadRequestException('Received amount looks wrong');
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.paymentReconciliation.update({ where: { orderId: id }, data: { receivedAmount: b.receivedAmount, receivedAt: b.receivedAt ? new Date(b.receivedAt) : new Date(), method: b.method ?? recon.method, note: b.note, status, confirmedBy: u.id } });
      await tx.financialTransaction.upsert({
        where: { reference: `order_payment:${recon.order.wcOrderId}` },
        create: { direction: 'INFLOW', category: 'ORDER_PAYMENT', amount: b.receivedAmount, occurredAt: r.receivedAt!, reference: `order_payment:${recon.order.wcOrderId}`, description: `Order #${recon.order.wcOrderNumber}`, createdBy: u.id },
        update: { amount: b.receivedAmount, occurredAt: r.receivedAt! },
      });
      await this.audit.record({ actorUserId: u.id, action: 'payment.record', entityType: 'order', entityId: recon.order.wcOrderId, before: { received: recon.receivedAmount, status: recon.status }, after: { received: b.receivedAmount, status } }, tx);
      return r;
    });
  }

  @Get('settings')
  @RequirePermissions(P.SETTINGS_MANAGE)
  async settings() {
    const [business, delivery, financial] = await Promise.all([this.prisma.businessSetting.findMany(), this.prisma.deliverySetting.findMany(), this.prisma.financialSetting.findMany()]);
    return { business, delivery, financial };
  }

  @Put('settings/:group/:key')
  @RequirePermissions(P.SETTINGS_MANAGE)
  async setSetting(@CurrentUser() u: AuthUser, @Param('group') group: string, @Param('key') key: string, @Body() body: { value: unknown }) {
    const schemas = SETTINGS[group as Group] as Record<string, z.ZodType> | undefined;
    const schema = schemas?.[key];
    if (!schema) throw new NotFoundException('Unknown setting');
    const parsed = schema.safeParse(body?.value);
    if (!parsed.success) throw new BadRequestException('Invalid value');
    const value = parsed.data as Prisma.InputJsonValue;
    const args = { where: { key }, create: { key, value, updatedBy: u.id }, update: { value, updatedBy: u.id } };
    const row = group === 'business' ? await this.prisma.businessSetting.upsert(args) : group === 'delivery' ? await this.prisma.deliverySetting.upsert(args) : await this.prisma.financialSetting.upsert(args);
    await this.audit.record({ actorUserId: u.id, action: 'settings.update', entityType: `${group}_setting`, entityId: key, after: { value } });
    return row;
  }
}

@Module({ controllers: [FinancialsController] })
export class FinancialsModule {}
