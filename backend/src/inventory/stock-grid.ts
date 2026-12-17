import ExcelJS from 'exceljs';
import { Prisma } from '../generated/prisma/client';
import { CatalogEntry, loadCatalog, shortSize } from './driver-catalog';
import { parseSize, sameSize, sizeRank } from './driver-packs';
import { GRAM_SCALE, GRAMS_PER_OZ, poolFactor } from './stock-units';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

/**
 * The main stock laid out like the drivers' sheets (Paul, 2026-12-17): one table per category, products as rows,
 * sizes (1 oz, 1/2 oz, 1/4 oz, 1G… or Indica / Sativa / Hybrid) as columns, counted in packs / pieces. Used by the
 * in-app "Update stock" screen and by the Excel template. A product whose sizes share one pool (grams for flower, one
 * count for strains) gets its packs added up into that pool: 2 × 1/4 oz + 1 × 1 oz = 42 g.
 */

export type GridMode = 'count' | 'receive';
/** One box of a row. wcVariationId is the website size behind the column, or null when the site does not sell that size. */
export interface GridCell { wcVariationId: number | null; column: string; now: number | null; onSite: boolean }
export interface GridRow { wcProductId: number; name: string; pool: 'GRAM' | 'UNIT' | null; now: string | null; counted: boolean; cells: GridCell[] }
export interface GridSection { title: string; columns: string[]; rows: GridRow[] }
/** Packs written in one box: by column (any box of the row) or, from older apps, by website size. */
export interface GridEntry { wcProductId: number; wcVariationId?: number | null; column?: string | null; qty: number }
export interface GridLine { itemId: number; product: string; size: string; unit: 'oz' | 'g' | 'pcs'; now: string; result: string; action: GridMode; amount: number; enteredUnit: 'g' | 'oz' | 'unit'; detail: string }
export interface GridError { row: number; text: string }

const QTY = 'Qty';
const STRAINS = ['Indica', 'Sativa', 'Hybrid'];

const showOz = (base: number) => (base / GRAM_SCALE / GRAMS_PER_OZ).toFixed(2).replace(/\.?0+$/, '') || '0';
const colOf = (option: string) => shortSize(option) || option;
const sameCol = (a: string, b: string) => {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const x = parseSize(a);
  const y = parseSize(b);
  return !!x && !!y && sameSize(x, y);
};

type Item = Prisma.InventoryItemGetPayload<{ include: { pool: true } }>;

/**
 * Where packs written in a column of a product's row go. Pooled products take any size: a gram pool gets the
 * column's weight (2 in "2G" = 2 g, 1 in "1/2 oz" = 14 g), a strain pool gets one piece per pack whatever the strain.
 * A simple product takes any column as pieces. Otherwise the column must be a size the website sells.
 */
function targetFor(p: CatalogEntry | undefined, mine: Item[], column: string): { itemId: number; factor: number } | string {
  if (!p || !mine.length) return 'This stock line no longer exists';
  const pool = mine.find((i) => i.wcVariationId === 0 && mine.some((x) => x.poolItemId === i.id));
  if (pool) {
    if (pool.unit === 'UNIT') return { itemId: pool.id, factor: 1 };
    const k = parseSize(column);
    if (k?.kind === 'g') return { itemId: pool.id, factor: Math.round(k.grams * GRAM_SCALE) };
    const v = p.variations.find((x) => sameCol(colOf(x.option), column));
    const it = v && mine.find((i) => i.wcVariationId === v.wcVariationId);
    if (it?.gramsPerUnit) return { itemId: pool.id, factor: poolFactor('GRAM', it.gramsPerUnit) };
    return `${column}: write ${p.name} in a weight column (oz or g)`;
  }
  if (!p.variations.length) {
    const it = mine.find((i) => i.wcVariationId === 0) ?? mine[0];
    return { itemId: it.id, factor: 1 };
  }
  const v = p.variations.find((x) => sameCol(colOf(x.option), column));
  const it = v && mine.find((i) => i.wcVariationId === v.wcVariationId);
  if (!it) return `${column}: the website does not sell ${p.name} in this size`;
  return { itemId: it.id, factor: 1 };
}

export async function buildStockGrid(db: Db): Promise<GridSection[]> {
  const catalog = await loadCatalog(db);
  const items = await db.inventoryItem.findMany({ where: { wcProductId: { in: catalog.map((c) => c.wcProductId) } }, include: { pool: true } });
  const counted = new Set((await db.inventoryMovement.groupBy({ by: ['inventoryItemId'] })).map((m) => m.inventoryItemId));
  const sections = new Map<string, { title: string; cols: Set<string>; rows: (Omit<GridRow, 'cells'> & { own: GridCell[] })[] }>();
  for (const p of catalog) {
    const mine = items.filter((i) => i.wcProductId === p.wcProductId);
    if (!mine.length) continue; // not a stock product (no stock line yet)
    const poolItem = mine.find((i) => i.wcVariationId === 0 && mine.some((x) => x.poolItemId === i.id));
    const own: GridCell[] = p.variations.length
      ? p.variations
          .filter((v) => mine.some((i) => i.wcVariationId === v.wcVariationId))
          .map((v) => {
            const it = mine.find((i) => i.wcVariationId === v.wcVariationId)!;
            return { wcVariationId: v.wcVariationId, column: colOf(v.option), now: poolItem || !counted.has(it.id) ? null : it.onHand, onSite: true };
          })
      : [{ wcVariationId: 0, column: QTY, now: counted.has(mine[0].id) ? mine[0].onHand : null, onSite: true }];
    if (!own.length) continue;
    const sec = sections.get(p.section) ?? { title: p.section, cols: new Set<string>(), rows: [] };
    own.forEach((c) => sec.cols.add(c.column));
    sec.rows.push({
      wcProductId: p.wcProductId,
      name: p.name,
      pool: poolItem ? poolItem.unit : null,
      now: poolItem && counted.has(poolItem.id) ? (poolItem.unit === 'GRAM' ? `${showOz(poolItem.onHand)} oz` : `${poolItem.onHand} pcs`) : null,
      counted: poolItem ? counted.has(poolItem.id) : own.some((c) => c.now != null),
      own,
    });
    sections.set(p.section, sec);
  }
  return [...sections.values()]
    .map((s) => {
      // Like the admin's sheet: a strain table always shows Indica, Sativa and Hybrid.
      if ([...s.cols].some((c) => STRAINS.includes(c))) STRAINS.forEach((c) => s.cols.add(c));
      const columns = [...s.cols].sort((a, b) => sizeRank(a) - sizeRank(b));
      const rows: GridRow[] = s.rows
        .map(({ own, ...r }) => ({
          ...r,
          // Every box of the table can be written in (Paul, 2026-12-17: no locked cells).
          cells: columns.map((c) => own.find((x) => x.column === c) ?? { wcVariationId: null, column: c, now: null, onSite: false }),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { title: s.title, columns, rows };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Turns packs per box into stock lines: one line per stock item (a pool gets the sum of its boxes).
 * Counting a pooled product counts the whole pool, so boxes left empty on that row count as 0.
 */
export async function planGrid(db: Db, mode: GridMode, entries: GridEntry[]): Promise<{ lines: GridLine[]; errors: GridError[] }> {
  const errors: GridError[] = [];
  const acc = new Map<number, { base: number; parts: string[]; wcProductId: number }>();
  entries.forEach((e, i) => {
    if (!Number.isInteger(e.qty) || e.qty < 0) errors.push({ row: i + 1, text: 'Packs must be whole numbers' });
    if (!e.column && e.wcVariationId == null) errors.push({ row: i + 1, text: 'Missing size' });
  });
  if (errors.length) return { lines: [], errors };
  const ids = [...new Set(entries.map((e) => e.wcProductId))];
  const catalog = await loadCatalog(db, ids);
  const items = await db.inventoryItem.findMany({ where: { wcProductId: { in: ids } }, include: { pool: true } });
  for (const [i, e] of entries.entries()) {
    const p = catalog.find((c) => c.wcProductId === e.wcProductId);
    const mine = items.filter((x) => x.wcProductId === e.wcProductId);
    let column = e.column?.trim() || '';
    if (!column) {
      const v = p?.variations.find((x) => x.wcVariationId === e.wcVariationId);
      column = v ? colOf(v.option) : e.wcVariationId === 0 ? QTY : '';
    }
    const t = column ? targetFor(p, mine, column) : 'This stock line no longer exists';
    if (typeof t === 'string') {
      errors.push({ row: i + 1, text: t });
      continue;
    }
    const a = acc.get(t.itemId) ?? { base: 0, parts: [], wcProductId: e.wcProductId };
    a.base += e.qty * t.factor;
    if (column && column !== QTY) a.parts.push(`${e.qty} × ${column}`);
    acc.set(t.itemId, a);
  }
  const targets = items.filter((it) => acc.has(it.id));
  const counted = new Set((await db.inventoryMovement.groupBy({ by: ['inventoryItemId'], where: { inventoryItemId: { in: [...acc.keys()] } } })).map((m) => m.inventoryItemId));
  const lines: GridLine[] = [];
  for (const it of targets) {
    const a = acc.get(it.id)!;
    if (mode === 'receive' && a.base === 0) continue;
    const p = catalog.find((x) => x.wcProductId === a.wcProductId);
    const gram = it.unit === 'GRAM';
    const nowBase = it.onHand;
    const resultBase = mode === 'count' ? a.base : nowBase + a.base;
    const own = it.wcVariationId ? p?.variations.find((v) => v.wcVariationId === it.wcVariationId) : undefined;
    const size = own ? colOf(own.option) : a.parts.length > 1 || (p?.variations.length ?? 0) > 0 ? (gram ? 'All sizes' : 'All strains') : '';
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
const FIRST_ROW = 4;

function thin(cell: ExcelJS.Cell) {
  cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
}

/** Splits the tables into a left and a right block of about the same height, keeping their order. */
function twoBlocks(sections: GridSection[]): [GridSection[], GridSection[]] {
  const height = (s: GridSection) => s.rows.length + 3;
  const total = sections.reduce((n, s) => n + height(s), 0);
  const left: GridSection[] = [];
  let used = 0;
  for (const s of sections) {
    if (left.length && used + height(s) / 2 > total / 2) break;
    left.push(s);
    used += height(s);
  }
  return [left, sections.slice(left.length)];
}

/**
 * Laid out like the admin's own stock sheet (Paul, 2026-12-17): two blocks of tables side by side, a pink title per
 * category, PRODUCT then the sizes; every box can be written in, nothing is locked. Two tabs with the same tables:
 * "Count now" (what is really there, in packs) and "Received" (new packs to add). Each block has a hidden key column
 * in front of the names (p:<product id>, 'h' on header rows) so the app reads the file back whatever the names say.
 */
export async function gridTemplate(sections: GridSection[], date: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Omybuds Manager';
  const blocks = twoBlocks(sections).filter((b) => b.length);
  const widths = blocks.map((b) => Math.max(1, ...b.map((s) => s.columns.length)));
  const starts: number[] = [];
  widths.forEach((w, i) => starts.push(i === 0 ? 1 : starts[i - 1] + 2 + widths[i - 1] + 1));
  for (const mode of ['count', 'receive'] as GridMode[]) {
    const ws = wb.addWorksheet(TEMPLATE_SHEETS[mode], { views: [{ state: 'frozen', ySplit: 2 }] });
    const cols: Partial<ExcelJS.Column>[] = [];
    blocks.forEach((_, i) => {
      if (i > 0) cols.push({ width: 3 });
      cols.push({ width: 8, hidden: true }, { width: 34 }, ...Array.from({ length: widths[i] }, () => ({ width: 8 })));
    });
    ws.columns = cols;
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    const nameCol = starts[0] + 1;
    const title = ws.getCell(1, nameCol);
    title.value = mode === 'count' ? `STOCK COUNT · ${date}` : `STOCK RECEIVED · ${date}`;
    title.font = { bold: true, size: 14 };
    const help = ws.getCell(2, nameCol);
    help.value = mode === 'count'
      ? 'Write how many packs you have NOW. On a product you fill, an empty size = 0. Products left empty are not changed. Keep the names as they are.'
      : 'Write only the NEW packs that arrived. They are added to the stock. Keep the names as they are.';
    help.font = { italic: true, color: { argb: 'FF666666' } };
    blocks.forEach((block, b) => {
      const k = starts[b];
      const w = widths[b];
      let r = FIRST_ROW;
      for (const s of block) {
        ws.mergeCells(r, k + 1, r, k + 1 + Math.max(1, s.columns.length));
        const t = ws.getCell(r, k + 1);
        t.value = s.title.toUpperCase();
        t.alignment = { horizontal: 'center' };
        t.font = { bold: true, size: 12 };
        t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PINK } };
        r++;
        ws.getCell(r, k).value = 'h';
        ['PRODUCT', ...s.columns].forEach((v, i) => {
          const c = ws.getCell(r, k + 1 + i);
          c.value = v;
          c.font = { bold: true };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER } };
          c.alignment = { horizontal: i === 0 ? 'left' : 'center' };
          thin(c);
        });
        r++;
        for (const row of s.rows) {
          ws.getCell(r, k).value = `p:${row.wcProductId}`;
          const n = ws.getCell(r, k + 1);
          n.value = row.name;
          thin(n);
          for (let i = 0; i < w; i++) {
            const c = ws.getCell(r, k + 2 + i);
            c.alignment = { horizontal: 'center' };
            if (i < s.columns.length) thin(c);
          }
          r++;
        }
        r++; // blank row between tables
      }
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Reads a filled template back into entries per tab. Rows are matched by the hidden keys (in any column, so both
 * blocks are read) and boxes by the header row above them in the same block.
 */
export async function readGridTemplate(db: Db, buf: Buffer): Promise<{ entries: Record<GridMode, GridEntry[]>; errors: GridError[] } | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as never);
  const sheets = (['count', 'receive'] as GridMode[]).map((m) => [m, wb.getWorksheet(TEMPLATE_SHEETS[m])] as const);
  if (sheets.every(([, ws]) => !ws)) return null;
  const catalog = await loadCatalog(db);
  const entries: Record<GridMode, GridEntry[]> = { count: [], receive: [] };
  const errors: GridError[] = [];
  const raw = (v: ExcelJS.CellValue) => (v && typeof v === 'object' && 'result' in v ? (v as { result?: unknown }).result : v);
  const text = (v: ExcelJS.CellValue) => String(raw(v) ?? '').trim();
  for (const [mode, ws] of sheets) {
    if (!ws) continue;
    const headers = new Map<number, string[]>(); // key column → size labels of the current table
    ws.eachRow((r, n) => {
      for (let k = 1; k <= Math.max(r.cellCount, ws.columnCount); k++) {
        const key = text(r.getCell(k).value);
        if (key === 'h') {
          const h: string[] = [];
          for (let c = k + 2; c <= r.cellCount; c++) {
            const v = text(r.getCell(c).value);
            if (!v) break;
            h.push(v);
          }
          headers.set(k, h);
          continue;
        }
        const header = headers.get(k);
        if (!header) continue;
        const values: { col: string; v: unknown }[] = [];
        header.forEach((col, i) => {
          const cell = r.getCell(k + 2 + i);
          if (cell.isMerged) return; // a table title spans the row
          const v = raw(cell.value);
          if (v != null && String(v).trim() !== '') values.push({ col, v });
        });
        if (!values.length) continue;
        const m = /^p:(\d+)$/.exec(key);
        if (!m) {
          if (!key && r.getCell(k + 1).isMerged) continue;
          errors.push({ row: n, text: 'Row was added or its key changed: use the template rows only' });
          continue;
        }
        const p = catalog.find((c) => c.wcProductId === Number(m[1]));
        if (!p) { errors.push({ row: n, text: 'This stock line no longer exists' }); continue; }
        for (const { col, v } of values) {
          const qty = Number(String(v).replace(',', '.').trim());
          if (!Number.isFinite(qty) || qty < 0 || !Number.isInteger(qty)) { errors.push({ row: n, text: `${TEMPLATE_SHEETS[mode]} · ${p.name} · ${col}: packs must be whole numbers` }); continue; }
          entries[mode].push({ wcProductId: p.wcProductId, column: col, qty });
        }
      }
    });
  }
  return { entries, errors };
}
