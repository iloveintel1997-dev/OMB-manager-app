import ExcelJS from 'exceljs';
import { namesCompatible, normName, parseSize, sameSize, similarity, SizeKey } from './driver-packs';

/**
 * Reads a driver's stock spreadsheet (the format the drivers already use): a title row, then one or more blocks side by
 * side, each with a product column and size columns ("1 oz | 1/2 oz | 1/4 oz | 1G", "INDICA | SATIVA | HYBRID",
 * "1G | 2G | 3G"), followed by product rows with pack counts. Section titles (EDIBLES, CONCENTRATE, …) and notes are
 * skipped. Cells such as "8 new" count as 8; text that is not a number ("?") is reported back.
 */
export interface SheetCell {
  sheet: string;
  row: number;
  product: string;
  size: string;
  qty: number | null;
  raw: string;
  section: string | null;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if ('result' in v) return cellText((v as { result: ExcelJS.CellValue }).result);
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join('');
    if ('text' in v) return String((v as { text: unknown }).text ?? '');
    // Spreadsheets turn a typed "1/2" or "1/4" into a date (2 Jan, 4 Jan): read those back as the fraction.
    if (v instanceof Date) return v.getUTCMonth() === 0 && [2, 4, 8].includes(v.getUTCDate()) ? `1/${v.getUTCDate()} oz` : '';
    return '';
  }
  return String(v).trim();
};

const isProductHeader = (s: string) => /^(PRO?U?D?U?CT|PROUDCT|PRODUCTS?|ITEM|NAME|STRAIN|STRAINS)$/.test(normName(s));

export async function readDriverSheet(buf: Buffer): Promise<{ cells: SheetCell[]; sheets: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const cells: SheetCell[] = [];
  const sheets: string[] = [];
  for (const ws of wb.worksheets) {
    // Hidden tabs are not the driver's stock.
    if (ws.state && ws.state !== 'visible') continue;
    // Calculation / pay sheets have no size headers and give no cells.
    const grid: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      const line: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => (line[col] = cellText(c.value)));
      grid[r] = line;
    });
    type Block = { productCol: number; sizes: { col: number; label: string; key: SizeKey }[]; section: string | null };
    let blocks: Block[] = [];
    const titles = new Map<number, string>();
    let found = false;
    const num = (t: string) => /^\s*\d+(\.\d+)?/.test(t);
    for (let r = 1; r < grid.length; r++) {
      const line = grid[r] ?? [];
      const sizeCols = line.map((t, c) => ({ c, t, k: t ? parseSize(t) : null })).filter((x) => x.k && x.k.kind !== 'qty' && x.t.length <= 12);
      // Header groups in this row: adjacent size columns (gap ≤ 1) with at least two sizes.
      const groups: (typeof sizeCols)[] = [];
      for (const sc of sizeCols) {
        const g = groups[groups.length - 1];
        // A size seen again ("1 oz … 1/4 oz | 1 oz …") starts the next block, even with only an empty column between.
        const repeat = g?.some((x) => sameSize(x.k!, sc.k!));
        if (g && sc.c - g[g.length - 1].c <= 2 && !repeat) g.push(sc);
        else groups.push([sc]);
      }
      const next: Block[] = [];
      for (const g of groups.filter((x) => x.length >= 2)) {
        // Product column: a "PRODUCT" header just left of the sizes, else the column just left.
        let productCol = g[0].c - 1;
        for (let c = g[0].c - 1; c >= Math.max(1, g[0].c - 3); c--) if (line[c] && isProductHeader(line[c])) productCol = c;
        if (productCol < 1) continue;
        const own = line[productCol] && !isProductHeader(line[productCol]) ? line[productCol] : null;
        next.push({ productCol, sizes: g.map((x) => ({ col: x.c, label: x.t, key: x.k! })), section: own ?? titles.get(productCol) ?? null });
      }
      const used = new Set(next.flatMap((b) => [b.productCol, ...b.sizes.map((s) => s.col)]));
      // Data in blocks that this row does not re-define.
      for (const b of blocks) {
        if (used.has(b.productCol) || b.sizes.some((x) => used.has(x.col))) continue;
        const name = (line[b.productCol] ?? '').replace(/\s+/g, ' ').trim();
        if (!name || num(name) || isProductHeader(name)) continue;
        const values = b.sizes.map((s) => ({ s, raw: (line[s.col] ?? '').trim() })).filter((v) => v.raw);
        if (!values.some((v) => num(v.raw))) {
          // Section title ("EDIBLES", "BOTTOM LIST", often merged across the row) or a product with nothing left.
          if (!values.length || values.every((v) => normName(v.raw) === normName(name) || !num(v.raw))) {
            titles.set(b.productCol, name);
            // Accessories are listed with one count next to the name, not under the size columns above.
            if (/ACCESSOR|SUPPLIES|OTHER|MISC/.test(normName(name))) {
              b.sizes = [{ col: b.productCol + 1, label: 'Qty', key: { kind: 'qty' } }];
              b.section = name;
            }
          }
          continue;
        }
        for (const v of values) {
          // Labels spilled from merged cells ("BOTTOM LIST", "Hybrid") are not counts; short marks like "?" are reported.
          if (!num(v.raw) && v.raw.length > 4 && !v.raw.includes('?')) continue;
          const m = /^\s*(\d+(?:\.\d+)?)/.exec(v.raw);
          cells.push({ sheet: ws.name, row: r, product: name, size: v.s.label.trim(), qty: m ? Math.round(Number(m[1])) : null, raw: v.raw, section: b.section });
        }
      }
      if (next.length) {
        blocks = [...blocks.filter((b) => !next.some((n) => Math.abs(n.productCol - b.productCol) <= 1)), ...next];
        found = true;
      }
    }
    if (found) sheets.push(ws.name);
  }
  // A workbook with several stock tabs (e.g. "LINH/SAM" and "Copy of LINH/SAM", Barrie 2026-12-18): read only the
  // tabs that are not copies, so the same stock is never counted twice.
  const copy = (n: string) => /^copy of\b|\(copy\)|\bcopy$|\bbackup\b|\bold\b/i.test(n.trim());
  if (sheets.length > 1 && sheets.some((n) => !copy(n))) {
    const keep = new Set(sheets.filter((n) => !copy(n)));
    return { cells: cells.filter((c) => keep.has(c.sheet)), sheets: sheets.filter((n) => keep.has(n)) };
  }
  return { cells, sheets };
}

export interface CatalogProduct {
  wcProductId: number;
  name: string;
  status: string;
  variations: { wcVariationId: number; option: string }[];
}

export interface MatchedCell extends SheetCell {
  wcProductId: number;
  wcVariationId: number;
  productName: string;
  option: string;
  score: number;
}

/**
 * Finds the website product and size for each sheet cell. Typos are tolerated; a product must also sell that size.
 * Strain columns (Indica / Sativa / Hybrid) of a product sold without strain options go to the product itself.
 */
export function matchCells(cells: SheetCell[], catalog: CatalogProduct[]): { matched: MatchedCell[]; unmatched: (SheetCell & { reason: string })[] } {
  const matched: MatchedCell[] = [];
  const unmatched: (SheetCell & { reason: string })[] = [];
  const cache = new Map<string, { p: CatalogProduct; score: number }[]>();
  for (const c of cells) {
    if (c.qty == null) {
      unmatched.push({ ...c, reason: `"${c.raw}" is not a number` });
      continue;
    }
    let ranked = cache.get(c.product);
    if (!ranked) {
      ranked = catalog
        .map((p) => ({ p, score: similarity(c.product, p.name) + (p.status === 'publish' ? 0.01 : 0) }))
        .filter((x) => x.score >= 0.62 && namesCompatible(c.product, x.p.name))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      cache.set(c.product, ranked);
    }
    const key = parseSize(c.size);
    let hit: MatchedCell | null = null;
    let reason = ranked.length ? `No "${c.size}" size on ${ranked[0].p.name}` : 'No product with this name in Inventory';
    for (const [i, { p, score }] of ranked.entries()) {
      if (!key) break;
      const v = p.variations.find((x) => {
        const k = parseSize(x.option);
        return k && sameSize(k, key);
      });
      // A strain column (Indica / Sativa / Hybrid) of a product sold as one item, e.g. accessories laid out in the
      // edibles block. A weight column never falls back to a single item unless the name is a near-exact match.
      const single = !v && !p.variations.length && (key.kind === 'word' || key.kind === 'qty' || score >= 0.95);
      if (!v && !single) continue;
      const tie = ranked.find((o, j) => j !== i && Math.abs(o.score - score) < 0.005 && (o.p.variations.some((x) => { const k = parseSize(x.option); return k && sameSize(k, key); }) || !o.p.variations.length));
      if (tie) {
        reason = `Several products match: ${p.name}, ${tie.p.name}`;
        break;
      }
      hit = { ...c, wcProductId: p.wcProductId, wcVariationId: v?.wcVariationId ?? 0, productName: p.name, option: v?.option ?? '', score };
      break;
    }
    if (hit) matched.push(hit);
    else unmatched.push({ ...c, reason });
  }
  return { matched, unmatched };
}
