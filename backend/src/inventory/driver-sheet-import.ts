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

/** Pay / cash tables kept on the same tab ("Cash 45", "EMT 130", "Total Sales") are not stock. */
const NOT_STOCK = /^(TOTAL|CASH|EMT|E TRANSFER|PAYMENT|AMOUNT|DRIVER|WEEKLY|DATE|ZONE|SUBTOTAL|BALANCE|OWED|PAID|TIPS?)\b/;

const HASH_SAMPLE_WORDS = ['afghan', 'rosin', 'bubble'];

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
    type Block = { productCol: number; sizes: { col: number; label: string; key: SizeKey }[]; section: string | null; own: string | null; headerRow: number };
    let blocks: Block[] = [];
    const titles = new Map<number, string>();
    let found = false;
    const num = (t: string) => /^\s*\d+(\.\d+)?/.test(t);
    // A product name is never only a number; "1.2G PRE ROLL" and "510 CARTRIDGES" are names.
    const onlyNumber = (t: string) => /^\s*\d+(\.\d+)?\s*$/.test(t);
    const isText = (t: string | undefined) => !!t && !onlyNumber(t) && !parseSize(t);
    for (let r = 1; r < grid.length; r++) {
      const line = grid[r] ?? [];
      const sizeCols = line.map((t, c) => ({ c, t, k: t ? parseSize(t) : null })).filter((x) => x.k && x.k.kind !== 'qty' && x.t.length <= 12);
      // Header groups in this row: adjacent size columns (gap ≤ 1) with at least two sizes.
      const groups: (typeof sizeCols)[] = [];
      for (const sc of sizeCols) {
        const g = groups[groups.length - 1];
        // A size seen again ("1 oz … 1/4 oz | 1 oz …") starts the next block, even with only an empty column between.
        const repeat = g?.some((x) => sameSize(x.k!, sc.k!));
        // Text between two size columns ("INDICA | PRODUCT | 1G") is the next block's product column.
        const between = g ? line.slice(g[g.length - 1].c + 1, sc.c).some((t) => !!t && t.trim() !== '') : false;
        if (g && sc.c - g[g.length - 1].c <= 2 && !repeat && !between) g.push(sc);
        else groups.push([sc]);
      }
      const next: Block[] = [];
      for (const g of groups.filter((x) => x.length >= 2)) {
        // Product column: a "PRODUCT" header just left of the sizes, else the column just left.
        // Product column: a "PRODUCT" header left of the sizes; else the nearest column on the left that holds names in
        // the rows below (a header such as "| Sativa | Hybrid | INDICA" often sits one column right of the names);
        // else the column just left.
        let productCol = -1;
        const lo = Math.max(1, g[0].c - 3);
        for (let c = g[0].c - 1; c >= lo && productCol < 0; c--) if (line[c] && isProductHeader(line[c])) productCol = c;
        if (productCol < 0) {
          const namesBelow = (c: number) => [1, 2, 3, 4, 5].filter((k) => isText(grid[r + k]?.[c])).length;
          for (let c = g[0].c - 1; c >= lo && productCol < 0; c--) if (line[c] || namesBelow(c) > 0) productCol = c;
          if (productCol < 0) productCol = g[0].c - 1;
        }
        if (productCol < 1) continue;
        const own = line[productCol] && !isProductHeader(line[productCol]) ? line[productCol] : null;
        next.push({ productCol, sizes: g.map((x) => ({ col: x.c, label: x.t, key: x.k! })), section: own ?? titles.get(productCol) ?? null, own, headerRow: r });
      }
      const used = new Set(next.flatMap((b) => [b.productCol, ...b.sizes.map((s) => s.col)]));
      // Data in blocks that this row does not re-define.
      for (const b of blocks) {
        if (used.has(b.productCol) || b.sizes.some((x) => used.has(x.col))) continue;
        let name = (line[b.productCol] ?? '').replace(/\s+/g, ' ').trim();
        const values = b.sizes.map((s) => ({ s, raw: (line[s.col] ?? '').trim() })).filter((v) => v.raw);
        // "HASH SAMPLE | Afghan | Rosin | Bubble" with the counts on the row below, under no name: they belong to the
        // name on the header row.
        if (!name && b.own && r - b.headerRow <= 2 && values.some((v) => num(v.raw))) name = b.own;
        // Such a named block ("HASH SAMPLE") is one line; rows further down belong to other lists.
        if (b.own && r - b.headerRow > 2 && b.sizes.every((x) => x.key.kind === 'word' && HASH_SAMPLE_WORDS.includes(x.key.word))) {
          // A short list below it ("CBD | 2", "PIPE | 1") keeps its count, as a plain quantity.
          const n = values.find((v) => onlyNumber(v.raw));
          if (n) cells.push({ sheet: ws.name, row: r, product: name, size: 'Qty', qty: Math.round(Number(n.raw)), raw: n.raw, section: titles.get(b.productCol) ?? null });
          continue;
        }
        if (!name || !/[A-Za-z]/.test(name) || isProductHeader(name) || NOT_STOCK.test(normName(name))) continue;
        if (!values.some((v) => num(v.raw))) {
          // A count written between the name and the block's first size column ("THC TINCTURE | 5" under a
          // "| Sativa | Hybrid | Indica" header that starts one column further right) is a plain quantity.
          const last = b.sizes[b.sizes.length - 1].col;
          const gapCol = [...[...Array(Math.max(0, b.sizes[0].col - b.productCol - 1)).keys()].map((i) => b.productCol + 1 + i), last + 1]
            .find((c) => onlyNumber(line[c] ?? '') && !blocks.some((o) => o !== b && (o.productCol === c || o.sizes.some((x) => x.col === c))));
          if (gapCol != null && !values.length) {
            cells.push({ sheet: ws.name, row: r, product: name, size: 'Qty', qty: Math.round(Number(line[gapCol])), raw: line[gapCol].trim(), section: b.section });
            continue;
          }
          // Section title ("EDIBLES", "BOTTOM LIST", often merged across the row) or a product with nothing left.
          if (!values.length || values.every((v) => normName(v.raw) === normName(name) || !num(v.raw))) {
            titles.set(b.productCol, name);
            // Accessories are listed with one count next to the name, not under the size columns above.
            if (/ACCESSOR|SUPPLIES|OTHER|MISC/.test(normName(name))) {
              b.sizes = [{ col: b.productCol + 1, label: 'Qty', key: { kind: 'qty' } }];
              b.section = name;
              b.own = null;
            }
          }
          continue;
        }
        let label: string | null = null;
        for (const v of values) {
          // "MOON ROCKET | Hybrid | 15": a size written in the row names the count right after it.
          if (!num(v.raw) && parseSize(v.raw)?.kind === 'word') {
            label = v.raw.trim();
            continue;
          }
          // Labels spilled from merged cells ("BOTTOM LIST", "Hybrid") are not counts; short marks like "?" are reported.
          if (!num(v.raw) && v.raw.length > 4 && !v.raw.includes('?')) continue;
          const m = /^\s*(\d+(?:\.\d+)?)/.exec(v.raw);
          cells.push({ sheet: ws.name, row: r, product: name, size: label ?? v.s.label.trim(), qty: m ? Math.round(Number(m[1])) : null, raw: v.raw, section: b.section });
          label = null;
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
  const rank = (product: string) => {
    const name = SHEET_ALIASES[normName(product)] ?? product;
    let ranked = cache.get(name);
    if (!ranked) {
      ranked = catalog
        .map((p) => ({ p, score: similarity(name, p.name) + (p.status === 'publish' ? 0.01 : 0) }))
        .filter((x) => x.score >= 0.62 && namesCompatible(name, x.p.name))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      cache.set(name, ranked);
    }
    return ranked;
  };
  const sizeOf = (p: CatalogProduct, key: SizeKey) => p.variations.find((x) => { const k = parseSize(x.option); return k && sameSize(k, key); });
  // Products sold by strain (Indica / Sativa / Hybrid options) before a product that has one odd strain option.
  const strainOptions = (p: CatalogProduct) => p.variations.filter((x) => parseSize(x.option)?.kind === 'word').length;
  const find = (c: SheetCell, product: string, key: SizeKey | null): { hit: MatchedCell | null; reason: string } => {
    const ranked = rank(product);
    let reason = ranked.length ? `No "${c.size}" size on ${ranked[0].p.name}` : 'No product with this name in Inventory';
    if (!key) return { hit: null, reason };
    // First the products that sell this size, then (strain / Qty column) a product sold as one item.
    const withSize = ranked.filter((x) => sizeOf(x.p, key));
    if (key.kind === 'word') withSize.sort((a, b) => Number(strainOptions(b.p) >= 2) - Number(strainOptions(a.p) >= 2) || b.score - a.score);
    const singles = ranked.filter((x) => !x.p.variations.length && (key.kind === 'word' || key.kind === 'qty' || x.score >= 0.95));
    for (const list of [withSize, singles]) {
      if (!list.length) continue;
      const [first, second] = list;
      const sameTier = (a: typeof first, b: typeof first) => key.kind !== 'word' || (strainOptions(a.p) >= 2) === (strainOptions(b.p) >= 2);
      if (second && Math.abs(second.score - first.score) < 0.005 && sameTier(first, second)) return { hit: null, reason: `Several products match: ${first.p.name}, ${second.p.name}` };
      const v = sizeOf(first.p, key);
      return { hit: { ...c, wcProductId: first.p.wcProductId, wcVariationId: v?.wcVariationId ?? 0, productName: first.p.name, option: v?.option ?? '', score: first.score }, reason };
    }
    return { hit: null, reason };
  };
  for (const c of cells) {
    if (c.qty == null) {
      unmatched.push({ ...c, reason: `"${c.raw}" is not a number` });
      continue;
    }
    const key = parseSize(c.size);
    let { hit, reason } = find(c, c.product, key);
    // "MOON ROCKET" under a "Grabba" column is the Moon Rocket Grabba product.
    if (!hit && key?.kind === 'word' && key.word === 'grabba') hit = find(c, `${c.product} GRABBA`, { kind: 'qty' }).hit ?? null;
    // "PENIS ENVY 7G" under a strain column: the amount in the name is the size.
    if (!hit && key?.kind === 'word') {
      const words = normName(c.product).split(' ');
      const amount = words.map((w) => parseSize(w)).find((k) => k?.kind === 'g');
      if (amount) hit = find(c, words.filter((w) => parseSize(w)?.kind !== 'g').join(' '), amount).hit ?? null;
    }
    if (hit) matched.push(hit);
    else unmatched.push({ ...c, reason });
  }
  return { matched, unmatched };
}

/**
 * Names the drivers use for a website product that the name check alone cannot tie (checked against the five sheets,
 * 2026-12-18): the same row of the same template says "BLUBERRY KUSH" on one sheet and "BERRY KUSH" on another,
 * "STONE APE SHROOM GUMMIES" / "STONE APE 5000MG", "BUBBA HASH" / "BUBBLE HASH". Keys are normName() of the sheet text.
 */
const SHEET_ALIASES: Record<string, string> = {
  'BERRY KUSH': 'Blueberry Kush',
  'GOD FATHER': 'Godfather OG',
  'BUBBA HASH': 'Bubble Hash',
  'STONE APE 5000MG': 'Stone Ape Shroom Gummies',
  'PRE ROLLS BOX': 'Premium Pre-Roll Box',
  'PRE ROLL BOX': 'Premium Pre-Roll Box',
  'PREMIUM PRE ROLL BOX': 'Premium Pre-Roll Box',
  'PRE ROLL BOX GRABBA': 'Grabba Pre-Rolls Box',
  'GRABBA PRE ROLL BOX': 'Grabba Pre-Rolls Box',
  '510 CARTRIDGES': '1.2G Live Resin 510 Cartridge',
  '510 CARTRIDGE': '1.2G Live Resin 510 Cartridge',
  '1 2G LIVE RISEN 510 CARTRIDGE': '1.2G Live Resin 510 Cartridge',
  '6G VAPE': 'Heisenberg 6G Live Resin Vape',
  'HEISENBERG 6G': 'Heisenberg 6G Live Resin Vape',
  'LIVE RISEN HEISENBERG 6G VAPE': 'Heisenberg 6G Live Resin Vape',
  '2G VAPE': 'Gas Gang 2G Live Resin Vape',
  'GAS GANG 2G': 'Gas Gang 2G Live Resin Vape',
  'LIVE RISEN GAS GANG 2G VAPE': 'Gas Gang 2G Live Resin Vape',
  'HITZ 2G': '2G Hitz Vape',
  'CBC TINCTURE': 'CBD Tincture',
  'CBD': 'CBD Tincture',
  'BOTTLE CBD': 'CBD Tincture',
  'THC BOTTLE': 'THC Tincture',
  'SHAKE': 'Cannabis Shake',
  'MOON ROCKET': 'Moon Rocket Infused Pre-Roll',
  'MOON ROCKET GRABBA': 'Moon Rocket Grabba Pre-Roll',
  '1 2G PRE ROLL': '1.2G Pre-Roll',
};
