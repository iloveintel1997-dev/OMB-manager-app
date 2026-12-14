import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, paginationSchema, ZodPipe } from '../common/validation';
import { env } from '../config/env';

const expenseSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).refine((v) => Number(v) > 0, 'must be positive'),
  currency: z.string().length(3).default('CAD'),
  expenseDate: z.iso.date(),
  categoryCode: z.string().min(2).max(40),
  description: z.string().min(1).max(255),
  paymentMethod: z.string().min(1).max(40),
  supplierId: z.number().int().positive().optional(),
  recurringRule: z.enum(['WEEKLY', 'MONTHLY']).optional(),
});
const listSchema = paginationSchema.extend({ from: z.iso.date().optional(), to: z.iso.date().optional(), categoryCode: z.string().max(40).optional() });
const voidSchema = z.object({ reason: z.string().min(3).max(255) });
const receiptSchema = z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']), dataBase64: z.string().min(10).max(1_500_000) });

const MAGIC: Record<string, number[]> = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'application/pdf': [0x25, 0x50, 0x44, 0x46] };

@Controller('expenses')
export class ExpensesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('categories')
  @RequirePermissions(P.EXPENSES_READ)
  categories() {
    return this.prisma.expenseCategory.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
  }

  @Get()
  @RequirePermissions(P.EXPENSES_READ)
  async list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const where = {
      voidedAt: null,
      category: q.categoryCode ? { code: q.categoryCode } : undefined,
      expenseDate: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.expense.findMany({ where, include: { category: true, supplier: { select: { id: true, name: true } } }, orderBy: { expenseDate: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.expense.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Post()
  @RequirePermissions(P.EXPENSES_MANAGE)
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(expenseSchema)) b: z.infer<typeof expenseSchema>) {
    const cat = await this.prisma.expenseCategory.findUnique({ where: { code: b.categoryCode } });
    if (!cat || !cat.isActive) throw new BadRequestException('Unknown expense category');
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.expense.create({ data: { amount: b.amount, currency: b.currency, expenseDate: new Date(b.expenseDate), categoryId: cat.id, description: b.description, paymentMethod: b.paymentMethod, supplierId: b.supplierId, createdBy: u.id, recurringRule: b.recurringRule } });
      await tx.financialTransaction.create({ data: { direction: 'OUTFLOW', category: 'EXPENSE', amount: b.amount, currency: b.currency, occurredAt: new Date(b.expenseDate), reference: `expense:${e.id}`, description: b.description.slice(0, 255), createdBy: u.id } });
      await this.audit.record({ actorUserId: u.id, action: 'expense.create', entityType: 'expense', entityId: e.id, after: b }, tx);
      return e;
    });
  }

  /** Expenses are never deleted; they are voided with a reason (kept for the audit trail). */
  @Post(':id/void')
  @RequirePermissions(P.EXPENSES_MANAGE)
  async void(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(voidSchema)) b: z.infer<typeof voidSchema>) {
    const e = await this.prisma.expense.findUnique({ where: { id } });
    if (!e || e.voidedAt) throw new NotFoundException();
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.expense.update({ where: { id }, data: { voidedAt: new Date(), voidReason: b.reason } });
      await tx.financialTransaction.create({ data: { direction: 'INFLOW', category: 'EXPENSE_VOID', amount: e.amount, occurredAt: e.expenseDate, reference: `expense_void:${id}`, description: b.reason, createdBy: u.id } });
      await this.audit.record({ actorUserId: u.id, action: 'expense.void', entityType: 'expense', entityId: id, before: e, after: { reason: b.reason } }, tx);
      return r;
    });
  }

  /** Receipt upload (JSON base64 ≤ ~1 MB). Stored outside the web root, type checked by magic bytes. */
  @Post(':id/receipt')
  @RequirePermissions(P.EXPENSES_MANAGE)
  async receipt(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(receiptSchema)) b: z.infer<typeof receiptSchema>) {
    const buf = Buffer.from(b.dataBase64, 'base64');
    if (buf.length > 1_048_576) throw new BadRequestException('Receipt must be ≤ 1 MB (compress the photo first)');
    const magic = MAGIC[b.contentType];
    if (!magic.every((byte, i) => buf[i] === byte)) throw new BadRequestException('File content does not match its type');
    const ext = b.contentType === 'application/pdf' ? 'pdf' : b.contentType === 'image/png' ? 'png' : 'jpg';
    const dir = join(env().UPLOAD_DIR, 'receipts');
    await mkdir(dir, { recursive: true });
    const name = `${id}-${randomUUID()}.${ext}`;
    await writeFile(join(dir, name), buf, { mode: 0o600 });
    const e = await this.prisma.expense.update({ where: { id }, data: { receiptPath: `receipts/${name}` } });
    await this.audit.record({ actorUserId: u.id, action: 'expense.receipt', entityType: 'expense', entityId: id });
    return e;
  }
}

@Module({ controllers: [ExpensesController] })
export class ExpensesModule {}

