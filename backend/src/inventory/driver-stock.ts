import { Prisma } from '../generated/prisma/client';
import { GRAM_SCALE, poolFactor } from './stock-units';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

/**
 * Driver bags. The shop's total stock is InventoryItem.onHand. Part of it travels with drivers: what a driver holds
 * is the sum of their DriverStockMovement rows for the item. Store stock = total − everything in bags.
 * Loading / returning moves stock between the store and a driver (total unchanged). A delivery deducts the total
 * (stock-units.syncOrderStock) and, when the driver carries that product, their bag too.
 */

/** Stock in bags: driverId → (inventoryItemId → base units). */
export async function bagBalances(db: Db, driverId?: number): Promise<Map<number, Map<number, number>>> {
  const rows = await db.driverStockMovement.groupBy({ by: ['driverId', 'inventoryItemId'], where: driverId ? { driverId } : undefined, _sum: { quantityDelta: true } });
  const out = new Map<number, Map<number, number>>();
  for (const r of rows) {
    const q = r._sum.quantityDelta ?? 0;
    if (!out.has(r.driverId)) out.set(r.driverId, new Map());
    if (q !== 0) out.get(r.driverId)!.set(r.inventoryItemId, q);
  }
  return out;
}

/** Total in all drivers' bags per item. */
export async function inBagsByItem(db: Db): Promise<Map<number, number>> {
  const rows = await db.driverStockMovement.groupBy({ by: ['inventoryItemId'], _sum: { quantityDelta: true } });
  return new Map(rows.map((r) => [r.inventoryItemId, r._sum.quantityDelta ?? 0]));
}

/** Net bag movements already posted for an order line (any driver), per driver. */
async function postedForLine(db: Db, ref: string): Promise<Map<number, number>> {
  const rows = await db.$queryRaw<{ d: number; s: unknown }[]>`
    SELECT driver_id AS d, COALESCE(SUM(quantity_delta), 0) AS s FROM driver_stock_movements
    WHERE type IN ('SALE', 'SALE_REVERSAL') AND LEFT(reference, ${ref.length}) = CONVERT(${ref} USING utf8mb4) COLLATE utf8mb4_unicode_ci
    GROUP BY driver_id`;
  return new Map(rows.map((r) => [Number(r.d), Number(r.s)]));
}

/**
 * Makes a driver's bag match one order line: when the order is delivered by a driver who carries that product (they
 * loaded it before the delivery), the quantity leaves their bag; otherwise nothing is taken from any bag. Idempotent:
 * the reference encodes the state, so a replay posts nothing twice.
 */
export async function syncDriverBagLine(
  tx: Prisma.TransactionClient,
  a: { ref: string; itemId: number; driverId: number | null; quantity: number; deliveredAt: Date; orderLabel: string },
): Promise<void> {
  const posted = await postedForLine(tx, `${a.ref}:`);
  const carries = a.driverId != null && a.quantity > 0
    ? !!(await tx.driverStockMovement.findFirst({ where: { driverId: a.driverId, inventoryItemId: a.itemId, type: 'LOAD', createdAt: { lte: a.deliveredAt } }, select: { id: true } }))
    : false;
  const drivers = new Set<number>([...posted.keys(), ...(a.driverId != null ? [a.driverId] : [])]);
  for (const d of drivers) {
    const wanted = carries && d === a.driverId ? -a.quantity : 0;
    const have = posted.get(d) ?? 0;
    const delta = wanted - have;
    if (delta === 0) continue;
    await tx.driverStockMovement.createMany({
      data: [{ driverId: d, inventoryItemId: a.itemId, type: delta < 0 ? 'SALE' : 'SALE_REVERSAL', quantityDelta: delta, reference: `${a.ref}:p${have}:w${wanted}`.slice(0, 160), note: `${a.orderLabel}${delta < 0 ? ' delivered' : ' not delivered by this driver'}` }],
      skipDuplicates: true,
    });
  }
}

/** Stock waiting in a driver's assigned (not yet delivered) website orders, per inventory item. */
export async function assignedToDriver(db: Db, driverId: number): Promise<Map<number, number>> {
  const lines = await db.orderItemCache.findMany({
    where: { isBundleContainer: false, order: { status: { in: ['processing', 'on-hold'] }, deliveryJob: { driverId, status: { in: ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } } },
    select: { wcProductId: true, wcVariationId: true, quantity: true },
  });
  if (!lines.length) return new Map();
  const items = await db.inventoryItem.findMany({ where: { OR: lines.map((l) => ({ wcProductId: l.wcProductId, wcVariationId: l.wcVariationId })) }, include: { pool: true } });
  const out = new Map<number, number>();
  for (const l of lines) {
    const it = items.find((i) => i.wcProductId === l.wcProductId && i.wcVariationId === l.wcVariationId);
    if (!it) continue;
    const pooled = it.pool && it.gramsPerUnit;
    const id = pooled ? it.pool!.id : it.id;
    out.set(id, (out.get(id) ?? 0) + l.quantity * (pooled ? poolFactor(it.pool!.unit, it.gramsPerUnit!) : 1));
  }
  return out;
}

/** "12.5 g" / "3 pcs" for an amount in base units. */
export function showAmount(unit: 'UNIT' | 'GRAM', base: number): string {
  return unit === 'GRAM' ? (base / GRAM_SCALE).toFixed(1).replace(/\.0$/, '') : String(base);
}
