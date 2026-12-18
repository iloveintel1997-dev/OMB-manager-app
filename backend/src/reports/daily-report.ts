import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { env } from '../config/env';
import { computeShift, startOfShopDay } from '../deliveries/driver-shift';
import { GRAM_SCALE, GRAMS_PER_OZ, reservedByItem } from '../inventory/stock-units';
import { mailConfigured, REPORT_TZ, torontoClock } from './driver-stock-report';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;
const dec = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);
const log = new Logger('DailyReport');

/**
 * End-of-day report (Paul, 2026-12-17): one main stock kept by the admin; deliveries take from it. Every evening at
 * 10 PM Toronto time (DRIVER_REPORT_TIME) the admin gets one Excel file for the day: what each driver delivered and the money they took
 * (cash / EMT), every order with its items, the items each driver handed out, and the main stock (start of day,
 * received, adjusted, delivered, left). The same file can be downloaded in the app for any day.
 */

export const DAILY_LAST_KEY = 'reports.daily.latest';
/** The last report built (nightly at the report time, or when an admin taps "Update now"), shown on the Dashboard. */
export const DAILY_SNAPSHOT_KEY = 'reports.daily.snapshot';

/** Toronto calendar day "YYYY-MM-DD" → [midnight, next midnight) as instants. */
export function dayBounds(date: string): { from: Date; to: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date must look like 2026-12-17');
  const noon = new Date(`${date}T17:00:00Z`); // midday in Toronto, whatever the season
  const from = startOfShopDay(noon);
  const next = new Date(noon.getTime() + 86400_000);
  return { from, to: startOfShopDay(next) };
}

export function todayToronto(now = new Date()): string {
  return torontoClock(now).date;
}

const fmtTime = (d: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));

export type DriverDay = { driverId: number; name: string; delivered: number; website: number; phone: number; failed: number; cash: string; emt: string; other: string; total: string };
export type StockDay = { itemId: number; product: string; size: string; unit: 'g' | 'pcs'; start: number; received: number; adjusted: number; delivered: number; end: number; reserved: number; status: 'OK' | 'LOW' | 'OUT' };
type OrderDay = { at: string; ref: string; driverId: number; driver: string; customer: string; items: string; total: string; pay: string; outcome: string };
type ItemDay = { driverId: number; driver: string; product: string; qty: number };

export interface DailyReport {
  date: string;
  from: string;
  to: string;
  drivers: DriverDay[];
  totals: { delivered: number; failed: number; cash: string; emt: string; other: string; total: string };
  orders: OrderDay[];
  items: ItemDay[];
  stock: StockDay[];
}

/** Shown amount for a stock row: grams (one decimal) for weight pools, pieces otherwise. */
const show = (unit: 'g' | 'pcs', base: number) => (unit === 'g' ? Math.round((base / GRAM_SCALE) * 10) / 10 : base);

/** The main stock over the period: every counted item, with start, received, adjusted, delivered and end. */
async function stockDay(db: Db, from: Date, to: Date): Promise<StockDay[]> {
  const counted = (await db.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId);
  if (!counted.length) return [];
  const items = await db.inventoryItem.findMany({ where: { id: { in: counted } } });
  const after = await db.inventoryMovement.findMany({ where: { inventoryItemId: { in: counted }, createdAt: { gte: from } }, select: { inventoryItemId: true, type: true, quantityDelta: true, createdAt: true } });
  const products = await db.productCache.findMany({ where: { wcProductId: { in: [...new Set(items.map((i) => i.wcProductId))] } }, select: { wcProductId: true, name: true, variations: { select: { wcVariationId: true, attributes: true } } } });
  const reserved = await reservedByItem(db as never);
  const option = (attrs: unknown) => (Array.isArray(attrs) ? (attrs as { option?: string }[]).map((a) => a.option ?? '').join(' / ') : '');
  const pools = new Set(items.filter((i) => i.wcVariationId === 0).map((i) => i.id));
  const rows: StockDay[] = [];
  for (const it of items) {
    const p = products.find((x) => x.wcProductId === it.wcProductId);
    const unit: 'g' | 'pcs' = it.unit === 'GRAM' ? 'g' : 'pcs';
    const mine = after.filter((m) => m.inventoryItemId === it.id);
    const inPeriod = mine.filter((m) => m.createdAt < to);
    const afterPeriod = mine.filter((m) => m.createdAt >= to).reduce((s, m) => s + m.quantityDelta, 0);
    const end = it.onHand - afterPeriod;
    const sum = (f: (t: string) => boolean) => inPeriod.filter((m) => f(m.type)).reduce((s, m) => s + m.quantityDelta, 0);
    const received = sum((t) => t === 'PURCHASE_RECEIPT');
    const sales = sum((t) => t === 'SALE' || t === 'SALE_REVERSAL');
    const adjusted = sum((t) => t !== 'PURCHASE_RECEIPT' && t !== 'SALE' && t !== 'SALE_REVERSAL');
    const start = end - received - sales - adjusted;
    const res = reserved.get(it.id) ?? 0;
    const free = end - res;
    const size = it.wcVariationId ? option(p?.variations.find((v) => v.wcVariationId === it.wcVariationId)?.attributes) : pools.has(it.id) && p?.variations.length ? (unit === 'g' ? 'All sizes' : 'All strains') : '';
    rows.push({
      itemId: it.id, product: p?.name ?? it.label ?? `#${it.wcProductId}`, size, unit,
      start: show(unit, start), received: show(unit, received), adjusted: show(unit, adjusted), delivered: show(unit, -sales), end: show(unit, end), reserved: show(unit, res),
      status: free <= 0 ? 'OUT' : free <= it.lowStockThreshold ? 'LOW' : 'OK',
    });
  }
  return rows.sort((a, b) => a.product.localeCompare(b.product) || a.size.localeCompare(b.size));
}

/** Everything for one Toronto day (up to now when it is today). */
export async function buildDailyReport(db: Db, date: string, now = new Date()): Promise<DailyReport> {
  const b = dayBounds(date);
  const to = b.to < now ? b.to : now;
  const from = b.from;
  const drivers = await db.driver.findMany({ select: { id: true, name: true, employmentStatus: true }, orderBy: { name: 'asc' } });
  const out: DriverDay[] = [];
  const orders: OrderDay[] = [];
  const items = new Map<string, ItemDay>();
  for (const d of drivers) {
    const s = await computeShift(db, d.id, from, to);
    if (!s.orders.length) continue;
    out.push({ driverId: d.id, name: d.name, delivered: s.delivered, website: s.websiteDelivered, phone: s.phoneDelivered, failed: s.failed, cash: s.cash, emt: s.emt, other: s.other, total: s.total });
    const webIds = s.orders.filter((o) => o.kind === 'website').map((o) => o.id);
    const phoneIds = s.orders.filter((o) => o.kind === 'phone').map((o) => o.id);
    const webLines = webIds.length ? await db.orderItemCache.findMany({ where: { orderId: { in: webIds }, isBundleContainer: false }, select: { orderId: true, name: true, quantity: true } }) : [];
    const phoneLines = phoneIds.length ? await db.manualSaleLine.findMany({ where: { saleId: { in: phoneIds } }, select: { saleId: true, name: true, quantity: true, grams: true } }) : [];
    for (const o of s.orders) {
      const lines = o.kind === 'website'
        ? webLines.filter((l) => l.orderId === o.id).map((l) => ({ name: l.name, qty: l.quantity }))
        : phoneLines.filter((l) => l.saleId === o.id).map((l) => ({ name: l.grams ? l.name : l.name, qty: l.quantity }));
      orders.push({ at: o.at, ref: o.kind === 'website' ? o.number : `Phone ${o.number}`, driverId: d.id, driver: d.name, customer: o.customer ?? '', items: lines.map((l) => `${l.name} × ${l.qty}`).join(', '), total: o.total, pay: o.pay === 'CASH' ? 'Cash' : o.pay === 'EMT' ? 'EMT' : (o.payLabel ?? 'Other'), outcome: o.outcome === 'DELIVERED' ? 'Delivered' : 'Failed' });
      if (o.outcome !== 'DELIVERED') continue;
      for (const l of lines) {
        const k = `${d.name}\u0000${l.name}`;
        const cur = items.get(k) ?? { driverId: d.id, driver: d.name, product: l.name, qty: 0 };
        cur.qty += l.qty;
        items.set(k, cur);
      }
    }
  }
  const sum = (k: 'cash' | 'emt' | 'other' | 'total') => out.reduce((a, r) => a.add(r[k]), dec(0)).toFixed(2);
  return {
    date,
    from: from.toISOString(),
    to: to.toISOString(),
    drivers: out,
    totals: { delivered: out.reduce((a, r) => a + r.delivered, 0), failed: out.reduce((a, r) => a + r.failed, 0), cash: sum('cash'), emt: sum('emt'), other: sum('other'), total: sum('total') },
    orders: orders.sort((a, b) => a.at.localeCompare(b.at)),
    items: [...items.values()].sort((a, b) => a.driver.localeCompare(b.driver) || a.product.localeCompare(b.product)),
    stock: await stockDay(db, from, to),
  };
}

const HEAD = 'FF0F3D2E';
function header(ws: ExcelJS.Worksheet, cells: string[]) {
  const r = ws.addRow(cells);
  r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  r.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD } }; });
  return r;
}
const money = '"$"#,##0.00';

/** The Excel file: Summary, Orders, Items by driver, Stock. */
export async function dailyReportXlsx(r: DailyReport): Promise<{ filename: string; file: Buffer }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Omybuds Manager';
  const period = `${r.date} · ${fmtTime(r.from)} to ${fmtTime(r.to)} (Toronto time)`;

  const s = wb.addWorksheet('Summary');
  s.columns = [{ width: 22 }, { width: 11 }, { width: 10 }, { width: 10 }, { width: 9 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 14 }];
  s.addRow(['Omybuds · Daily report']).font = { bold: true, size: 14 };
  s.addRow([period]).font = { italic: true, color: { argb: 'FF666666' } };
  s.addRow([]);
  header(s, ['Driver', 'Delivered', 'Website', 'Phone', 'Failed', 'Cash', 'EMT', 'Other', 'Total']);
  for (const d of r.drivers) s.addRow([d.name, d.delivered, d.website, d.phone, d.failed || '', Number(d.cash), Number(d.emt), Number(d.other), Number(d.total)]);
  if (!r.drivers.length) s.addRow(['No deliveries on this day.']);
  const t = s.addRow(['Total', r.totals.delivered, '', '', r.totals.failed || '', Number(r.totals.cash), Number(r.totals.emt), Number(r.totals.other), Number(r.totals.total)]);
  t.font = { bold: true };
  for (const c of [6, 7, 8, 9]) s.getColumn(c).numFmt = money;
  s.addRow([]);
  const low = r.stock.filter((x) => x.status === 'LOW').length;
  const out = r.stock.filter((x) => x.status === 'OUT').length;
  s.addRow([`Stock: ${r.stock.length} items counted · ${low} low · ${out} out (see the Stock sheet).`]).font = { italic: true };

  const o = wb.addWorksheet('Orders', { views: [{ state: 'frozen', ySplit: 1 }] });
  o.columns = [{ width: 8 }, { width: 14 }, { width: 14 }, { width: 22 }, { width: 60 }, { width: 11 }, { width: 10 }, { width: 11 }];
  header(o, ['Time', 'Order', 'Driver', 'Customer', 'Items', 'Total', 'Payment', 'Result']);
  for (const x of r.orders) {
    const row = o.addRow([fmtTime(x.at), x.ref, x.driver, x.customer, x.items, Number(x.total), x.pay, x.outcome]);
    if (x.outcome !== 'Delivered') row.font = { color: { argb: 'FFC62828' } };
  }
  if (!r.orders.length) o.addRow(['No orders on this day.']);
  o.getColumn(6).numFmt = money;

  const i = wb.addWorksheet('Items by driver', { views: [{ state: 'frozen', ySplit: 1 }] });
  i.columns = [{ width: 18 }, { width: 50 }, { width: 10 }];
  header(i, ['Driver', 'Product', 'Qty']);
  let last = '';
  for (const x of r.items) {
    const row = i.addRow([x.driver === last ? '' : x.driver, x.product, x.qty]);
    if (x.driver !== last) row.getCell(1).font = { bold: true };
    last = x.driver;
  }
  if (!r.items.length) i.addRow(['Nothing delivered on this day.']);

  const k = wb.addWorksheet('Stock', { views: [{ state: 'frozen', ySplit: 2 }] });
  k.columns = [{ width: 40 }, { width: 14 }, { width: 7 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 13 }, { width: 8 }];
  k.addRow(['Main stock. Weight in grams (1 oz = 28 g); "End (oz)" shows the same in ounces.']).font = { italic: true, color: { argb: 'FF666666' } };
  header(k, ['Product', 'Size', 'Unit', 'Start', 'Received', 'Adjusted', 'Delivered', 'End', 'End (oz)', 'In open orders', 'Status']);
  for (const x of r.stock) {
    const row = k.addRow([x.product, x.size, x.unit, x.start, x.received || '', x.adjusted || '', x.delivered || '', x.end, x.unit === 'g' ? Math.round((x.end / GRAMS_PER_OZ) * 100) / 100 : '', x.reserved || '', x.status]);
    const color = x.status === 'OUT' ? 'FFFFCDD2' : x.status === 'LOW' ? 'FFFFF8E1' : null;
    if (color) row.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    if (x.delivered) row.getCell(7).font = { bold: true };
  }
  if (!r.stock.length) k.addRow(['No stock counted yet. Enter counts in the app (Inventory).']);

  return { filename: `Omybuds-daily-report-${r.date}.xlsx`, file: Buffer.from(await wb.xlsx.writeBuffer()) };
}

export type DailyRun = { at: string; date: string; sentTo: string | null; error: string | null; scheduled: boolean };

/** What the app shows for a day: totals, drivers, items handed out (summed per product) and every stock line. */
export function reportView(r: DailyReport) {
  const products = new Map<string, number>();
  for (const i of r.items) products.set(i.product, (products.get(i.product) ?? 0) + i.qty);
  return {
    date: r.date,
    from: r.from,
    to: r.to,
    // Each driver on their own (Paul, 2026-12-18): their orders and the items they handed out, to check against them.
    drivers: r.drivers.map((d) => ({
      ...d,
      orders: r.orders.filter((o) => o.driverId === d.driverId).map(({ driverId: _id, driver: _name, ...o }) => o),
      items: r.items.filter((i) => i.driverId === d.driverId).map((i) => ({ product: i.product, qty: i.qty })).sort((a, b) => b.qty - a.qty || a.product.localeCompare(b.product)),
    })),
    totals: r.totals,
    products: [...products.entries()].map(([product, qty]) => ({ product, qty })).sort((a, b) => b.qty - a.qty || a.product.localeCompare(b.product)),
    stock: { counted: r.stock.length, low: r.stock.filter((x) => x.status === 'LOW').length, out: r.stock.filter((x) => x.status === 'OUT').length },
    stockRows: r.stock,
  };
}
export type DailySnapshot = ReturnType<typeof reportView> & { builtAt: string; scheduled: boolean };

/** Builds the day's report and keeps it for the Dashboard (Paul, 2026-12-17: updated about 10 PM or on demand). */
export async function saveDailySnapshot(db: Prisma.DefaultPrismaClient, opts: { scheduled: boolean; date?: string; now?: Date; report?: DailyReport }): Promise<DailySnapshot> {
  const now = opts.now ?? new Date();
  const r = opts.report ?? (await buildDailyReport(db, opts.date ?? todayToronto(now), now));
  const snap: DailySnapshot = { ...reportView(r), builtAt: now.toISOString(), scheduled: opts.scheduled };
  await db.systemSetting.upsert({ where: { key: DAILY_SNAPSHOT_KEY }, create: { key: DAILY_SNAPSHOT_KEY, value: snap as unknown as Prisma.InputJsonValue }, update: { value: snap as unknown as Prisma.InputJsonValue } });
  return snap;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Builds the day's report and emails it to the admin. */
export async function runDailyReport(db: Prisma.DefaultPrismaClient, opts: { scheduled: boolean; date?: string; now?: Date }): Promise<DailyRun> {
  const now = opts.now ?? new Date();
  const date = opts.date ?? todayToronto(now);
  const recipient = env().REPORT_EMAIL_TO;
  const run: DailyRun = { at: now.toISOString(), date, sentTo: null, error: null, scheduled: opts.scheduled };
  try {
    const r = await buildDailyReport(db, date, now);
    await saveDailySnapshot(db, { scheduled: opts.scheduled, now, report: r });
    const x = await dailyReportXlsx(r);
    if (!mailConfigured()) throw new Error('Email is not set up yet (SMTP_HOST, SMTP_USER, SMTP_PASS in hPanel)');
    const e = env();
    const transport = nodemailer.createTransport({ host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_PORT === 465, auth: { user: e.SMTP_USER!, pass: e.SMTP_PASS! } });
    const td = 'style="padding:6px 10px;text-align:right"';
    const rows = r.drivers.map((d) => `<tr><td style="padding:6px 10px"><b>${esc(d.name)}</b></td><td ${td}>${d.delivered}</td><td ${td}>$${d.cash}</td><td ${td}>$${d.emt}</td><td ${td}>$${d.total}</td></tr>`).join('');
    const low = r.stock.filter((s) => s.status !== 'OK');
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px">
<p>Daily report for <b>${esc(r.date)}</b> (Toronto time). The Excel file has 4 sheets: <b>Summary</b>, <b>Orders</b>, <b>Items by driver</b> and <b>Stock</b>.</p>
<table style="border-collapse:collapse" border="1" cellspacing="0"><tr style="background:#0f3d2e;color:#fff"><th style="padding:6px 10px">Driver</th><th style="padding:6px 10px">Delivered</th><th style="padding:6px 10px">Cash</th><th style="padding:6px 10px">EMT</th><th style="padding:6px 10px">Total</th></tr>${rows || '<tr><td colspan="5" style="padding:6px 10px">No deliveries today.</td></tr>'}<tr><td style="padding:6px 10px"><b>Total</b></td><td ${td}><b>${r.totals.delivered}</b></td><td ${td}><b>$${r.totals.cash}</b></td><td ${td}><b>$${r.totals.emt}</b></td><td ${td}><b>$${r.totals.total}</b></td></tr></table>
${low.length ? `<p><b>Low or out of stock:</b> ${low.slice(0, 30).map((s) => esc(`${s.product}${s.size ? ` ${s.size}` : ''} (${s.end} ${s.unit})`)).join(', ')}${low.length > 30 ? '…' : ''}</p>` : ''}
<p style="color:#777;font-size:12px">Sent automatically by Omybuds Manager every day at ${esc(e.DRIVER_REPORT_TIME)} Toronto time. You can also download it in the app: More → Daily report.</p></div>`;
    await transport.sendMail({
      from: e.SMTP_FROM || e.SMTP_USER!, to: recipient, subject: `Omybuds · Daily report · ${r.date}`, html,
      attachments: [{ filename: x.filename, content: x.file, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }],
    });
    run.sentTo = recipient;
  } catch (err) {
    run.error = err instanceof Error ? err.message.slice(0, 300) : String(err);
    log.warn(`daily report not sent: ${run.error}`);
  }
  await db.systemSetting.upsert({ where: { key: DAILY_LAST_KEY }, create: { key: DAILY_LAST_KEY, value: run as unknown as Prisma.InputJsonValue }, update: { value: run as unknown as Prisma.InputJsonValue } });
  return run;
}
