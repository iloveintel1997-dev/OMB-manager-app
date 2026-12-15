import { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;
type Key = { wcProductId: number; wcVariationId: number };
export type CostLookupFn = (p: number, v: number) => { unitCost: string; costRowId: number } | null;

/**
 * Cost per piece sold, as of `asOf`. A variation's own cost row wins. A variation that draws from a weight pool
 * otherwise costs (pool cost per gram × grams per piece), from the product's cost row with variation 0.
 */
export async function loadCostLookup(tx: Tx, keys: Key[], asOf: Date): Promise<CostLookupFn> {
  if (!keys.length) return () => null;
  const items = await tx.inventoryItem.findMany({ where: { OR: keys }, include: { pool: true } });
  const poolKeys = items.filter((i) => i.pool && i.gramsPerUnit).map((i) => ({ wcProductId: i.pool!.wcProductId, wcVariationId: i.pool!.wcVariationId }));
  const rows = await tx.productCostHistory.findMany({ where: { OR: [...keys, ...poolKeys], effectiveFrom: { lte: asOf } }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
  return (p, v) => {
    const own = rows.find((c) => c.wcProductId === p && c.wcVariationId === v);
    if (own) return { unitCost: own.unitCost.toString(), costRowId: own.id };
    const it = items.find((i) => i.wcProductId === p && i.wcVariationId === v);
    if (!it?.pool || !it.gramsPerUnit) return null;
    const perGram = rows.find((c) => c.wcProductId === it.pool!.wcProductId && c.wcVariationId === it.pool!.wcVariationId);
    if (!perGram) return null;
    return { unitCost: new Prisma.Decimal(perGram.unitCost).mul(it.gramsPerUnit).toDecimalPlaces(4).toString(), costRowId: perGram.id };
  };
}
