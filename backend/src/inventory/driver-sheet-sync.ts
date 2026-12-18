import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '../generated/prisma/client';
import { packBalances, sizeRank, trackedLines } from './driver-packs';
import { loadCatalog } from './driver-catalog';
import { matchCells, readDriverSheet, SheetCell } from './driver-sheet-import';

type Db = PrismaClient | Prisma.TransactionClient;
const log = new Logger('DriverSheetSync');

export interface SheetLine { wcProductId: number; wcVariationId: number; productName: string; option: string; quantity: number; from: string[] }
export interface UnmatchedLine { product: string; size: string; value: string; reason: string }
/** A sheet line that is not a website product: kept as it is in the sheet (name + size column), counted in pieces. */
export interface CustomLine { name: string; size: string; quantity: number }

const clean = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
export const customKey = (name: string, size: string) => `${name.toLowerCase()}|${size.toLowerCase()}`;

/** Reads the spreadsheet id out of a Google Sheets link (or a bare id). */
export function googleSheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{30,}$/.test(s)) return s;
  return null;
}

export const googleSheetExportUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;

export class SheetSyncError extends Error {}

/** Downloads the sheet as .xlsx. The sheet must be shared "Anyone with the link can view"; otherwise Google answers with a sign-in page. */
export async function downloadGoogleSheet(id: string, fetcher: typeof fetch = fetch): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetcher(googleSheetExportUrl(id), { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new SheetSyncError(`Google Sheets could not be reached (${(err as Error).message.slice(0, 80)}). Will try again.`);
  }
  if (res.status === 404) throw new SheetSyncError('Sheet not found. Check the link.');
  if (res.status === 401 || res.status === 403) throw new SheetSyncError('The sheet is not shared. In Google Sheets: Share → General access → Anyone with the link → Viewer.');
  if (!res.ok) throw new SheetSyncError(`Google Sheets answered ${res.status}. Will try again.`);
  const type = res.headers.get('content-type') ?? '';
  if (/text\/html/i.test(type)) throw new SheetSyncError('The sheet is not shared. In Google Sheets: Share → General access → Anyone with the link → Viewer.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 8_000_000) throw new SheetSyncError('The sheet is too large to read.');
  return buf;
}

/** Reads a driver spreadsheet and matches it to the app's products. Same product and size twice: counts add up. */
export async function buildSheetLines(db: Db, buf: Buffer): Promise<{ sheets: string[]; cells: SheetCell[]; lines: Map<string, SheetLine>; custom: Map<string, CustomLine>; unmatched: UnmatchedLine[] }> {
  let parsed: Awaited<ReturnType<typeof readDriverSheet>>;
  try {
    parsed = await readDriverSheet(buf);
  } catch {
    throw new SheetSyncError('This file could not be read. Choose an Excel file (.xlsx).');
  }
  if (!parsed.cells.length) throw new SheetSyncError('No stock table found. The sheet needs a PRODUCT column and size columns such as 1 oz, 1/2 oz, 1/4 oz.');
  const { matched, unmatched } = matchCells(parsed.cells, await loadCatalog(db));
  const lines = new Map<string, SheetLine>();
  // The same product and size written on two rows with the same count is one stock listed twice (Uncle's sheet has
  // ORANGE COOKIES 18 in both lists, 2026-12-18): counted once. Different counts, or the same row, add up.
  const seen = new Map<string, { row: number; sheet: string; qty: number }[]>();
  for (const m of matched) {
    const k = `${m.wcProductId}:${m.wcVariationId}`;
    const prev = seen.get(k) ?? [];
    if (prev.some((p) => p.sheet === m.sheet && p.row !== m.row && p.qty === m.qty)) continue;
    prev.push({ row: m.row, sheet: m.sheet, qty: m.qty ?? 0 });
    seen.set(k, prev);
    const l = lines.get(k) ?? { wcProductId: m.wcProductId, wcVariationId: m.wcVariationId, productName: m.productName, option: m.option, quantity: 0, from: [] };
    l.quantity += m.qty ?? 0;
    if (!l.from.includes(m.product)) l.from.push(m.product);
    lines.set(k, l);
  }
  // Lines the app does not know as a website product still go on the sheet, under their own name (counted in pieces).
  // Only cells without a number ("?") are left out.
  const custom = new Map<string, CustomLine>();
  const left: UnmatchedLine[] = [];
  for (const x of unmatched) {
    const name = clean(x.product, 160);
    const size = clean(x.size, 40) || 'Qty';
    if (x.qty == null || !name) {
      left.push({ product: x.product, size: x.size, value: x.raw, reason: x.reason });
      continue;
    }
    const k = customKey(name, size);
    const c = custom.get(k) ?? { name, size, quantity: 0 };
    c.quantity += x.qty;
    custom.set(k, c);
  }
  return { sheets: parsed.sheets, cells: parsed.cells, lines, custom, unmatched: left };
}

export const sortLines = (lines: Iterable<SheetLine>) => [...lines].sort((a, c) => a.productName.localeCompare(c.productName) || sizeRank(a.option) - sizeRank(c.option));

/**
 * Sets the holder's sheet to the given counts. Lines already on the sheet with the same count are left alone (no
 * movement), so a re-read that changes one cell writes one row. With `replace`, lines missing from the file come off.
 * Returns how many lines changed.
 */
export async function applySheetLines(tx: Prisma.TransactionClient, holder: number, lines: Map<string, SheetLine>, opts: { ref: string; actorUserId: number | null; note: string; replace: boolean }): Promise<number> {
  const bal = await packBalances(tx, holder);
  const tracked = await trackedLines(tx, [holder]);
  let changed = 0;
  const rows: Prisma.DriverPackMovementCreateManyInput[] = [];
  for (const l of lines.values()) {
    const k = `${l.wcProductId}:${l.wcVariationId}`;
    const have = bal.get(k) ?? 0;
    if (tracked.has(`${holder}:${k}`) && have === l.quantity) continue;
    rows.push({ holderDriverId: holder, wcProductId: l.wcProductId, wcVariationId: l.wcVariationId, type: 'COUNT', quantityDelta: l.quantity - have, reference: `${opts.ref}:${k}`.slice(0, 160), actorUserId: opts.actorUserId, note: opts.note });
  }
  if (opts.replace) {
    for (const t of tracked) {
      const [, p, v] = t.split(':').map(Number);
      if (lines.has(`${p}:${v}`)) continue;
      rows.push({ holderDriverId: holder, wcProductId: p, wcVariationId: v, type: 'CLEAR', quantityDelta: -(bal.get(`${p}:${v}`) ?? 0), reference: `${opts.ref}:clear:${p}:${v}`.slice(0, 160), actorUserId: opts.actorUserId, note: 'Not in the spreadsheet' });
    }
  }
  if (rows.length) changed = (await tx.driverPackMovement.createMany({ data: rows, skipDuplicates: true })).count;
  return changed;
}

/** Sets the holder's other (non-website) items to the given counts; with `replace`, items missing from the file come off. */
export async function applyCustomLines(tx: Prisma.TransactionClient, holder: number, custom: Map<string, CustomLine>, replace: boolean): Promise<number> {
  const existing = await tx.driverCustomLine.findMany({ where: { holderDriverId: holder } });
  const have = new Map(existing.map((e) => [customKey(e.name, e.size), e]));
  let changed = 0;
  for (const [k, c] of custom) {
    const e = have.get(k);
    if (e && e.quantity === c.quantity) continue;
    if (e) await tx.driverCustomLine.update({ where: { id: e.id }, data: { quantity: c.quantity } });
    else await tx.driverCustomLine.create({ data: { holderDriverId: holder, name: c.name, size: c.size, quantity: c.quantity } });
    changed++;
  }
  if (replace) {
    const gone = existing.filter((e) => !custom.has(customKey(e.name, e.size))).map((e) => e.id);
    if (gone.length) changed += (await tx.driverCustomLine.deleteMany({ where: { id: { in: gone } } })).count;
  }
  return changed;
}

export interface SheetSyncResult { holderId: number; status: 'updated' | 'unchanged' | 'error'; changed: number; lines: number; unmatched: number; error?: string }

/**
 * Reads a holder's Google Sheet and, when it changed since the last read, sets the app's sheet to it (the Google Sheet
 * is the master: lines missing from it come off). When nothing changed in the sheet nothing is written, so deliveries
 * deducted in the app in the meantime stay until the driver next edits the sheet.
 */
export async function syncGoogleSheet(db: PrismaClient, holderId: number, opts: { force?: boolean; actorUserId?: number | null; fetcher?: typeof fetch } = {}): Promise<SheetSyncResult> {
  const d = await db.driver.findUnique({ where: { id: holderId }, select: { id: true, sheetUrl: true, sheetHash: true } });
  if (!d?.sheetUrl) return { holderId, status: 'error', changed: 0, lines: 0, unmatched: 0, error: 'No Google Sheet linked' };
  const now = new Date();
  try {
    const id = googleSheetId(d.sheetUrl);
    if (!id) throw new SheetSyncError('This is not a Google Sheets link.');
    const buf = await downloadGoogleSheet(id, opts.fetcher);
    const { lines, custom, unmatched, cells } = await buildSheetLines(db, buf);
    if (!lines.size) throw new SheetSyncError('No product in the sheet matches the app’s products. Nothing was changed.');
    // Hash what was read (not the file: Google adds timestamps to every export).
    const hash = createHash('sha256').update(`v4:${JSON.stringify(cells.map((c) => [c.product, c.size, c.raw]))}`).digest('hex');
    const unmatchedJson = unmatched.slice(0, 40) as unknown as Prisma.InputJsonValue;
    if (!opts.force && hash === d.sheetHash) {
      await db.driver.update({ where: { id: holderId }, data: { sheetCheckedAt: now, sheetError: null } });
      return { holderId, status: 'unchanged', changed: 0, lines: lines.size + custom.size, unmatched: unmatched.length };
    }
    const changed = await db.$transaction(async (tx) => {
      const ref = `gsheet:${holderId}:${now.getTime()}`;
      // Kept so this read can be undone (Paul, 2026-12-18: a sync pressed before the driver updated their sheet).
      const before = await tx.driver.findUniqueOrThrow({ where: { id: holderId }, select: { sheetChangedAt: true } });
      const customBefore = await tx.driverCustomLine.findMany({ where: { holderDriverId: holderId }, select: { name: true, size: true, quantity: true } });
      const n = (await applySheetLines(tx, holderId, lines, { ref, actorUserId: opts.actorUserId ?? null, note: 'Google Sheet', replace: true })) + (await applyCustomLines(tx, holderId, custom, true));
      await tx.driver.update({ where: { id: holderId }, data: { sheetHash: hash, sheetCheckedAt: now, sheetChangedAt: now, sheetError: null, sheetUnmatched: unmatchedJson } });
      if (n > 0) {
        const undo: SheetUndo = { ref, at: now.toISOString(), changedAtBefore: before.sheetChangedAt?.toISOString() ?? null, custom: customBefore };
        await tx.systemSetting.upsert({ where: { key: undoKey(holderId) }, create: { key: undoKey(holderId), value: undo as unknown as Prisma.InputJsonValue }, update: { value: undo as unknown as Prisma.InputJsonValue } });
      }
      return n;
    });
    return { holderId, status: 'updated', changed, lines: lines.size + custom.size, unmatched: unmatched.length };
  } catch (err) {
    const message = err instanceof SheetSyncError ? err.message : `Could not read the sheet: ${(err as Error).message.slice(0, 120)}`;
    if (!(err instanceof SheetSyncError)) log.warn(`sheet ${holderId}: ${(err as Error).message}`);
    await db.driver.update({ where: { id: holderId }, data: { sheetCheckedAt: now, sheetError: message.slice(0, 500) } });
    return { holderId, status: 'error', changed: 0, lines: 0, unmatched: 0, error: message };
  }
}

// ── Undo the last read ──

export interface SheetUndo { ref: string; at: string; changedAtBefore: string | null; custom: { name: string; size: string; quantity: number }[] }
export const undoKey = (holderId: number) => `driverSheets.undo.${holderId}`;

export async function sheetUndoInfo(db: Db, holderId: number): Promise<{ at: string } | null> {
  const v = (await db.systemSetting.findUnique({ where: { key: undoKey(holderId) } }))?.value as SheetUndo | undefined;
  return v ? { at: v.at } : null;
}

/**
 * Puts the driver's stock back as it was just before the last Google Sheet read: every count that read set is
 * reversed (deliveries taken since stay taken), lines it took off come back, and the Other items return to their
 * counts. The sheet is not read again until the driver changes it.
 */
export async function undoLastSheetSync(tx: Prisma.TransactionClient, holderId: number, actorUserId: number | null): Promise<{ undone: number; at: string }> {
  const v = (await tx.systemSetting.findUnique({ where: { key: undoKey(holderId) } }))?.value as SheetUndo | undefined;
  if (!v) throw new SheetSyncError('There is no Google Sheet read to undo.');
  const rows = await tx.driverPackMovement.findMany({ where: { holderDriverId: holderId, reference: { startsWith: `${v.ref}:` } }, orderBy: { id: 'asc' } });
  const firstId = rows[0]?.id ?? 0;
  // Lines tracked before the read (the newest sheet movement before it was not a CLEAR).
  const prior = rows.length
    ? await tx.driverPackMovement.findMany({ where: { holderDriverId: holderId, id: { lt: firstId }, type: { in: ['ADD', 'REMOVE', 'COUNT', 'CLEAR'] } }, orderBy: { id: 'desc' }, select: { wcProductId: true, wcVariationId: true, type: true } })
    : [];
  const wasTracked = new Map<string, boolean>();
  for (const m of prior) {
    const k = `${m.wcProductId}:${m.wcVariationId}`;
    if (!wasTracked.has(k)) wasTracked.set(k, m.type !== 'CLEAR');
  }
  const net = new Map<string, number>();
  for (const r of rows) net.set(`${r.wcProductId}:${r.wcVariationId}`, (net.get(`${r.wcProductId}:${r.wcVariationId}`) ?? 0) + r.quantityDelta);
  const data: Prisma.DriverPackMovementCreateManyInput[] = [];
  for (const [k, d] of net) {
    const [p, vId] = k.split(':').map(Number);
    const tracked = wasTracked.get(k) ?? false;
    data.push({ holderDriverId: holderId, wcProductId: p, wcVariationId: vId, type: tracked ? 'COUNT' : 'CLEAR', quantityDelta: -d, reference: `undo:${v.ref}:${k}`.slice(0, 160), actorUserId, note: 'Google Sheet read undone' });
  }
  if (data.length) await tx.driverPackMovement.createMany({ data, skipDuplicates: true });
  await tx.driverCustomLine.deleteMany({ where: { holderDriverId: holderId } });
  if (v.custom.length) await tx.driverCustomLine.createMany({ data: v.custom.map((c) => ({ holderDriverId: holderId, ...c })) });
  // Keep the sheet's hash: the same sheet is not applied again until the driver edits it.
  await tx.driver.update({ where: { id: holderId }, data: { sheetChangedAt: v.changedAtBefore ? new Date(v.changedAtBefore) : null } });
  await tx.systemSetting.delete({ where: { key: undoKey(holderId) } });
  return { undone: data.length, at: v.at };
}

/** Every linked sheet, one after another (a handful of drivers; each read is one small download). */
export async function syncAllGoogleSheets(db: PrismaClient, fetcher?: typeof fetch): Promise<SheetSyncResult[]> {
  const holders = await db.driver.findMany({ where: { sheetUrl: { not: null }, employmentStatus: { not: 'TERMINATED' } }, select: { id: true }, orderBy: { id: 'asc' } });
  const out: SheetSyncResult[] = [];
  for (const h of holders) out.push(await syncGoogleSheet(db, h.id, { fetcher }));
  return out;
}
