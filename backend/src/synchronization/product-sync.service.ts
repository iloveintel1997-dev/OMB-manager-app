import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WooClient } from '../woocommerce/woo-client';
import { WooProduct, WooVariation, wooGmt } from '../woocommerce/woo-schemas';
import { InventoryLedgerService } from '../inventory/inventory-ledger.service';
import { GRAM_SCALE, GRAMS_PER_OZ, parseWeightGrams } from '../inventory/stock-units';

/** Strain-type options are a preference, not a separate product: Hybrid, Indica, Sativa (optionally "dominant"). */
export const isStrainOption = (o: string) => /^\s*(indica|sativa|hybrid)(\s*[- ]?\s*dominant)?\s*$/i.test(o);

const dec = (v: string | null | undefined) => (v && /^-?\d+(\.\d+)?$/.test(v) ? v : null);

/** WooCommerce owns the catalogue; this keeps a read-only cache plus inventory item rows. */
@Injectable()
export class ProductSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly woo: WooClient,
    private readonly ledger: InventoryLedgerService,
  ) {}

  async applyProduct(p: WooProduct, fetchVariations: boolean): Promise<void> {
    const modified = wooGmt(p.date_modified_gmt) ?? new Date();
    const existing = await this.prisma.productCache.findUnique({ where: { wcProductId: p.id } });
    if (existing && existing.dateModified > modified) return; // out-of-order event
    const data = {
      name: p.name.slice(0, 255),
      slug: p.slug.slice(0, 200),
      type: p.type,
      status: p.status,
      sku: p.sku || null,
      price: dec(p.price),
      regularPrice: dec(p.regular_price),
      manageStock: p.manage_stock,
      stockQuantity: p.stock_quantity ?? null,
      stockStatus: p.stock_status,
      imageUrl: p.images[0]?.src?.slice(0, 500) ?? null,
      categories: p.categories.map((c) => c.name),
      dateModified: modified,
      syncedAt: new Date(),
    };
    const product = await this.prisma.productCache.upsert({ where: { wcProductId: p.id }, create: { wcProductId: p.id, ...data }, update: data });

    if (p.type === 'variable' && fetchVariations && p.variations.length) {
      const variations = await this.woo.listVariations(p.id);
      for (const v of variations) await this.applyVariation(product.id, p, v);
      await this.ensureWeightPool(p.id, p.name, variations.map((v) => ({ id: v.id, option: v.attributes.map((a) => a.option).join(' ') })));
    } else if (p.type === 'simple') {
      await this.ensureInventoryItem(p.id, 0, p.name);
    }
  }

  async applyVariation(productRowId: number, parent: WooProduct, v: WooVariation): Promise<void> {
    const label = `${parent.name} – ${v.attributes.map((a) => a.option).join(' / ')}`.slice(0, 255);
    const data = {
      wcProductId: parent.id,
      productId: productRowId,
      sku: v.sku || null,
      attributes: v.attributes,
      label,
      price: dec(v.price),
      regularPrice: dec(v.regular_price),
      manageStock: v.manage_stock,
      stockQuantity: v.stock_quantity ?? null,
      stockStatus: v.stock_status,
      dateModified: wooGmt(v.date_modified_gmt) ?? new Date(),
      syncedAt: new Date(),
    };
    await this.prisma.productVariationCache.upsert({ where: { wcVariationId: v.id }, create: { wcVariationId: v.id, ...data }, update: data });
    await this.ensureInventoryItem(parent.id, v.id, label);
  }

  private async ensureInventoryItem(wcProductId: number, wcVariationId: number, label: string) {
    await this.prisma.inventoryItem.upsert({
      where: { wcProductId_wcVariationId: { wcProductId, wcVariationId } },
      create: { wcProductId, wcVariationId, label: label.slice(0, 255) },
      update: { label: label.slice(0, 255) },
    });
  }

  /**
   * A variable product whose every variation is a weight (1/4 oz, 1/2 oz, 1 oz, 1 g, 7 g …) gets one stock pool in
   * grams: the owner counts the product once and each sale takes its variation's weight.
   * A product whose every variation is only a strain type (Hybrid / Indica / Sativa) is one product too: it gets one
   * pool counted in pieces and each sale of any strain takes one piece. Other option sets keep one count per variation.
   */
  async ensureWeightPool(wcProductId: number, name: string, variations: { id: number; option: string }[]): Promise<boolean> {
    if (!variations.length) return false;
    const weights = variations.map((v) => ({ v, grams: parseWeightGrams(v.option) }));
    const byWeight = weights.every((w) => w.grams != null && w.grams > 0);
    const byStrain = !byWeight && variations.every((v) => isStrainOption(v.option));
    if (!byWeight && !byStrain) return false;
    const unit = byWeight ? 'GRAM' : 'UNIT';
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.inventoryItem.findUnique({ where: { wcProductId_wcVariationId: { wcProductId, wcVariationId: 0 } } });
      if (existing && existing.unit !== unit) return; // a different kind of row already exists for variation 0: leave it alone
      const pool = await tx.inventoryItem.upsert({
        where: { wcProductId_wcVariationId: { wcProductId, wcVariationId: 0 } },
        create: { wcProductId, wcVariationId: 0, label: name.slice(0, 255), unit, lowStockThreshold: byWeight ? GRAMS_PER_OZ * GRAM_SCALE : 3 },
        update: { label: name.slice(0, 255) },
      });
      for (const w of weights) {
        const per = byWeight ? w.grams! : 1; // piece pools: one piece per sale
        const item = await tx.inventoryItem.findUnique({ where: { wcProductId_wcVariationId: { wcProductId, wcVariationId: w.v.id } } });
        if (!item) continue;
        if (item.poolItemId === pool.id && Number(item.gramsPerUnit) === per) continue;
        // Stock counted on the variation before it joined the pool moves into the pool (never lost or doubled).
        if (item.onHand !== 0) {
          await this.ledger.post(tx, { wcProductId, wcVariationId: w.v.id, type: 'RECONCILIATION', quantityDelta: -item.onHand, reference: `pool-link:${item.id}:out`, note: 'Moved into the product pool' });
          if (item.onHand > 0) {
            await this.ledger.post(tx, { wcProductId, wcVariationId: 0, type: 'RECONCILIATION', quantityDelta: byWeight ? Math.round(item.onHand * per * GRAM_SCALE) : item.onHand, reference: `pool-link:${item.id}:in`, note: `From ${item.label}` });
          }
        }
        await tx.inventoryItem.update({ where: { id: item.id }, data: { poolItemId: pool.id, gramsPerUnit: per, isTracked: false } });
      }
    });
    return true;
  }

  /** Builds weight pools for every cached variable product (no WooCommerce calls). Safe to run repeatedly. */
  async rebuildWeightPools(): Promise<{ pools: number }> {
    const products = await this.prisma.productCache.findMany({ where: { type: 'variable' }, include: { variations: true } });
    let pools = 0;
    for (const p of products) {
      const vars = p.variations.map((v) => ({ id: v.wcVariationId, option: Array.isArray(v.attributes) ? (v.attributes as { option?: string }[]).map((a) => a.option ?? '').join(' ') : '' }));
      if (await this.ensureWeightPool(p.wcProductId, p.name, vars)) pools++;
    }
    return { pools };
  }

  /** Incremental catalogue pull (modified_after checkpoint). Bounded to 5 pages per run to protect IOPS. */
  async reconcile(): Promise<{ pulled: number; more: boolean }> {
    if (!this.woo.configured) return { pulled: 0, more: false };
    const cp = await this.prisma.synchronizationCheckpoint.findUnique({ where: { name: 'products.modified_after' } });
    const since = cp ? new Date(cp.value) : undefined;
    let pulled = 0;
    let max = since ?? new Date(0);
    let more = false;
    for (let page = 1; page <= 5; page++) {
      const rows = await this.woo.listProducts(page, 50, since);
      more = rows.length === 50 && page === 5;
      for (const p of rows) {
        await this.applyProduct(p, true);
        const m = wooGmt(p.date_modified_gmt);
        if (m && m > max) max = m;
        pulled++;
      }
      if (rows.length < 50) break;
    }
    if (pulled) await this.prisma.synchronizationCheckpoint.upsert({ where: { name: 'products.modified_after' }, create: { name: 'products.modified_after', value: max.toISOString() }, update: { value: max.toISOString() } });
    return { pulled, more };
  }
}
