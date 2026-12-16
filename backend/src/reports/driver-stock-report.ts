import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { env } from '../config/env';
import { loadCatalog, shortSize } from '../inventory/driver-catalog';
import { manualStockSummary, orderStockSummary, packBalances, packsForOrders, sizeRank, trackedLines } from '../inventory/driver-packs';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

/**
 * Nightly driver stock report (Paul, 2026-12-16): every evening at 9:30 PM Toronto time the owner's admin gets one
 * Excel file per driver sheet (pairs that share one stock get one file) with what was sold, what came on or off the
 * sheet and what is left, to compare with the drivers' own Google Sheets. Period: since the previous nightly report.
 */

export const REPORT_TZ = 'America/Toronto';
export const LAST_RUN_KEY = 'reports.driverStock.last';
export const LATEST_RUN_KEY = 'reports.driverStock.latest';
const log = new Logger('DriverStockReport');

/** Toronto wall clock for a moment: date "2026-12-16" and minutes since midnight. */
export function torontoClock(d: Date): { date: string; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** "21:30" → 1290. */
export function reportMinutes(): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(env().DRIVER_REPORT_TIME);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 21 * 60 + 30;
}

const fmtTime = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);

export function mailConfigured(): boolean {
  const e = env();
  return !!(e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS);
}

export type HolderReport = {
  holderId: number;
  names: string;
  filename: string;
  file: Buffer;
  sold: number;
  packsNow: number;
  low: number;
  out: number;
  deliveries: number;
};

type StockRow = { section: string; product: string; size: string; start: number | null; added: number; removed: number; sold: number; now: number; waiting: number };

/** One holder's stock lines over the period. */
async function stockRows(db: Db, holderId: number, driverIds: number[], from: Date, to: Date): Promise<StockRow[]> {
  const tracked = await trackedLines(db, [holderId], to);
  const moves = await db.driverPackMovement.findMany({ where: { holderDriverId: holderId, createdAt: { lte: to } }, select: { wcProductId: true, wcVariationId: true, type: true, quantityDelta: true, createdAt: true } });
  const waiting = await packsForOrders(db, driverIds);
  const acc = new Map<string, { start: number; added: number; removed: number; sold: number; now: number; touched: boolean }>();
  for (const m of moves) {
    if (m.wcProductId < 0 || m.wcVariationId < 0) continue; // "Other items": below
    const k = `${m.wcProductId}:${m.wcVariationId}`;
    const a = acc.get(k) ?? { start: 0, added: 0, removed: 0, sold: 0, now: 0, touched: false };
    a.now += m.quantityDelta;
    if (m.createdAt < from) a.start += m.quantityDelta;
    else {
      a.touched = true;
      if (m.type === 'SALE' || m.type === 'SALE_REVERSAL') a.sold -= m.quantityDelta;
      else if (m.quantityDelta > 0) a.added += m.quantityDelta;
      else a.removed -= m.quantityDelta;
    }
    acc.set(k, a);
  }
  const keys = [...acc.entries()].filter(([k, a]) => tracked.has(`${holderId}:${k}`) || a.touched || a.start !== 0).map(([k]) => k);
  const productIds = [...new Set(keys.map((k) => Number(k.split(':')[0])))];
  const catalog = productIds.length ? await loadCatalog(db, productIds) : [];
  const byId = new Map(catalog.map((p) => [p.wcProductId, p]));
  const rows: StockRow[] = keys.map((k) => {
    const [p, v] = k.split(':').map(Number);
    const c = byId.get(p);
    const a = acc.get(k)!;
    const size = v ? shortSize(c?.variations.find((x) => x.wcVariationId === v)?.option ?? '') : '';
    return { section: c?.section ?? 'Other', product: c?.name ?? `#${p}`, size, start: a.start, added: a.added, removed: a.removed, sold: a.sold, now: a.now, waiting: waiting.get(k) ?? 0 };
  });
  // Other items (not website products): the count on the sheet, and what phone orders took in the period.
  const customs = await db.driverCustomLine.findMany({ where: { holderDriverId: holderId }, orderBy: [{ name: 'asc' }] });
  for (const c of customs) {
    const sold = moves.filter((m) => m.wcVariationId === -c.id && m.createdAt >= from && (m.type === 'SALE' || m.type === 'SALE_REVERSAL')).reduce((s, m) => s - m.quantityDelta, 0);
    rows.push({ section: 'Other items', product: c.name, size: c.size, start: null, added: 0, removed: 0, sold, now: c.quantity, waiting: waiting.get(`${-c.id}:${-c.id}`) ?? 0 });
  }
  return rows.sort((a, b) => a.section.localeCompare(b.section) || a.product.localeCompare(b.product) || sizeRank(a.size) - sizeRank(b.size));
}

/** Orders the holder's drivers delivered in the period (website and phone), with where the stock came from. */
async function deliveries(db: Db, driverIds: number[], from: Date, to: Date) {
  const web = await db.deliveryJob.findMany({
    where: { driverId: { in: driverIds }, status: 'DELIVERED', deliveredAt: { gte: from, lte: to } },
    select: { deliveredAt: true, orderId: true, driver: { select: { name: true } }, order: { select: { wcOrderNumber: true, total: true, paymentMethodTitle: true, customerName: true, items: { where: { isBundleContainer: false }, select: { name: true, quantity: true } } } } },
    orderBy: { deliveredAt: 'asc' },
  });
  const out: { at: Date; ref: string; driver: string; customer: string; items: string; total: number; payment: string; stock: string }[] = [];
  for (const j of web) {
    out.push({
      at: j.deliveredAt!, ref: `#${j.order.wcOrderNumber}`, driver: j.driver?.name ?? '', customer: j.order.customerName ?? '',
      items: j.order.items.map((i) => `${i.name} × ${i.quantity}`).join(', '), total: Number(j.order.total), payment: j.order.paymentMethodTitle ?? '',
      stock: (await orderStockSummary(db, j.orderId)).text,
    });
  }
  const phone = await db.manualSale.findMany({
    where: { driverId: { in: driverIds }, status: 'ACTIVE', OR: [{ deliveredAt: { gte: from, lte: to } }, { deliveredAt: null, createdAt: { gte: from, lte: to } }] },
    select: { id: true, deliveredAt: true, createdAt: true, customerName: true, total: true, paymentMethod: true, driverId: true, lines: { select: { name: true, quantity: true } } },
  });
  const names = new Map((await db.driver.findMany({ where: { id: { in: driverIds } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
  for (const s of phone) {
    out.push({
      at: s.deliveredAt ?? s.createdAt, ref: `Phone M${s.id}`, driver: names.get(s.driverId ?? 0) ?? '', customer: s.customerName ?? '',
      items: s.lines.map((l) => `${l.name} × ${l.quantity}`).join(', '), total: Number(s.total), payment: s.paymentMethod ?? '',
      stock: (await manualStockSummary(db, s.id)).text,
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Builds one Excel file per driver sheet. */
export async function buildDriverStockReport(db: Db, from: Date, to: Date): Promise<HolderReport[]> {
  const drivers = await db.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, select: { id: true, name: true, stockHolderId: true }, orderBy: { name: 'asc' } });
  const teams = new Map<number, { id: number; name: string }[]>();
  for (const d of drivers) teams.set(d.stockHolderId ?? d.id, [...(teams.get(d.stockHolderId ?? d.id) ?? []), { id: d.id, name: d.name }]);
  const date = torontoClock(to).date;
  const out: HolderReport[] = [];
  for (const [holderId, team] of teams) {
    const ids = team.map((t) => t.id);
    const rows = await stockRows(db, holderId, ids, from, to);
    const dels = await deliveries(db, ids, from, to);
    if (!rows.length && !dels.length) continue;
    const names = team.map((t) => t.name).join(' & ');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Omybuds Manager';
    const ws = wb.addWorksheet('Stock', { views: [{ state: 'frozen', ySplit: 4 }] });
    ws.columns = [{ width: 16 }, { width: 34 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 11 }, { width: 9 }, { width: 10 }, { width: 14 }, { width: 10 }];
    ws.addRow([`${names} · stock report`]).font = { bold: true, size: 14 };
    ws.addRow([`From ${fmtTime(from)} to ${fmtTime(to)} (Toronto time). Counted in packs.`]).font = { italic: true, color: { argb: 'FF666666' } };
    ws.addRow([]);
    const head = ws.addRow(['Section', 'Product', 'Size', 'Start', 'Added', 'Taken off', 'Sold', 'Now', 'In open orders', 'Status']);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D2E' } }; });
    let sold = 0, packsNow = 0, low = 0, outN = 0;
    for (const r of rows) {
      const free = r.now - r.waiting;
      const status = r.now <= 0 ? 'Out' : free <= 0 ? 'Short' : r.now <= 2 ? 'Low' : 'OK';
      if (status === 'Out') outN++;
      else if (status !== 'OK') low++;
      sold += r.sold;
      packsNow += Math.max(0, r.now);
      const row = ws.addRow([r.section, r.product, r.size, r.start ?? '', r.added || '', r.removed || '', r.sold || '', r.now, r.waiting || '', status]);
      const color = status === 'Out' ? 'FFFFCDD2' : status === 'Short' ? 'FFFFE0B2' : status === 'Low' ? 'FFFFF8E1' : null;
      if (color) row.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      if (r.sold) row.getCell(7).font = { bold: true };
    }
    const total = ws.addRow(['', 'Total', '', '', '', '', sold, packsNow, '', '']);
    total.font = { bold: true };
    const ds = wb.addWorksheet('Deliveries');
    ds.columns = [{ width: 18 }, { width: 12 }, { width: 14 }, { width: 22 }, { width: 50 }, { width: 10 }, { width: 18 }, { width: 70 }];
    const dh = ds.addRow(['Delivered (Toronto)', 'Order', 'Driver', 'Customer', 'Items', 'Total', 'Payment', 'Stock taken from']);
    dh.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    dh.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D2E' } }; });
    for (const d of dels) ds.addRow([fmtTime(d.at), d.ref, d.driver, d.customer, d.items, d.total, d.payment, d.stock]);
    if (!dels.length) ds.addRow(['No deliveries in this period.']);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const safe = names.replace(/[^A-Za-z0-9&]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    out.push({ holderId, names, filename: `Stock-${safe}-${date}.xlsx`, file, sold, packsNow, low, out: outN, deliveries: dels.length });
  }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export type ReportRun = { at: string; from: string; to: string; sentTo: string | null; files: number; error: string | null; scheduled: boolean };

/**
 * Builds the report and emails it. `scheduled` runs move the period start forward; manual "send now" runs reuse the
 * same period (since the last nightly report) so the nightly report stays complete.
 */
export async function runDriverStockReport(db: Prisma.DefaultPrismaClient, opts: { scheduled: boolean; now?: Date }): Promise<ReportRun> {
  const to = opts.now ?? new Date();
  const lastRow = await db.systemSetting.findUnique({ where: { key: LAST_RUN_KEY } });
  const last = (lastRow?.value ?? null) as ReportRun | null;
  const lastScheduled = last ? new Date(last.to) : null;
  const from = lastScheduled && to.getTime() - lastScheduled.getTime() < 3 * 86400_000 && lastScheduled < to ? lastScheduled : new Date(to.getTime() - 86400_000);
  const recipient = env().REPORT_EMAIL_TO;
  const run: ReportRun = { at: new Date().toISOString(), from: from.toISOString(), to: to.toISOString(), sentTo: null, files: 0, error: null, scheduled: opts.scheduled };
  try {
    const reports = await buildDriverStockReport(db, from, to);
    run.files = reports.length;
    if (!mailConfigured()) throw new Error('Email is not set up yet (SMTP_HOST, SMTP_USER, SMTP_PASS in hPanel)');
    const e = env();
    const transport = nodemailer.createTransport({ host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_PORT === 465, auth: { user: e.SMTP_USER!, pass: e.SMTP_PASS! } });
    const day = torontoClock(to).date;
    const rows = reports
      .map((r) => `<tr><td style="padding:6px 10px"><b>${esc(r.names)}</b></td><td style="padding:6px 10px;text-align:right">${r.deliveries}</td><td style="padding:6px 10px;text-align:right">${r.sold}</td><td style="padding:6px 10px;text-align:right">${r.packsNow}</td><td style="padding:6px 10px;text-align:right">${r.low}</td><td style="padding:6px 10px;text-align:right;color:${r.out ? '#c62828' : 'inherit'}">${r.out}</td></tr>`)
      .join('');
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px">
<p>Driver stock report, ${esc(fmtTime(from))} to ${esc(fmtTime(to))} (Toronto time). One Excel file per driver is attached: <b>Stock</b> (start, added, taken off, sold, now) and <b>Deliveries</b> (each order and where its stock came from). Compare it with each driver's Google Sheet.</p>
<table style="border-collapse:collapse" border="1" cellspacing="0"><tr style="background:#0f3d2e;color:#fff"><th style="padding:6px 10px">Driver</th><th style="padding:6px 10px">Deliveries</th><th style="padding:6px 10px">Packs sold</th><th style="padding:6px 10px">Packs now</th><th style="padding:6px 10px">Low / short lines</th><th style="padding:6px 10px">Out lines</th></tr>${rows || '<tr><td colspan="6" style="padding:6px 10px">No driver stock or deliveries in this period.</td></tr>'}</table>
<p style="color:#777;font-size:12px">Sent automatically by Omybuds Manager every day at ${esc(e.DRIVER_REPORT_TIME)} Toronto time.</p></div>`;
    await transport.sendMail({
      from: e.SMTP_FROM || e.SMTP_USER!, to: recipient, subject: `Omybuds · Driver stock report · ${day}`, html,
      attachments: reports.map((r) => ({ filename: r.filename, content: r.file, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })),
    });
    run.sentTo = recipient;
  } catch (err) {
    run.error = err instanceof Error ? err.message.slice(0, 300) : String(err);
    log.warn(`driver stock report not sent: ${run.error}`);
  }
  const save = (key: string, v: ReportRun) => db.systemSetting.upsert({ where: { key }, create: { key, value: v as unknown as Prisma.InputJsonValue }, update: { value: v as unknown as Prisma.InputJsonValue } });
  // Only a nightly run that was sent moves the period on; a failed one keeps it, so the next report covers both days.
  if (opts.scheduled && !run.error) await save(LAST_RUN_KEY, run);
  await save(LATEST_RUN_KEY, run);
  return run;
}
