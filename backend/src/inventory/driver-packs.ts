import { Prisma } from '../generated/prisma/client';
import { parseWeightGrams } from './stock-units';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

/**
 * Driver stock sheets. Every driver (or pair of drivers working together) keeps their own stock, counted in packs
 * per product and size, exactly like the drivers' spreadsheets ("Tangilope · 1/4 oz · 8"). The balance of a line is
 * the sum of its DriverPackMovement rows. A line is "on the sheet" from its first ADD / COUNT until it is cleared.
 *
 * When a driver delivers an order line whose product and size are on their sheet, the packs leave the driver's sheet
 * and the shop's main stock is not touched (the goods already left the store when the driver was stocked). Lines that
 * are not on the sheet keep using the main stock as before.
 */

/** Movements that put a line on the sheet or take it off. Sales never do. */
const SHEET_TYPES: ('ADD' | 'REMOVE' | 'COUNT' | 'CLEAR')[] = ['ADD', 'REMOVE', 'COUNT', 'CLEAR'];

export const packKey = (holder: number, p: number, v: number) => `${holder}:${p}:${v}`;

/** The driver whose sheet a driver uses: their partner's when they share, else their own. */
export async function holderOf(db: Db, driverId: number): Promise<number> {
  const d = await db.driver.findUnique({ where: { id: driverId }, select: { stockHolderId: true } });
  return d?.stockHolderId ?? driverId;
}

/**
 * Drivers' own stock sheets. Turned off 2026-12-17, back on 2026-12-18 (Paul): each driver's Google Sheet is read into
 * the app and a delivered line on their sheet comes off it (not off the main stock).
 */
let sheetsOn = true;
export function driverSheetsEnabled(): boolean {
  return sheetsOn;
}
/** Tests of the one-main-stock behaviour turn it off. */
export function setDriverSheetsEnabled(on: boolean): void {
  sheetsOn = on;
}

/** True when a delivered order line was already taken from a driver's sheet (before sheets were turned off). */
export async function takenFromSheet(db: Db, ref: string): Promise<boolean> {
  const posted = await postedForLine(db, ref);
  return [...posted.values()].some((v) => v < 0);
}

export type ShareMode = 'NONE' | 'MERGED' | 'SEPARATE';

/**
 * The sheets a driver delivers from, in order: their own (or the shared one when merged), then the sheets of
 * teammates who keep separate stock. A delivered line comes off the first sheet that has it.
 */
export async function sheetHoldersFor(db: Db, driverId: number): Promise<number[]> {
  if (!sheetsOn) return [];
  const d = await db.driver.findUnique({ where: { id: driverId }, select: { id: true, stockHolderId: true, stockPartnerId: true } });
  if (!d) return [driverId];
  const own = d.stockHolderId ?? d.id;
  const out = [own];
  const root = d.stockPartnerId ?? (await db.driver.count({ where: { stockPartnerId: d.id } }) ? d.id : null);
  if (root == null) return out;
  const mates = await db.driver.findMany({ where: { OR: [{ id: root }, { stockPartnerId: root }], employmentStatus: { not: 'TERMINATED' } }, select: { id: true, stockHolderId: true }, orderBy: { id: 'asc' } });
  for (const m of mates) {
    const h = m.stockHolderId ?? m.id;
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

/** How a driver shares stock: merged into one sheet, separate sheets in a team, or not at all. */
export async function shareOf(db: Db, driverId: number): Promise<{ mode: ShareMode; partners: { id: number; name: string }[] }> {
  const d = await db.driver.findUnique({ where: { id: driverId }, select: { id: true, stockHolderId: true, stockPartnerId: true } });
  if (!d) return { mode: 'NONE', partners: [] };
  const holder = d.stockHolderId ?? d.id;
  const merged = await db.driver.findMany({ where: { OR: [{ id: holder }, { stockHolderId: holder }], id: { not: d.id }, employmentStatus: { not: 'TERMINATED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  if (merged.length) return { mode: 'MERGED', partners: merged };
  const root = d.stockPartnerId ?? d.id;
  const team = await db.driver.findMany({ where: { OR: [{ id: root }, { stockPartnerId: root }], id: { not: d.id }, employmentStatus: { not: 'TERMINATED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return team.length ? { mode: 'SEPARATE', partners: team } : { mode: 'NONE', partners: [] };
}

/** Balances per (product, variation) for one holder. */
export async function packBalances(db: Db, holderId: number): Promise<Map<string, number>> {
  const rows = await db.driverPackMovement.groupBy({ by: ['wcProductId', 'wcVariationId'], where: { holderDriverId: holderId }, _sum: { quantityDelta: true } });
  return new Map(rows.map((r) => [`${r.wcProductId}:${r.wcVariationId}`, r._sum.quantityDelta ?? 0]));
}

/**
 * Lines currently on sheets: holder:product:variation keys whose latest sheet movement is not CLEAR.
 * Pass `at` to ask what was on the sheet at that time.
 */
export async function trackedLines(db: Db, holderIds?: number[], at?: Date): Promise<Set<string>> {
  const latest = await db.driverPackMovement.groupBy({
    by: ['holderDriverId', 'wcProductId', 'wcVariationId'],
    where: { type: { in: SHEET_TYPES }, ...(holderIds ? { holderDriverId: { in: holderIds } } : {}), ...(at ? { createdAt: { lte: at } } : {}) },
    _max: { id: true },
  });
  const ids = latest.map((l) => l._max.id).filter((x): x is number => x != null);
  if (!ids.length) return new Set();
  const rows = await db.driverPackMovement.findMany({ where: { id: { in: ids }, type: { not: 'CLEAR' } }, select: { holderDriverId: true, wcProductId: true, wcVariationId: true } });
  return new Set(rows.map((r) => packKey(r.holderDriverId, r.wcProductId, r.wcVariationId)));
}

/** Net sale movements already posted for an order line (any holder). */
async function postedForLine(db: Db, ref: string): Promise<Map<number, number>> {
  const rows = await db.$queryRaw<{ h: number; s: unknown }[]>`
    SELECT holder_driver_id AS h, COALESCE(SUM(quantity_delta), 0) AS s FROM driver_pack_movements
    WHERE type IN ('SALE', 'SALE_REVERSAL') AND LEFT(reference, ${ref.length}) = CONVERT(${ref} USING utf8mb4) COLLATE utf8mb4_unicode_ci
    GROUP BY holder_driver_id`;
  return new Map(rows.map((r) => [Number(r.h), Number(r.s)]));
}

/**
 * Makes the driver sheets match one order line. `driverId` is who delivered it (null = nobody), `packs` how many packs
 * left (0 while not delivered). Returns true when the line is on that driver's sheet, so the caller must not take it
 * from the main stock as well. Idempotent: references encode the state, so a replay posts nothing twice.
 */
export async function syncPackLine(
  tx: Prisma.TransactionClient,
  a: { ref: string; driverId: number | null; wcProductId: number; wcVariationId: number; packs: number; at: Date; label: string },
): Promise<boolean> {
  // The driver's own sheet first, then a teammate's (separate stock); the first that has the line gives it.
  const candidates = a.driverId != null ? await sheetHoldersFor(tx, a.driverId) : [];
  const tracked = candidates.length ? await trackedLines(tx, candidates, a.at) : new Set<string>();
  const holder = candidates.find((h) => tracked.has(packKey(h, a.wcProductId, a.wcVariationId))) ?? candidates[0] ?? null;
  const onSheet = holder != null && tracked.has(packKey(holder, a.wcProductId, a.wcVariationId));
  const posted = await postedForLine(tx, `${a.ref}:`);
  const holders = new Set<number>([...posted.keys(), ...(holder != null ? [holder] : [])]);
  // The Google Sheet is the master (Paul, 2026-12-18): a delivery made before the driver's latest sheet change is
  // already in that sheet (the driver took it off), so the app takes nothing for it, and what it took before that
  // change was absorbed by the sheet's counts and stays as it is. Only deliveries after the change come off here.
  const changedAt = holder != null && onSheet && a.packs > 0 ? (await tx.driver.findUnique({ where: { id: holder }, select: { sheetChangedAt: true } }))?.sheetChangedAt ?? null : null;
  if (changedAt && a.at < changedAt) return onSheet;
  for (const h of holders) {
    const wanted = onSheet && h === holder ? -a.packs : 0;
    const have = posted.get(h) ?? 0;
    const delta = wanted - have;
    if (delta === 0) continue;
    await tx.driverPackMovement.createMany({
      data: [{ holderDriverId: h, wcProductId: a.wcProductId, wcVariationId: a.wcVariationId, type: delta < 0 ? 'SALE' : 'SALE_REVERSAL', quantityDelta: delta, reference: `${a.ref}:p${have}:w${wanted}`.slice(0, 160), note: `${a.label}${delta < 0 ? ' delivered' : ' not delivered from this sheet'}`.slice(0, 255) }],
      skipDuplicates: true,
    });
  }
  return onSheet;
}

/** Packs waiting in open orders (website and phone) assigned to the drivers who use a sheet, per product:variation. */
export async function packsForOrders(db: Db, driverIds: number[]): Promise<Map<string, number>> {
  if (!driverIds.length) return new Map();
  const lines = await db.orderItemCache.findMany({
    where: { isBundleContainer: false, order: { status: { in: ['processing', 'on-hold'] }, deliveryJob: { driverId: { in: driverIds }, status: { in: ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } } },
    select: { wcProductId: true, wcVariationId: true, quantity: true },
  });
  // Phone orders saved for these drivers and not delivered yet.
  const phone = await db.manualSaleLine.findMany({ where: { grams: null, sale: { status: 'PENDING', driverId: { in: driverIds } } }, select: { wcProductId: true, wcVariationId: true, quantity: true } });
  const out = new Map<string, number>();
  for (const l of [...lines, ...phone]) {
    const k = `${l.wcProductId}:${l.wcVariationId}`;
    out.set(k, (out.get(k) ?? 0) + l.quantity);
  }
  return out;
}

// ── Sizes ──

export type SizeKey = { kind: 'g'; grams: number } | { kind: 'word'; word: string } | { kind: 'qty' };

const WORDS = ['indica', 'sativa', 'hybrid', 'grabba', 'afghan', 'rosin', 'bubble'];
// "Hyb" / "Hybrib" are how some drivers write Hybrid. The hash sample columns (Afghan | Rosin | Bubble) are names of
// their own, matched only as the whole cell so "AFGHAN HASH" is never taken for a column header.
const WORD_RE: [RegExp, string][] = [[/indica/, 'indica'], [/sativa/, 'sativa'], [/hybri\w*|^hyb\b/, 'hybrid'], [/grabba/, 'grabba'], [/^afghan$/, 'afghan'], [/^rosin$/, 'rosin'], [/^bubbl?e?$/, 'bubble']];

/** Reads a size from a sheet header or a variation option: "1 oz", "1/4 OZ", "1G", "Hybrid", "Qty". */
export function parseSize(text: string): SizeKey | null {
  const s = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const word = WORD_RE.find(([re]) => re.test(s))?.[1];
  if (word) return { kind: 'word', word };
  if (/^(qty|quantity|count|pcs|pieces|pack|packs)$/.test(s)) return { kind: 'qty' };
  const g = parseWeightGrams(s);
  if (g != null) return { kind: 'g', grams: g };
  if (/^1\s*\/\s*2$/.test(s)) return { kind: 'g', grams: 14 };
  if (/^1\s*\/\s*4$/.test(s)) return { kind: 'g', grams: 7 };
  return null;
}

export const sameSize = (a: SizeKey, b: SizeKey) =>
  a.kind === b.kind && (a.kind === 'g' ? Math.abs(a.grams - (b as { grams: number }).grams) < 0.05 : a.kind === 'word' ? a.word === (b as { word: string }).word : true);

/** Column order like the sheets: 1 oz, 1/2 oz, 1/4 oz, 1/8, then grams up, then Indica / Sativa / Hybrid. */
export function sizeRank(label: string): number {
  const k = parseSize(label);
  if (!k) return 10_000;
  if (k.kind === 'g') return k.grams >= 3.5 && [28, 14, 7, 3.5].some((x) => Math.abs(x - k.grams) < 0.05) ? 100 - k.grams : 200 + k.grams;
  if (k.kind === 'word') return 1000 + WORDS.indexOf(k.word);
  return 5000;
}

// ── Name matching ──

export const normName = (s: string) =>
  s.toUpperCase().normalize('NFKD').replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function bigrams(s: string): Map<string, number> {
  const t = s.replace(/ /g, '');
  const m = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1);
  return m;
}

const words = (s: string) => normName(s).split(' ').filter(Boolean).map((w) => (w.length > 3 && w.endsWith('S') ? w.slice(0, -1) : w));

/**
 * 0..1 similarity, tolerant of typos ("BACIOBGELATO", "VAMILLA KUSH"), plurals ("PRE ROLLS BOX") and word order
 * ("PRE ROLL BOX GRABBA" = "Grabba Pre Rolls Box"). A sheet name whose words all appear in the product name
 * ("PIPE" in "Cannabis Pipe") also counts.
 */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return 0;
  const x = wa.join('');
  const y = wb.join('');
  if (x === y || [...wa].sort().join(' ') === [...wb].sort().join(' ')) return 1;
  const ba = bigrams(x);
  const bb = bigrams(y);
  let inter = 0;
  let total = 0;
  for (const [k, n] of ba) {
    inter += Math.min(n, bb.get(k) ?? 0);
    total += n;
  }
  for (const n of bb.values()) total += n;
  const dice = total ? (2 * inter) / total : 0;
  const ratio = Math.min(x.length, y.length) / Math.max(x.length, y.length);
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  const byWords = short.every((w) => long.includes(w)) ? 0.75 + 0.25 * ratio : 0;
  const [xs, ys] = x.length <= y.length ? [x, y] : [y, x];
  const byText = xs.length >= 5 && ys.includes(xs) ? 0.7 + 0.3 * ratio : 0;
  return Math.max(dice, byWords, byText);
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let before = prev;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters swapped ("POSION", "WAYGU") count as one typo.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1);
    }
    before = prev;
    prev = cur;
  }
  return prev[b.length];
}

const stem = (w: string) => (w.length > 4 && w.endsWith('VES') ? `${w.slice(0, -3)}F` : w.length > 3 && w.endsWith('S') ? w.slice(0, -1) : w);
const isAmount = (w: string) => /^\d+(\.\d+)?(G|MG|ML|OZ|K)?$/.test(w);
/** Same word, allowing one typo (two for long words): "TANGELOPE" = "TANGILOPE", but "BERRY" ≠ "BLUEBERRY", "ROCK" ≠ "ROCKET". */
const sameWord = (a: string, b: string) => {
  if (a === b) return true;
  if (isAmount(a) || isAmount(b)) return false;
  const n = Math.min(a.length, b.length);
  return n >= 4 && editDistance(a, b) <= (n >= 7 ? 2 : 1);
};

/**
 * Strict check on top of `similarity`: every word of one name must be in the other (with a small typo allowance), so
 * "BERRY KUSH" is not taken for "Blueberry Kush" and "MOON ROCK" not for "Moon Rocket". Joined words ("PREROLL" for
 * "Pre Roll") and a name typed without spaces also pass. Amounts (4G, 1000mg) must match when the product has one.
 */
export function namesCompatible(sheetName: string, productName: string): boolean {
  const a = normName(sheetName).split(' ').filter(Boolean).map(stem);
  // "(7 x 1g)" after a product name describes the pack; it is not part of the name drivers write.
  const b = normName(productName.replace(/\([^)]*\)/g, ' ')).split(' ').filter(Boolean).map(stem);
  if (!a.length || !b.length) return false;
  const joinedA = a.join('');
  const joinedB = b.join('');
  const amountsA = a.filter(isAmount);
  const amountsB = b.filter(isAmount);
  if (amountsB.length && !amountsB.every((x) => amountsA.includes(x))) return false;
  if (amountsA.length && amountsB.length && !amountsA.every((x) => amountsB.includes(x))) return false;
  if (joinedA === joinedB) return true;
  if (Math.min(joinedA.length, joinedB.length) >= 8 && editDistance(joinedA, joinedB) <= 1) return true;
  // A word may also be two neighbouring words of the other name written together ("PREROLL" = "Pre Roll").
  const pairs = (ws: string[]) => ws.slice(1).map((w, i) => ws[i] + w);
  const inside = (ws: string[], other: string[]) => {
    const pool = [...other, ...pairs(other)];
    return ws.filter((w) => !isAmount(w)).every((w) => pool.some((o) => sameWord(w, o) || sameWord(w, stem(o))));
  };
  return inside(a, b) || inside(b, a);
}

/**
 * What an order took from stock, for the "delivered" notification: per driver sheet, each line with packs taken and
 * packs left; lines that came from the main stock are listed apart. Empty when nothing has been taken yet.
 */
export async function orderStockSummary(db: Db, orderId: number): Promise<{ driverName: string | null; text: string }> {
  const o = await db.orderCache.findUnique({ where: { id: orderId }, select: { wcOrderId: true, items: { where: { isBundleContainer: false }, select: { wcLineItemId: true, wcProductId: true, wcVariationId: true, name: true, quantity: true } }, deliveryJob: { select: { driver: { select: { name: true } } } } } });
  if (!o) return { driverName: null, text: '' };
  const sales = await db.driverPackMovement.findMany({ where: { reference: { startsWith: `pack:wc_order:${o.wcOrderId}:line:` } }, select: { holderDriverId: true, wcProductId: true, wcVariationId: true, quantityDelta: true, reference: true } });
  const byLine = new Map<string, { holder: number; packs: number }>();
  for (const s of sales) {
    const line = /:line:(\d+):/.exec(s.reference)?.[1];
    if (!line) continue;
    const k = `${line}`;
    const cur = byLine.get(k) ?? { holder: s.holderDriverId, packs: 0 };
    cur.packs += -s.quantityDelta;
    byLine.set(k, cur);
  }
  const holders = new Map<number, string[]>();
  const main: string[] = [];
  const balances = new Map<number, Map<string, number>>();
  const names = new Map((await db.driver.findMany({ where: { id: { in: [...new Set([...byLine.values()].map((x) => x.holder))] } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
  for (const it of o.items) {
    const label = it.name.replace(/\s+/g, ' ').slice(0, 60);
    const fromSheet = byLine.get(String(it.wcLineItemId));
    if (fromSheet && fromSheet.packs > 0) {
      if (!balances.has(fromSheet.holder)) balances.set(fromSheet.holder, await packBalances(db, fromSheet.holder));
      const left = balances.get(fromSheet.holder)!.get(`${it.wcProductId}:${it.wcVariationId}`) ?? 0;
      holders.set(fromSheet.holder, [...(holders.get(fromSheet.holder) ?? []), `${label} −${fromSheet.packs} (${left <= 0 ? '⚠ 0 left' : `${left} left`})`]);
    } else main.push(`${label} −${it.quantity}`);
  }
  const parts = [...holders.entries()].map(([h, lines]) => `${names.get(h) ?? 'Driver'}'s stock: ${lines.join(', ')}`);
  if (main.length) parts.push(`Main stock: ${main.join(', ')}`);
  return { driverName: o.deliveryJob?.driver?.name ?? null, text: parts.join(' · ') };
}

/**
 * What a phone order took from stock, for the "delivered" notification and the app: per driver sheet, each line with
 * packs taken and packs left (also "Other items"); lines that came from the main stock are listed apart.
 */
export async function manualStockSummary(db: Db, saleId: number): Promise<{ driverName: string | null; text: string }> {
  const s = await db.manualSale.findUnique({ where: { id: saleId }, select: { status: true, driverId: true, lines: { orderBy: { id: 'asc' }, select: { id: true, wcProductId: true, wcVariationId: true, name: true, quantity: true, grams: true } } } });
  if (!s) return { driverName: null, text: '' };
  const driverName = s.driverId ? (await db.driver.findUnique({ where: { id: s.driverId }, select: { name: true } }))?.name ?? null : null;
  if (s.status !== 'ACTIVE') return { driverName, text: '' };
  const sales = await db.driverPackMovement.findMany({ where: { type: 'SALE', reference: { startsWith: `pack:manual:${saleId}:line:` } }, select: { holderDriverId: true, quantityDelta: true, reference: true } });
  const byLine = new Map(sales.map((m) => [Number(/:line:(\d+)/.exec(m.reference)?.[1]), m]));
  const holders = new Map<number, string[]>();
  const main: string[] = [];
  const balances = new Map<number, Map<string, number>>();
  for (const l of s.lines) {
    const label = l.name.replace(/\s+/g, ' ').slice(0, 60);
    const m = byLine.get(l.id);
    if (!m) {
      main.push(`${label} −${l.grams ? `${l.grams} g` : l.quantity}`);
      continue;
    }
    let left: number;
    if (l.wcVariationId < 0 || l.wcProductId < 0) left = (await db.driverCustomLine.findUnique({ where: { id: -l.wcVariationId }, select: { quantity: true } }))?.quantity ?? 0;
    else {
      if (!balances.has(m.holderDriverId)) balances.set(m.holderDriverId, await packBalances(db, m.holderDriverId));
      left = balances.get(m.holderDriverId)!.get(`${l.wcProductId}:${l.wcVariationId}`) ?? 0;
    }
    holders.set(m.holderDriverId, [...(holders.get(m.holderDriverId) ?? []), `${label} −${-m.quantityDelta} (${left <= 0 ? '⚠ 0 left' : `${left} left`})`]);
  }
  const names = new Map((await db.driver.findMany({ where: { id: { in: [...holders.keys()] } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]));
  const parts = [...holders.entries()].map(([h, lines]) => `${names.get(h) ?? 'Driver'}'s stock: ${lines.join(', ')}`);
  if (main.length) parts.push(`Main stock: ${main.join(', ')}`);
  return { driverName, text: parts.join(' · ') };
}
