import { Logger } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

const CHECKPOINT = 'woo.source_host';

/**
 * Data the app copied from (or built on) one website. When the app is pointed at a different website (for example
 * from the staging copy to the live shop), these rows belong to the old site: its order numbers would clash with the
 * new site's, and its stock counts were test values. They are cleared once, then re-imported from the new site.
 * Kept: users, drivers, zones, purchase prices, expenses, suppliers, settings, audit log.
 */
const WEBSITE_TABLES = [
  'delivery_locations',
  'delivery_events',
  'driver_assignments',
  'driver_delivery_history',
  'order_profit_snapshots',
  'payment_reconciliation',
  'delivery_jobs',
  'order_notes',
  'order_status_history',
  'order_items_cache',
  'orders_cache',
  'customer_notes',
  'customer_segment_members',
  'customer_reference_records',
  'manual_sale_lines',
  'manual_sales',
  'stock_adjustments',
  'stock_reconciliation_logs',
  'inventory_movements',
  'inventory_items',
  'product_variations_cache',
  'products_cache',
  'webhook_events',
  'synchronization_jobs',
  'synchronization_failures',
];

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host.replace(/^www\./, '').toLowerCase() : null;
  } catch {
    return null;
  }
};

/**
 * Runs at startup. First run: remembers which website the app is connected to. When WOO_BASE_URL later names another
 * website, clears the old website's data (list above) and queues a fresh import from the new one.
 */
export async function handleWebsiteSwitch(prisma: PrismaService): Promise<{ switched: boolean; from?: string; to?: string }> {
  const log = new Logger('WebsiteSwitch');
  const current = hostOf(env().WOO_BASE_URL);
  if (!current) return { switched: false };
  const cp = await prisma.synchronizationCheckpoint.findUnique({ where: { name: CHECKPOINT } });
  if (!cp) {
    await prisma.synchronizationCheckpoint.create({ data: { name: CHECKPOINT, value: current } });
    return { switched: false };
  }
  if (cp.value === current) return { switched: false };

  log.warn(`Website changed from ${cp.value} to ${current}: clearing the old website's orders, customers, products and stock`);
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
      try {
        for (const t of WEBSITE_TABLES) await tx.$executeRawUnsafe(`DELETE FROM \`${t}\``);
        await tx.$executeRawUnsafe('DELETE FROM `driver_compensation` WHERE `delivery_job_id` IS NOT NULL');
        await tx.$executeRawUnsafe("DELETE FROM `synchronization_checkpoints` WHERE `name` IN ('orders.modified_after', 'products.modified_after')");
        await tx.$executeRawUnsafe("DELETE FROM `system_settings` WHERE `key` IN ('woo.webhooks.lastCheck', 'inventory.reset.liveStart')"); // set up webhooks on the new site at once
      } finally {
        await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
      }
      await tx.synchronizationCheckpoint.update({ where: { name: CHECKPOINT }, data: { value: current } });
      await tx.auditLog.create({ data: { action: 'website.switch', entityType: 'system', after: { from: cp.value, to: current } } });
      // Fresh import from the new website, spread over the next cron ticks.
      await tx.synchronizationJob.create({ data: { type: 'RECONCILE_PRODUCTS', payload: {}, priority: 2, dedupeKey: `switch:${current}:products` } });
      await tx.synchronizationJob.create({ data: { type: 'RECONCILE_ORDERS', payload: { sinceDays: 30 }, priority: 3, dedupeKey: `switch:${current}:orders` } });
      await tx.synchronizationJob.create({ data: { type: 'IMPORT_CUSTOMERS', payload: {}, priority: 4, dedupeKey: `switch:${current}:customers` } });
    },
    { timeout: 60000 },
  );
  return { switched: true, from: cp.value, to: current };
}

const STOCK_RESET_KEY = 'inventory.reset.liveStart';

/**
 * One time, after moving to the live shop: every stock count starts at 0 and "not counted". The owner enters the real
 * stock later; from each item's first count on, delivered orders are deducted. Old orders imported from the website
 * never touch stock. Purchase prices are kept.
 */
export async function resetStockOnce(prisma: PrismaService): Promise<boolean> {
  if (await prisma.systemSetting.findUnique({ where: { key: STOCK_RESET_KEY } })) return false;
  if (!hostOf(env().WOO_BASE_URL)?.startsWith('omybuds.com')) return false;
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
      try {
        for (const t of ['manual_sale_lines', 'manual_sales', 'stock_adjustments', 'stock_reconciliation_logs', 'inventory_movements']) await tx.$executeRawUnsafe(`DELETE FROM \`${t}\``);
        await tx.$executeRawUnsafe('UPDATE `inventory_items` SET `on_hand` = 0, `version` = `version` + 1');
      } finally {
        await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
      }
      await tx.systemSetting.create({ data: { key: STOCK_RESET_KEY, value: { at: new Date().toISOString() } } });
      await tx.auditLog.create({ data: { action: 'inventory.reset', entityType: 'system', after: { reason: 'Start of live stock: all counts set to 0' } } });
    },
    { timeout: 60000 },
  );
  return true;
}
