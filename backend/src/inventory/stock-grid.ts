import ExcelJS from 'exceljs';
import { Prisma } from '../generated/prisma/client';
import { loadCatalog, shortSize } from './driver-catalog';
import { sizeRank } from './driver-packs';
import { GRAM_SCALE, GRAMS_PER_OZ, resolveTarget } from './stock-units';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

/**
 * The main stock laid out like the drivers' sheets (Paul, 2026-12-17): one table per category, products as rows,
 * sizes (1 oz, 1/2 oz, 1/4 oz, 1G… or Indica / Sativa / Hybrid) as columns, counted in packs / pieces. Used by the
 * in-app "Update stock" screen and by the Excel template. A product whose sizes share one pool (grams for flower, one
 * count for strains) gets its packs added up into that pool: 2 × 1/4 oz + 1 × 1 oz = 42 g.
 */

export type GridMode = 'count' | 'receive';
export interface GridCell { wcVariationId: number; column: string; now: number | null }
export interface GridRow { wcProductId: number; name: string; pool: 'GRAM' | 'UNIT' | null; now: string | null; counted: boolean; cells: GridCell[] }
export interface GridSection { title: string; columns: string[]; rows: GridRow[] }
export interface GridEntry { wcProductId: number; wcVariationId: number; qty: number }
export interface GridLine { itemId: number; product: string; size: string; unit: 'oz' | 'g' | 'pcs'; now: string; result: string; action: GridMode; amount: number; enteredUnit: 'g' | 'oz' | 'unit'; detail: string }
export interface GridError { row: number; text: string }

const QTY = 'Qty';

const showOz = (base: number) => (base / GRAM_SCALE / GRAMS_PER_OZ).toFixed(2).replace(/\.?0+$/, '') || '0';

export async function buildStockGrid(db: Db): Promise<GridSection[]> {
  const catalog = await loadCatalog(db);
  const items = await db.inventoryItem.findMany({ where: { wcProductId: { in: catalog.map((c) => c.wcProductId) } }, include: { pool: true } });
  const counted = new Set((await db.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId));
  const sections = new Map<string, GridSection & { cols: Set<string> }>();
  for (const p of catalog) {
    const mine = items.filter((i) => i.wcProductId === p.wcProductId);
    if (!mine.length) continue; // not a stock product (no stock line yet)
    const poolItem = mine.find((i) => i.wcVariationId === 0 && mine.some((x) => x.poolItemId === i.id));
    const cells: GridCell[] = p.variations.length
      ? p.variations
          .filter((v) => mine.some((i) => i.wcVariationId === v.wcVariationId))
          .map((v) => {
            const it = mine.find((i) => i.wcVariationId === v.wcVariationId)!;
            return { wcVariationId: v.wcVariationId, column: shortSize(v.option) || v.option, now: poolItem || !counted.has(it.id) ? null : it.onHand };
          })
      : [{ wcVariationId: 0, column: QTY, now: counted.has(mine[0].id) ? mine[0].onHand : null }];
    if (!cells.length) continue;
    const row: GridRow = {
      wcProductId: p.wcProductId,
      name: p.name,
      pool: poolItem ? poolItem.unit : null,
      now: poolItem && counted.has(poolItem.id) ? (poolItem.unit === 'GRAM' ? `${showOz(poolItem.onHand)} oz` : `${poolItem.onHand} pcs`) : null,
      counted: poolItem ? counted.has(poolItem.id) : cells.some((c) => c.now != null),
      cells,
    };
    const sec = sections.get(p.section) ?? { title: p.section, columns: [], rows: [], cols: new Set<string>() };
    cells.forEach((c) => sec.cols.add(c.column));
    sec.rows.push(row);
    sections.set(p.section, sec);
  }
  return [...sections.values()]
    .map((s) => ({ title: s.title, columns: [...s.cols].sort((a, b) => sizeRank(a) - sizeRank(b)), rows: s.rows.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Turns packs per size into stock lines: one line per stock item (a pool gets the sum of its sizes).
 * Counting a pooled product counts the whole pool, so sizes left empty on that row count as 0.
 */
export async function planGrid(db: Db, mode: GridMode, entries: GridEntry[]): Promise<{ lines: GridLine[]; errors: GridError[] }> {
  const errors: GridError[] = [];
  const acc = new Map<number, { base: number; parts: string[]; wcProductId: number }>();
  const products = await db.productCache.findMany({ where: { wcProductId: { in: [...new Set(entries.map((e) => e.wcProductId))] } }, include: { variations: true } });
  entries.forEach((e, i) => {
    if (!Number.isInteger(e.qty) || e.qty < 0) errors.push({ row: i + 1, text: 'Packs must be whole numbers' });
  });
  if (errors.length) return { lines: [], errors };
  const items = await db.inventoryItem.findMany({ where: { OR: entries.map((e) => ({ wcProductId: e.wcProductId, wcVariationId: e.wcVariationId })) } });
  for (const [i, e] of entries.entries()) {
    const t = await resolveTarget(db as Prisma.TransactionClient, e.wcProductId, e.wcVariationId);
    if (!t || !items.some((x) => x.wcProductId === e.wcProductId && x.wcVariationId === e.wcVariationId)) {
      errors.push({ row: i + 1, text: 'This stock line no longer exists' });
      continue;
    }
    const p = products.find((x) => x.wcProductId === e.wcProductId);
    const v = p?.variations.find((x) => x.wcVariationId === e.wcVariationId);
    const label = v ? shortSize(Array.isArray(v.attributes) ? (v.attributes as { option?: string }[]).map((a) => a.option ?? '').join(' ') : '') : '';
    const a = acc.get(t.itemId) ?? { base: 0, parts: [], wcProductId: e.wcProductId };
    a.base += e.qty * t.factor;
    if (label) a.parts.push(`${e.qty} × ${label}`);
    acc.set(t.itemId, a);
  }
  const targets = acc.size ? await db.inventoryItem.findMany({ where: { id: { in: [...acc.keys()] } } }) : [];
  const counted = new Set((await db.inventoryMovement.groupBy({ by: ['inventoryItemId'], where: { inventoryItemId: { in: [...acc.keys()] } } })).map((m) => m.inventoryItemId));
  const lines: GridLine[] = [];
  for (const it of targets) {
    const a = acc.get(it.id)!;
    if (mode === 'receive' && a.base === 0) continue;
    const p = products.find((x) => x.wcProductId === a.wcProductId);
    const gram = it.unit === 'GRAM';
    const nowBase = it.onHand;
    const resultBase = mode === 'count' ? a.base : nowBase + a.base;
    const size = it.wcVariationId ? shortSize(((p?.variations.find((v) => v.wcVariationId === it.wcVariationId)?.attributes as { option?: string }[] | undefined) ?? []).map((x) => x.option ?? '').join(' ')) : a.parts.length > 1 || (p?.variations.length ?? 0) > 0 ? (gram ? 'All sizes' : 'All strains') : '';
    lines.push({
      itemId: it.id,
      product: p?.name ?? it.label ?? `#${it.wcProductId}`,
      size,
      unit: gram ? 'oz' : 'pcs',
      now: !counted.has(it.id) ? '—' : gram ? showOz(nowBase) : String(nowBase),
      result: gram ? showOz(resultBase) : String(resultBase),
      action: mode,
      amount: gram ? a.base / GRAM_SCALE : a.base,
      enteredUnit: gram ? 'g' : 'unit',
      detail: a.parts.join(' + '),
    });
  }
  return { lines: lines.sort((x, y) => x.product.localeCompare(y.product)), errors };
}

// ── Excel template like the drivers' sheets ──

export const TEMPLATE_SHEETS: Record<GridMode, string> = { count: 'Count now', receive: 'Received' };
const PINK = 'FFD9A6BA';
const HEADER = 'FFF3E5EB';
const FILL = 'FFFFF8E1';

function thin(cell: ExcelJS.Cell) {
  cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
}

/**
 * Two tabs with the same tables: "Count now" (what is really there, in packs) and "Received" (new packs to add).
 * Column A is hidden and holds each row's product key; header rows carry the size labels the app reads back.
 */
export async function gridTemplate(sections: GridSection[], date: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Omybuds Manager';
  const maxCols = Math.max(1, ...sections.map((s) => s.columns.length));
  for (const mode of ['count', 'receive'] as GridMode[]) {
    const ws = wb.addWorksheet(TEMPLATE_SHEETS[mode], { views: [{ state: 'frozen', ySplit: 2 }] });
    ws.columns = [{ width: 10, hidden: true }, { width: 36 }, ...Array.from({ length: maxCols }, () => ({ width: 10 })), { width: 14 }];
    const title = ws.addRow(['', mode === 'count' ? `STOCK COUNT · ${date}` : `STOCK RECEIVED · ${date}`]);
    title.font = { bold: true, size: 14 };
    ws.addRow(['', mode === 'count'
      ? 'Write how many packs you have NOW in each size (on a row you fill, an empty size = 0). Rows left empty are not changed. Do not change names or add rows.'
      : 'Write only the NEW packs that arrived. They are added to the stock. Do not change names or add rows.']).font = { italic: true, color: { argb: 'FF666666' } };
    for (const s of sections) {
      ws.addRow([]);
      const t = ws.addRow(['', s.title.toUpperCase()]);
      ws.mergeCells(t.number, 2, t.number, 2 + maxCols + 1);
      t.getCell(2).alignment = { horizontal: 'center' };
      t.getCell(2).font = { bold: true, size: 12 };
      t.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PINK } };
      const h = ws.addRow(['h', 'PRODUCT', ...s.columns, ...Array(maxCols - s.columns.length).fill(''), 'In app now']);
      h.font = { bold: true };
      h.eachCell({ includeEmpty: true }, (c, n) => {
        if (n === 1) return;
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER } };
        c.alignment = { horizontal: n === 2 ? 'left' : 'center' };
        thin(c);
      });
      for (const r of s.rows) {
        const values: (string | number | null)[] = [`p:${r.wcProductId}`, r.name];
        for (let k = 0; k < maxCols; k++) values.push(null);
        values.push(r.pool ? (r.now ?? 'not counted') : r.counted ? r.cells.map((c) => `${c.column}: ${c.now ?? 0}`).join(', ') : 'not counted');
        const row = ws.addRow(values);
        row.getCell(2).font = { bold: false };
        thin(row.getCell(2));
        s.columns.forEach((col, k) => {
          const c = row.getCell(3 + k);
          thin(c);
          c.alignment = { horizontal: 'center' };
          if (r.cells.some((x) => x.column === col)) {
            c.protection = { locked: false };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL } };
          } else c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
        });
        const info = row.getCell(3 + maxCols);
        info.font = { color: { argb: 'FF777777' }, size: 9 };
        thin(info);
      }
    }
    await ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Reads a filled template back into entries per tab, matching rows by their hidden key and columns by header. */
export async function readGridTemplate(db: Db, buf: Buffer): Promise<{ entries: Record<GridMode, GridEntry[]>; errors: GridError[] } | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as never);
  const sheets = (['count', 'receive'] as GridMode[]).map((m) => [m, wb.getWorksheet(TEMPLATE_SHEETS[m])] as const);
  if (sheets.every(([, ws]) => !ws)) return null;
  const catalog = await loadCatalog(db);
  const entries: Record<GridMode, GridEntry[]> = { count: [], receive: [] };
  const errors: GridError[] = [];
  const raw = (v: ExcelJS.CellValue) => (v && typeof v === 'object' && 'result' in v ? (v as { result?: unknown }).result : v);
  for (const [mode, ws] of sheets) {
    if (!ws) continue;
    let header: string[] = [];
    ws.eachRow((r, n) => {
      const key = String(raw(r.getCell(1).value) ?? '').trim();
      if (key === 'h') {
        header = [];
        for (let c = 3; c <= r.cellCount; c++) header.push(String(raw(r.getCell(c).value) ?? '').trim());
        return;
      }
      const values: { col: string; v: unknown }[] = [];
      header.forEach((col, k) => {
        if (!col || col === 'In app now') return;
        const cell = r.getCell(3 + k);
        if (cell.isMerged) return; // a section title spans the row
        const v = raw(cell.value);
        if (v != null && String(v).trim() !== '') values.push({ col, v });
      });
      if (!values.length) return;
      const m = /^p:(\d+)$/.exec(key);
      if (!m) return void errors.push({ row: n, text: 'Row was added or its key changed: use the template rows only' });
      const p = catalog.find((c) => c.wcProductId === Number(m[1]));
      if (!p) return void errors.push({ row: n, text: 'This stock line no longer exists' });
      for (const { col, v } of values) {
        const qty = Number(String(v).replace(',', '.').trim());
        if (!Number.isFinite(qty) || qty < 0 || !Number.isInteger(qty)) { errors.push({ row: n, text: `${TEMPLATE_SHEETS[mode]} · ${col}: packs must be whole numbers` }); continue; }
        const variation = col === QTY && !p.variations.length ? 0 : p.variations.find((x) => (shortSize(x.option) || x.option) === col)?.wcVariationId;
        if (variation == null) { errors.push({ row: n, text: `${col}: this size is not sold for ${p.name}` }); continue; }
        entries[mode].push({ wcProductId: p.wcProductId, wcVariationId: variation, qty });
      }
    });
  }
  return { entries, errors };
}
