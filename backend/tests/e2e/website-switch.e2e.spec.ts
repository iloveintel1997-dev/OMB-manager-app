import { createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { handleWebsiteSwitch } from '../../src/bootstrap/website-switch';
import { sameSiteHost } from '../../src/synchronization/synchronization.module';
import { resetEnvCache } from '../../src/config/env';

/** Moving the app from the staging copy to the live shop clears the old site's data once and keeps the team setup. */
describe('Switching website (e2e)', () => {
  let h: Harness;
  const original = process.env.WOO_BASE_URL;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    process.env.WOO_BASE_URL = original;
    resetEnvCache();
    await h.close();
  });

  it('only accepts webhooks from the connected website', () => {
    expect(sameSiteHost('https://staging.example.com/', 'https://shop.example.com')).toBe(false);
    expect(sameSiteHost('https://www.shop.example.com/', 'https://shop.example.com')).toBe(true);
    expect(sameSiteHost(undefined, 'https://shop.example.com')).toBe(true);
  });

  it('clears website data on a switch, keeps drivers, zones, users and purchase prices', async () => {
    process.env.WOO_BASE_URL = 'https://staging.example.com';
    resetEnvCache();
    await h.prisma.synchronizationCheckpoint.deleteMany({ where: { name: 'woo.source_host' } });
    expect((await handleWebsiteSwitch(h.prisma as never)).switched).toBe(false); // first run remembers the site
    await signedWebhook(h, 'order.created', wooOrder({ id: 9901 })).expect(200);
    await tick(h);
    expect(await h.prisma.orderCache.count({ where: { wcOrderId: 9901 } })).toBe(1);
    const zone = await h.prisma.deliveryZone.create({ data: { name: 'Keep me', cities: ['Ajax'], postcodePrefixes: [] } });
    await h.prisma.productCostHistory.create({ data: { wcProductId: 501, wcVariationId: 0, unitCost: '5.0000', effectiveFrom: new Date() } });
    const drivers = await h.prisma.driver.count();
    const users = await h.prisma.user.count();

    expect((await handleWebsiteSwitch(h.prisma as never)).switched).toBe(false); // same site: nothing happens
    process.env.WOO_BASE_URL = 'https://shop.example.com';
    resetEnvCache();
    const r = await handleWebsiteSwitch(h.prisma as never);
    expect(r).toEqual({ switched: true, from: 'staging.example.com', to: 'shop.example.com' });
    expect(await h.prisma.orderCache.count()).toBe(0);
    expect(await h.prisma.deliveryJob.count()).toBe(0);
    expect(await h.prisma.customerReferenceRecord.count()).toBe(0);
    expect(await h.prisma.inventoryItem.count()).toBe(0);
    expect(await h.prisma.deliveryZone.findUnique({ where: { id: zone.id } })).not.toBeNull();
    expect(await h.prisma.productCostHistory.count({ where: { wcProductId: 501 } })).toBe(1);
    expect(await h.prisma.driver.count()).toBe(drivers);
    expect(await h.prisma.user.count()).toBe(users);
    expect((await h.prisma.synchronizationJob.findMany({ where: { dedupeKey: { startsWith: 'switch:' } } })).map((j) => j.type).sort()).toEqual(['IMPORT_CUSTOMERS', 'RECONCILE_ORDERS', 'RECONCILE_PRODUCTS']);
    expect((await handleWebsiteSwitch(h.prisma as never)).switched).toBe(false); // only once
  });
});
