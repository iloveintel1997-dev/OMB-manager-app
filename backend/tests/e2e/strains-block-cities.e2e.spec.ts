import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';

/**
 * 1. Hybrid / Indica / Sativa are strain choices of one product, not products: one count in pieces for the product.
 * 2. A customer blocked for spam gets no driver suggestion and cannot be given to a driver until unblocked.
 * 3. A driver is added by picking website cities; orders in those cities suggest that driver.
 */
describe('Strain pools, blocked customers, driver cities (e2e)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    const product = await h.prisma.productCache.create({
      data: { wcProductId: 800, name: 'Pre Roll Box', slug: 'pre-roll-box', type: 'variable', status: 'publish', manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
    });
    for (const [id, option] of [[801, 'Hybrid'], [802, 'Indica'], [803, 'Sativa']] as const) {
      await h.prisma.productVariationCache.create({
        data: { wcVariationId: id, wcProductId: 800, productId: product.id, attributes: [{ name: 'Strain', option }], label: `Pre Roll Box – ${option}`, price: '30.00', manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
      });
      await h.prisma.inventoryItem.create({ data: { wcProductId: 800, wcVariationId: id, label: `Pre Roll Box – ${option}`, onHand: 2 } });
    }
    await h.app.get(ProductSyncService).rebuildWeightPools();
  });
  afterAll(async () => h.close());

  it('counts a strain product once: earlier per-strain counts move into it', async () => {
    const pool = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 800, wcVariationId: 0 } } });
    expect(pool.unit).toBe('UNIT');
    expect(pool.onHand).toBe(6);
    await h.app.get(ProductSyncService).rebuildWeightPools(); // idempotent
    expect((await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: pool.id } })).onHand).toBe(6);
    const p = (await h.http().get('/inventory/products?q=Pre Roll').set(auth(h.tokens.admin)).expect(200)).body.products[0];
    expect(p.kind).toBe('PIECES');
    expect(p.stocks).toHaveLength(1);
    expect(p.stocks[0]).toMatchObject({ label: 'All strains', unit: 'pcs', onHand: '6' });
    expect(p.variations.map((v: { option: string; piecesLeft: number }) => `${v.option}:${v.piecesLeft}`).sort()).toEqual(['Hybrid:6', 'Indica:6', 'Sativa:6']);
  });

  it('adds a driver by website cities, one driver many areas', async () => {
    const cities = (await h.http().get('/delivery-zones/website-cities').set(auth(h.tokens.admin)).expect(200)).body.regions;
    expect(cities.map((r: { region: string }) => r.region)).toEqual(['Greater Toronto Area', 'York Region', 'Simcoe County']); // + Markham, West Gwillimbury, Milton added in the app
    const d = (await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'City Driver', cities: ['Brampton', 'Barrie'] }).expect(201)).body;
    const after = (await h.http().get('/delivery-zones/website-cities').set(auth(h.tokens.admin)).expect(200)).body.regions;
    const find = (c: string) => after.flatMap((r: { cities: { city: string }[] }) => r.cities).find((x: { city: string }) => x.city === c);
    expect(find('Brampton').drivers).toEqual([{ id: d.id, name: 'City Driver', isPrimary: false }]);
    expect(find('Barrie').drivers).toEqual([{ id: d.id, name: 'City Driver', isPrimary: false }]);
    // Same city again reuses the zone.
    await h.http().patch(`/drivers/${d.id}`).set(auth(h.tokens.admin)).send({ cities: ['Brampton'] }).expect(200);
    expect(await h.prisma.deliveryZone.count({ where: { name: 'Brampton' } })).toBe(1);
    expect((await h.prisma.driverZone.findMany({ where: { driverId: d.id } })).length).toBe(1);

    await signedWebhook(h, 'order.created', wooOrder({ id: 8101, city: 'Brampton', postcode: 'L6P 1A1', lines: [{ id: 81011, productId: 800, variationId: 802, qty: 2, subtotal: '60.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 8101 } }, include: { suggestedDriver: true } });
    expect(job.suggestedDriver?.name).toBe('City Driver');
    const p = (await h.http().get('/inventory/products?q=Pre Roll').set(auth(h.tokens.admin)).expect(200)).body.products[0];
    expect(p.stocks[0]).toMatchObject({ onHand: '6', reserved: '2', available: '4' });
  });

  it('blocks a spamming customer: no suggestion, no assignment, flagged in orders; unblock restores', async () => {
    const order = await h.prisma.orderCache.findFirstOrThrow({ where: { wcOrderId: 8101 } });
    const customerId = order.customerRefId!;
    await h.http().post(`/customers/${customerId}/block`).set(auth(h.tokens.warehouse)).send({ reason: 'spam' }).expect(403);
    await h.http().post(`/customers/${customerId}/block`).set(auth(h.tokens.admin)).send({ reason: 'Fake orders, never answers' }).expect(200);

    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { orderId: order.id } });
    expect(job.suggestedDriverId).toBeNull();
    expect(job.suggestionReason).toContain('blocked');
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(409);
    const list = (await h.http().get('/orders?q=8101').set(auth(h.tokens.admin)).expect(200)).body.items;
    expect(list[0].customerBlocked).toBe(true);
    expect(list[0].customerPhone).toBeUndefined();
    const detail = (await h.http().get(`/orders/${order.id}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(detail.customerBlocked).toMatchObject({ customerId, reason: 'Fake orders, never answers' });
    const blocked = (await h.http().get('/customers?segment=blocked').set(auth(h.tokens.admin)).expect(200)).body.items;
    expect(blocked.map((c: { id: number }) => c.id)).toEqual([customerId]);

    await h.http().post(`/customers/${customerId}/unblock`).set(auth(h.tokens.admin)).expect(200);
    const again = await h.prisma.deliveryJob.findFirstOrThrow({ where: { orderId: order.id }, include: { suggestedDriver: true } });
    expect(again.suggestedDriver?.name).toBe('City Driver');
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
  });
});

describe('Reading delivery cities from the website page', () => {
  it('takes regions (h3) and cities (li) from the "Where We Deliver" block only', async () => {
    const { parseDeliveryCities } = await import('../../src/deliveries/website-cities');
    const html = `<h2>Menu</h2><li>Shop</li><h2 class="x">Where We Deliver Across Ontario</h2><p>intro</p>
      <h3>Greater Toronto Area</h3><ul><li><span>Toronto</span></li><li>Etobicoke</li></ul>
      <h3>Simcoe County</h3><ul><li>Barrie</li><li>Innisfil</li><li>Barrie</li></ul><h2>Business Hours</h2><li>Flowers</li>`;
    expect(parseDeliveryCities(html)).toEqual([
      { region: 'Greater Toronto Area', cities: ['Toronto', 'Etobicoke'] },
      { region: 'Simcoe County', cities: ['Barrie', 'Innisfil'] },
    ]);
    expect(parseDeliveryCities('<h2>About</h2>')).toBeNull();
  });
});
