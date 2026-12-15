import { Prisma } from '../generated/prisma/client';
import { parseSize, sizeRank } from './driver-packs';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;

export interface CatalogEntry {
  wcProductId: number;
  name: string;
  status: string;
  section: string;
  imageUrl: string | null;
  variations: { wcVariationId: number; option: string }[];
}

/** Website category names the drivers know by another name. */
const SECTION_NAMES: Record<string, string> = { hybrid: 'Pre-rolls', 'vape pen': 'Vapes' };

/** "1/4 OZ" → "1/4 oz", "1G" → "1g", "hybrid" → "Hybrid": short labels for sheet columns. */
export function shortSize(option: string): string {
  const s = option.replace(/\s+/g, ' ').trim();
  const k = parseSize(s);
  if (k?.kind === 'word') return k.word[0].toUpperCase() + k.word.slice(1);
  return s.replace(/\s*oz\b/i, ' oz').replace(/(\d)\s*g\b/i, '$1g').replace(/^(\d+)-(\d+) oz$/, '$1/$2 oz');
}

/** Products that can go on a driver's sheet: the same products as Inventory (bundles / deals left out). */
export async function loadCatalog(db: Db, productIds?: number[]): Promise<CatalogEntry[]> {
  const products = await db.productCache.findMany({
    where: { ...(productIds ? { wcProductId: { in: productIds } } : { status: { in: ['publish', 'private'] }, type: { notIn: ['mix-and-match', 'woosb', 'bundle', 'grouped'] } }) },
    include: { variations: { select: { wcVariationId: true, attributes: true } } },
    orderBy: { name: 'asc' },
  });
  return products.map((p) => {
    const cats = Array.isArray(p.categories) ? (p.categories as unknown[]).filter((c): c is string => typeof c === 'string') : [];
    const cat = cats.find((c) => c.toLowerCase() !== 'uncategorized') ?? 'Other';
    return {
      wcProductId: p.wcProductId,
      name: p.name,
      status: p.status,
      section: SECTION_NAMES[cat.toLowerCase()] ?? cat,
      imageUrl: p.imageUrl,
      variations: p.variations
        .map((v) => ({ wcVariationId: v.wcVariationId, option: Array.isArray(v.attributes) ? (v.attributes as { option?: string }[]).map((a) => a.option ?? '').join(' ').trim() : '' }))
        .sort((a, b) => sizeRank(a.option) - sizeRank(b.option)),
    };
  });
}
