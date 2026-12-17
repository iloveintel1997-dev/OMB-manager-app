import { Prisma } from '../generated/prisma/client';
import { InventoryLedgerService } from './inventory-ledger.service';
import { RELEASED_STATUSES } from '../woocommerce/order-mapper';
import { syncPackLine, trackedLines, sheetHoldersFor, packKey, driverSheetsEnabled, takenFromSheet } from './driver-packs';

type Tx = Prisma.TransactionClient;

/** Weight pools store on-hand in tenths of a gram so 3.5 g (an eighth) stays exact. */
export const GRAM_SCALE = 10;
/** The shop sells ounces as 28 g (Canadian retail convention). */
export const GRAMS_PER_OZ = 28;

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Reads a weight from a variation option such as "1/4 OZ", "1 Oz", "1/8", "3.5g", "7 G".
 * Returns grams, or null when the option is not a weight (e.g. "Hybrid").
 */
export function parseWeightGrams(text: string): number | null {
  const s = text.toLowerCase().replace(/\s+/g, ' ').trim();
  let m = /(\d+)\s*\/\s*(\d+)\s*(?:oz|ounce)/.exec(s);
  if (m && Number(m[2]) > 0) return round1((GRAMS_PER_OZ * Number(m[1])) / Number(m[2]));
  m = /(\d+(?:\.\d+)?)\s*(?:oz|ounces?)\b/.exec(s);
  if (m) return round1(GRAMS_PER_OZ * Number(m[1]));
  m = /(\d+(?:\.\d+)?)\s*(?:g|gr|grams?)\b/.exec(s);
  if (m) return round1(Number(m[1]));
  if (/^1\s*\/\s*8$/.test(s) || /\beighth\b/.test(s)) return 3.5;
  return null;
}

/** Base units (what onHand counts) for an amount the owner typed in g, oz or pieces. */
export function toBaseUnits(unit: 'UNIT' | 'GRAM', amount: number, entered: 'g' | 'oz' | 'unit'): number {
  if (unit === 'UNIT') {
    if (entered !== 'unit') throw new Error('This product is counted in pieces');
    return Math.round(amount);
  }
  const grams = entered === 'oz' ? amount * GRAMS_PER_OZ : entered === 'g' ? amount : NaN;
  if (!Number.isFinite(grams)) throw new Error('Enter grams or ounces for this product');
  return Math.round(grams * GRAM_SCALE);
}

export interface StockTarget {
  itemId: number;
  wcProductId: number;
  wcVariationId: number;
  /** Base units of the target item per piece sold of this product/variation. */
  factor: number;
}

/**
 * Base units a linked variation takes from its pool per piece sold. Gram pools: grams × GRAM_SCALE. Piece pools
 * (strain options such as Hybrid / Indica / Sativa sharing one count): one piece.
 */
export function poolFactor(poolUnit: 'UNIT' | 'GRAM', gramsPerUnit: Prisma.Decimal | number | string): number {
  return poolUnit === 'GRAM' ? Math.round(Number(gramsPerUnit) * GRAM_SCALE) : 1;
}

/** Where a sale of (product, variation) is counted: its own row, or its product's weight pool. */
export async function resolveTarget(tx: Tx, wcProductId: number, wcVariationId: number): Promise<StockTarget | null> {
  const item = await tx.inventoryItem.findUnique({ where: { wcProductId_wcVariationId: { wcProductId, wcVariationId } }, include: { pool: true } });
  if (!item) return null;
  if (item.pool && item.gramsPerUnit) {
    return { itemId: item.pool.id, wcProductId: item.pool.wcProductId, wcVariationId: item.pool.wcVariationId, factor: poolFactor(item.pool.unit, item.gramsPerUnit) };
  }
  return { itemId: item.id, wcProductId, wcVariationId, factor: 1 };
}

/** Movements that set or add to what is on the shelf: from the first of these on, sales are deducted. */
export const COUNT_TYPES: ('OPENING_BALANCE' | 'PURCHASE_RECEIPT' | 'ADJUSTMENT' | 'RECONCILIATION')[] = ['OPENING_BALANCE', 'PURCHASE_RECEIPT', 'ADJUSTMENT', 'RECONCILIATION'];

/**
 * LEDGER mode stock rule for one order (Business Manager keeps quantities; the website only shows in/out of stock):
 *  - stock leaves the shelf when the driver marks the delivery DELIVERED (or WooCommerce marks it completed);
 *  - before that the order only reserves stock; deductions posted earlier are reversed (goods never left);
 *  - cancelled/refunded orders never restock automatically: a PENDING adjustment asks the owner to confirm.
 * Every posting is "net of what was already posted" for the order line, so replays never deduct twice.
 */
export async function syncOrderStock(tx: Tx, ledger: InventoryLedgerService, orderId: number): Promise<void> {
  if ((await ledger.mode(tx)) !== 'LEDGER') return;
  const o = await tx.orderCache.findUnique({ where: { id: orderId }, include: { items: true, deliveryJob: { select: { status: true, driverId: true, events: { where: { toStatus: 'DELIVERED' }, select: { occurredAt: true }, take: 1 } } } } });
  if (!o) return;
  const delivered = o.deliveryJob?.status === 'DELIVERED' || o.status === 'completed';
  const deliveredAt = o.deliveryJob?.events[0]?.occurredAt ?? o.dateCompleted ?? new Date();
  const released = RELEASED_STATUSES.has(o.status);
  for (const line of o.items) {
    if (line.isBundleContainer) continue;
    let target = await resolveTarget(tx, line.wcProductId, line.wcVariationId);
    if (!target) {
      // Product not synced yet: create its stock row now so it shows as "not counted" with the order reserved.
      const created = await tx.inventoryItem.upsert({
        where: { wcProductId_wcVariationId: { wcProductId: line.wcProductId, wcVariationId: line.wcVariationId } },
        create: { wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, label: line.name.slice(0, 255) },
        update: {},
      });
      target = { itemId: created.id, wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, factor: 1 };
    }
    const prefix = `wc_order:${o.wcOrderId}:line:${line.wcLineItemId}`;
    const posted = await ledger.postedForPrefix(tx, `${prefix}:`, target.itemId); // negative = deducted
    // A line on the delivering driver's own stock sheet leaves their sheet, not the main stock. Cancelled / refunded
    // orders take nothing from a sheet (posted sheet sales are reversed: the packs never left the driver).
    // Driver sheets are off: a line already taken from a sheet earlier stays there (never taken twice); the rest uses the main stock.
    const fromSheet = !driverSheetsEnabled() ? delivered && !released && (await takenFromSheet(tx, `pack:${prefix}:`)) : await syncPackLine(tx, { ref: `pack:${prefix}`, driverId: released ? null : (o.deliveryJob?.driverId ?? null), wcProductId: line.wcProductId, wcVariationId: line.wcVariationId, packs: delivered && !released ? line.quantity : 0, at: deliveredAt, label: `Order #${o.wcOrderNumber}` });
    if (released) {
      if (posted < 0) {
        await tx.stockAdjustment.upsert({
          where: { idempotencyKey: `restock:${prefix}` },
          create: {
            idempotencyKey: `restock:${prefix}`,
            wcProductId: target.wcProductId,
            wcVariationId: target.wcVariationId,
            quantityDelta: -posted,
            reason: 'RETURN',
            note: `Order #${o.wcOrderNumber} ${o.status}: confirm items are back on the shelf before approving`,
            status: 'PENDING',
            requestedBy: 0,
          },
          update: {},
        });
      }
      continue;
    }
    // Stock is tracked from the owner's first count or receipt of the item: a sale that left before that (or an
    // item never counted, e.g. old orders imported from the website) is already reflected in the count.
    if (posted === 0 && delivered && !fromSheet) {
      const firstCount = await tx.inventoryMovement.findFirst({ where: { inventoryItemId: target.itemId, type: { in: COUNT_TYPES } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
      if (!firstCount || deliveredAt < firstCount.createdAt) continue;
    }
    const wanted = delivered && !fromSheet ? -line.quantity * target.factor : 0;
    const delta = wanted - posted;
    if (delta === 0) continue;
    await ledger.post(tx, {
      wcProductId: target.wcProductId,
      wcVariationId: target.wcVariationId,
      label: line.name,
      type: delta < 0 ? 'SALE' : 'SALE_REVERSAL',
      quantityDelta: delta,
      reference: `${prefix}:m${o.dateModified.getTime()}:${delivered ? 'd' : 'r'}${wanted}`,
      note: delivered ? `Order #${o.wcOrderNumber} delivered` : `Order #${o.wcOrderNumber} not delivered yet`,
    });
  }
}

/**
 * Stock held by orders that are not delivered yet, in base units per inventory item id.
 * Shown as "reserved" so the owner sees what is really free to sell.
 */
export async function reservedByItem(tx: Tx | Prisma.DefaultPrismaClient): Promise<Map<number, number>> {
  const lines = await tx.orderItemCache.findMany({
    where: { isBundleContainer: false, order: { status: { in: ['processing', 'on-hold'] }, deliveryJob: { status: { in: ['READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } } },
    select: { wcProductId: true, wcVariationId: true, quantity: true, order: { select: { deliveryJob: { select: { driverId: true } } } } },
  });
  if (!lines.length) return new Map();
  // Lines that the assigned driver carries on their own sheet do not hold main stock.
  const driverIds = [...new Set(lines.map((l) => l.order.deliveryJob?.driverId).filter((x): x is number => x != null))];
  const holders = new Map<number, number[]>();
  for (const id of driverIds) holders.set(id, await sheetHoldersFor(tx, id));
  const onSheets = driverIds.length ? await trackedLines(tx, [...new Set([...holders.values()].flat())]) : new Set<string>();
  const items = await tx.inventoryItem.findMany({ where: { OR: lines.map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId })) }, include: { pool: true } });
  const out = new Map<number, number>();
  for (const l of lines) {
    const drv = l.order.deliveryJob?.driverId;
    if (drv != null && holders.get(drv)!.some((h) => onSheets.has(packKey(h, l.wcProductId, l.wcVariationId)))) continue;
    const it = items.find((i) => i.wcProductId === l.wcProductId && i.wcVariationId === l.wcVariationId);
    if (!it) continue;
    const pooled = it.pool && it.gramsPerUnit;
    const id = pooled ? it.pool!.id : it.id;
    const factor = pooled ? poolFactor(it.pool!.unit, it.gramsPerUnit!) : 1;
    out.set(id, (out.get(id) ?? 0) + l.quantity * factor);
  }
  return out;
}
