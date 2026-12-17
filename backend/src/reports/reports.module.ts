import { Controller, Get, HttpCode, Module, Post, Query, Res } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { env } from '../config/env';
import { LAST_RUN_KEY, LATEST_RUN_KEY, mailConfigured, runDriverStockReport } from './driver-stock-report';
import { buildDailyReport, DAILY_LAST_KEY, DAILY_SNAPSHOT_KEY, dailyReportXlsx, DailySnapshot, reportView, runDailyReport, saveDailySnapshot, todayToronto } from './daily-report';
import { BadRequestException, Body } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPermission, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { parseDateRange, ZodPipe } from '../common/validation';
import { ReportService } from './report.service';
import { renderTextPdf, toCsv } from './pdf';
import { AuditService } from '../audit/audit.service';

const rangeSchema = z.object({ from: z.string(), to: z.string(), tzOffsetMinutes: z.coerce.number().int().min(-720).max(840).default(0) });

@Controller()
export class ReportsController {
  constructor(
    private readonly reports: ReportService,
    private readonly audit: AuditService,
  ) {}

  /** Dashboard: operational figures for everyone with dashboard access; money only with financials.view. */
  @Get('dashboard')
  @RequirePermissions(P.DASHBOARD_VIEW)
  async dashboard(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) {
    const { from, to } = parseDateRange(q.from, q.to);
    const [ops, attention] = await Promise.all([this.reports.operationalSummary(from, to), this.reports.attention()]);
    if (!hasPermission(u, P.FINANCIALS_VIEW)) return { operations: ops, attention };
    const [fin, inv, top, msg] = await Promise.all([
      this.reports.financialSummary(from, to, q.tzOffsetMinutes),
      hasPermission(u, P.INVENTORY_COSTS_VIEW) ? this.reports.inventoryValue() : Promise.resolve(null),
      this.reports.topProducts(from, to),
      this.reports.messageOrders(from, to),
    ]);
    return { operations: ops, attention, financials: fin, inventoryValue: inv, topProducts: top, messageOrders: msg };
  }

  @Get('reports/financial')
  @RequirePermissions(P.REPORTS_VIEW, P.FINANCIALS_VIEW)
  financial(@Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) {
    const { from, to } = parseDateRange(q.from, q.to);
    return this.reports.financialSummary(from, to, q.tzOffsetMinutes);
  }

  @Get('reports/financial.csv')
  @RequirePermissions(P.REPORTS_EXPORT, P.FINANCIALS_VIEW)
  async csv(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>, @Res() res: Response) {
    const { from, to } = parseDateRange(q.from, q.to);
    const r = await this.reports.financialSummary(from, to, q.tzOffsetMinutes);
    const rows: (string | number | null)[][] = [
      ['Omybuds Business Manager – Financial report'],
      ['From', r.range.from, 'To', r.range.to],
      [],
      ['Metric', 'Amount (CAD)'],
      ...(['productSales', 'discounts', 'refunds', 'netProductRevenue', 'cogs', 'grossProfit', 'deliveryRevenue', 'operatingExpenses', 'operatingProfit', 'nonOperatingExpenses', 'netProfit', 'taxCollected', 'cashReceived', 'outstandingPayments'] as const).map((k) => [k, r[k]]),
      ['orders', r.orders],
      ['missingCostLines', r.missingCostLines],
      [],
      ['Date', 'Orders', 'Product sales', 'Net product revenue', 'Gross profit', 'Expenses'],
      ...r.daily.map((d) => [d.date, d.orders, d.productSales, d.netProductRevenue, d.grossProfit, d.expenses]),
      [],
      ['Calculation method'],
      ...r.method.map((m) => [m]),
    ];
    await this.audit.record({ actorUserId: u.id, action: 'report.export.csv', entityType: 'report', entityId: 'financial', after: r.range });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="omybuds-financial-${r.range.from.slice(0, 10)}_${r.range.to.slice(0, 10)}.csv"`);
    res.send(toCsv(rows));
  }

  @Get('reports/financial.pdf')
  @RequirePermissions(P.REPORTS_EXPORT, P.FINANCIALS_VIEW)
  async pdf(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>, @Res() res: Response) {
    const { from, to } = parseDateRange(q.from, q.to);
    const r = await this.reports.financialSummary(from, to, q.tzOffsetMinutes);
    const line = (label: string, v: string | number) => `${label.padEnd(34, '.')} ${v}`;
    const lines = [
      `Period: ${r.range.from.slice(0, 10)} to ${r.range.to.slice(0, 10)}   Orders: ${r.orders}`,
      '',
      line('Product sales', r.productSales),
      line('Discounts', r.discounts),
      line('Refunds', r.refunds),
      line('Net product revenue', r.netProductRevenue),
      line('Cost of goods sold', r.cogs),
      line('Gross profit', r.grossProfit),
      line('Delivery revenue', r.deliveryRevenue),
      line('Operating expenses', r.operatingExpenses),
      line('Operating profit', r.operatingProfit),
      line('Non-operating expenses', r.nonOperatingExpenses),
      line('Estimated net profit', r.netProfit),
      '',
      line('Tax collected (not revenue)', r.taxCollected),
      line('Cash received', r.cashReceived),
      line('Outstanding payments', r.outstandingPayments),
      line('Order lines without cost', r.missingCostLines),
      '',
      'Daily:  date        orders   sales      net rev    gross profit  expenses',
      ...r.daily.map((d) => `        ${d.date}  ${String(d.orders).padStart(5)}   ${d.productSales.padStart(9)}  ${d.netProductRevenue.padStart(9)}  ${d.grossProfit.padStart(11)}  ${d.expenses.padStart(9)}`),
      '',
      'Calculation method:',
      ...r.method.flatMap((m) => m.match(/.{1,105}(\s|$)/g) ?? [m]),
    ];
    await this.audit.record({ actorUserId: u.id, action: 'report.export.pdf', entityType: 'report', entityId: 'financial', after: r.range });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="omybuds-financial-${r.range.from.slice(0, 10)}_${r.range.to.slice(0, 10)}.pdf"`);
    res.send(renderTextPdf('Omybuds - Financial report', lines));
  }
}

/** Nightly driver stock report: status and "send now". */
@Controller('reports/driver-stock')
export class DriverStockReportController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(P.INVENTORY_APPROVE)
  async status() {
    const [last, latest] = await Promise.all([LAST_RUN_KEY, LATEST_RUN_KEY].map((key) => this.prisma.systemSetting.findUnique({ where: { key } })));
    return { emailConfigured: mailConfigured(), to: env().REPORT_EMAIL_TO, time: env().DRIVER_REPORT_TIME, timeZone: 'America/Toronto', lastNightly: last?.value ?? null, latest: latest?.value ?? null };
  }

  /** Sends the report now (period: since the last nightly report). Does not move the nightly period. */
  @Post('send')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async send(@CurrentUser() u: AuthUser) {
    const run = await runDriverStockReport(this.prisma, { scheduled: false });
    await this.audit.record({ actorUserId: u.id, action: 'report.driver_stock.send', entityType: 'report', entityId: 'driver-stock', after: { sentTo: run.sentTo, files: run.files, error: run.error } });
    return run;
  }
}

const dateSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/**
 * Daily report (one main stock; 2026-12-17): per-driver deliveries and money, orders, items by driver and the main
 * stock for one Toronto day. Shown in the app, downloadable as Excel, and emailed every evening.
 */
@Controller('reports/daily')
export class DailyReportController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(P.INVENTORY_APPROVE)
  async view(@Query(new ZodPipe(dateSchema)) q: z.infer<typeof dateSchema>) {
    const date = q.date ?? todayToronto();
    if (date > todayToronto()) throw new BadRequestException('That day has not come yet');
    const r = await buildDailyReport(this.prisma, date);
    const last = await this.prisma.systemSetting.findUnique({ where: { key: DAILY_LAST_KEY } });
    return {
      ...reportView(r),
      email: { configured: mailConfigured(), to: env().REPORT_EMAIL_TO, time: env().DRIVER_REPORT_TIME, reminderTime: env().ORDERS_REMINDER_TIME, last: last?.value ?? null },
    };
  }

  /** Dashboard card: the last report kept (nightly or "Update now"); built live the first time. */
  @Get('dashboard')
  @RequirePermissions(P.INVENTORY_APPROVE)
  async dashboard() {
    const saved = (await this.prisma.systemSetting.findUnique({ where: { key: DAILY_SNAPSHOT_KEY } }))?.value as DailySnapshot | undefined;
    const snap = saved ?? (await saveDailySnapshot(this.prisma, { scheduled: false }));
    return { ...snap, today: todayToronto(), time: env().DRIVER_REPORT_TIME };
  }

  /** "Update now" on the Dashboard: rebuilds today's report from the latest orders and stock. */
  @Post('refresh')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async refresh(@CurrentUser() u: AuthUser) {
    const snap = await saveDailySnapshot(this.prisma, { scheduled: false });
    await this.audit.record({ actorUserId: u.id, action: 'report.daily.refresh', entityType: 'report', entityId: 'daily', after: { date: snap.date } });
    return { ...snap, today: todayToronto(), time: env().DRIVER_REPORT_TIME };
  }

  /** The Excel file for one day. */
  @Get('file')
  @RequirePermissions(P.INVENTORY_APPROVE)
  async file(@CurrentUser() u: AuthUser, @Query(new ZodPipe(dateSchema)) q: z.infer<typeof dateSchema>, @Res() res: Response) {
    const date = q.date ?? todayToronto();
    const x = await dailyReportXlsx(await buildDailyReport(this.prisma, date));
    await this.audit.record({ actorUserId: u.id, action: 'report.daily.download', entityType: 'report', entityId: 'daily', after: { date } });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${x.filename}"`);
    res.send(x.file);
  }

  /** Emails the day's report now. */
  @Post('send')
  @HttpCode(200)
  @RequirePermissions(P.INVENTORY_APPROVE)
  async send(@CurrentUser() u: AuthUser, @Body(new ZodPipe(dateSchema)) b: z.infer<typeof dateSchema>) {
    const run = await runDailyReport(this.prisma, { scheduled: false, date: b.date });
    await this.audit.record({ actorUserId: u.id, action: 'report.daily.send', entityType: 'report', entityId: 'daily', after: run });
    return run;
  }
}

@Module({ providers: [ReportService], controllers: [ReportsController, DriverStockReportController, DailyReportController] })
export class ReportsModule {}
