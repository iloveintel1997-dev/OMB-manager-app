import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WooClient } from '../woocommerce/woo-client';
import { WooProduct, WooVariation, wooGmt } from '../woocommerce/woo-schemas';

const dec = (v: string | null | undefined) => (v && /^-?\d+(\.\d+)?$/.test(v) ? v : null);

/** WooCommerce owns the catalogue; this keeps a read-only cache plus inventory item rows. */
@Injectable()
export class ProductSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly woo: WooClient,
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

  /** Incremental catalogue pull (modified_after checkpoint). Bounded to 5 pages per run to protect IOPS. */
  async reconcile(): Promise<{ pulled: number }> {
    if (!this.woo.configured) return { pulled: 0 };
    const cp = await this.prisma.synchronizationCheckpoint.findUnique({ where: { name: 'products.modified_after' } });
    const since = cp ? new Date(cp.value) : undefined;
    let pulled = 0;
    let max = since ?? new Date(0);
    for (let page = 1; page <= 5; page++) {
      const rows = await this.woo.listProducts(page, 50, since);
      for (const p of rows) {
        await this.applyProduct(p, true);
        const m = wooGmt(p.date_modified_gmt);
        if (m && m > max) max = m;
        pulled++;
      }
      if (rows.length < 50) break;
    }
    if (pulled) await this.prisma.synchronizationCheckpoint.upsert({ where: { name: 'products.modified_after' }, create: { name: 'products.modified_after', value: max.toISOString() }, update: { value: max.toISOString() } });
    return { pulled };
  }
}
