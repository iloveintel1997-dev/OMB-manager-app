import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';
import { parseWeightGrams } from '../../src/inventory/stock-units';

/**
 * A strain sold as 1/4 oz, 1/2 oz and 1 oz shares one stock in grams. The owner receives ounces with a purchase
 * price, orders reserve stock, a delivered order takes its weight, profit uses the cost per gram.
 */
describe('Weight stock pools (e2e)', () => {
  let h: Harness;
  let poolId: number;
  beforeAll(async () => {
    h = await createHarness();
    const product = await h.prisma.productCache.create({
      data: { wcProductId: 700, name: 'Pink Kush', slug: 'pink-kush', type: 'variable', status: 'publish', manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
    });
    const vars = [
      { id: 701, option: '1/4 OZ', price: '75.00' },
      { id: 702, option: '1/2 OZ', price: '140.00' },
      { id: 703, option: '1 OZ', price: '260.00' },
    ];
    for (const v of vars) {
      await h.prisma.productVariationCache.create({
        data: { wcVariationId: v.id, wcProductId: 700, productId: product.id, attributes: [{ name: 'Weight', option: v.option }], label: `Pink Kush – ${v.option}`, price: v.price, manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
      });
      await h.prisma.inventoryItem.create({ data: { wcProductId: 700, wcVariationId: v.id, label: `Pink Kush – ${v.option}` } });
    }
    await h.app.get(ProductSyncService).rebuildWeightPools();
    poolId = (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 700, wcVariationId: 0 } } })).id;
  });
  afterAll(async () => h.close());

  it('reads weights from variation names', () => {
    expect(parseWeightGrams('1/4 OZ')).toBe(7);
    expect(parseWeightGrams('1/2 Oz')).toBe(14);
    expect(parseWeightGrams('1 OZ')).toBe(28);
    expect(parseWeightGrams('3.5g')).toBe(3.5);
    expect(parseWeightGrams('7 G')).toBe(7);
    expect(parseWeightGrams('Hybrid')).toBeNull();
  });

  it('links every size to one gram pool', async () => {
    const pool = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId }, include: { members: true } });
    expect(pool.unit).toBe('GRAM');
    expect(pool.members.map((m) => Number(m.gramsPerUnit)).sort((a, b) => a - b)).toEqual([7, 14, 28]);
    // Running it again changes nothing.
    await h.app.get(ProductSyncService).rebuildWeightPools();
    expect(await h.prisma.inventoryItem.count({ where: { wcProductId: 700 } })).toBe(4);
  });

  it('owner receives 2 oz at $150/oz; drivers and warehouse cannot', async () => {
    await h.http().post(`/inventory/items/${poolId}/receive`).set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'rcv-w-000001').send({ amount: 2, unit: 'oz' }).expect(403);
    const body = { amount: 2, unit: 'oz', costPerUnit: '150' };
    await h.http().post(`/inventory/items/${poolId}/receive`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'rcv-a-000001').send(body).expect(200);
    await h.http().post(`/inventory/items/${poolId}/receive`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'rcv-a-000001').send(body).expect(200); // replay
    await h.http().post(`/inventory/items/${poolId}/receive`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'rcv-a-000002').send({ amount: 3, unit: 'unit' }).expect(400); // grams or ounces only
    const pool = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId } });
    expect(pool.onHand).toBe(560); // 56 g in 0.1 g steps
    const cost = await h.prisma.productCostHistory.findFirstOrThrow({ where: { wcProductId: 700, wcVariationId: 0 } });
    expect(Number(cost.unitCost)).toBeCloseTo(150 / 28, 4);

    const view = (await h.http().get('/inventory/products?q=Pink').set(auth(h.tokens.admin)).expect(200)).body;
    const p = view.products[0];
    expect(p.kind).toBe('WEIGHT');
    expect(p.stocks[0]).toMatchObject({ unit: 'g', onHand: '56', available: '56', onHandOz: '2.00', costPerOz: '150.00', stockValue: '300.00', counted: true });
    expect(p.variations.map((v: { piecesLeft: number }) => v.piecesLeft)).toEqual([8, 4, 2]);
    const w = (await h.http().get('/inventory/products?q=Pink').set(auth(h.tokens.warehouse)).expect(200)).body.products[0];
    expect(w.stocks[0].costPerUnit).toBeUndefined();
  });

  it('an order reserves its weight; delivery takes it from the pool and profit uses cost per gram', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 7001, lines: [{ id: 70011, productId: 700, variationId: 701, qty: 2, subtotal: '150.00' }] })).expect(200);
    await tick(h);
    let p = (await h.http().get('/inventory/products?q=Pink').set(auth(h.tokens.admin)).expect(200)).body.products[0];
    expect(p.stocks[0]).toMatchObject({ onHand: '56', reserved: '14', available: '42' });

    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7001 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    const ev = await h.prisma.deliveryEvent.findFirstOrThrow({ where: { deliveryJobId: job.id, toStatus: 'ASSIGNED' } });
    expect(ev.note).toBe('Assigned to Driver One');
    const send = (body: object) => h.http().post(`/driver/deliveries/${job.id}/status`).set(auth(h.tokens.driver)).send(body);
    await send({ toStatus: 'PICKED_UP', operationId: 'wop-000001' }).expect(200);
    await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'wop-000002' }).expect(200);
    await send({ toStatus: 'DELIVERED', operationId: 'wop-000003', idVerified: true }).expect(200);

    p = (await h.http().get('/inventory/products?q=Pink').set(auth(h.tokens.admin)).expect(200)).body.products[0];
    expect(p.stocks[0]).toMatchObject({ onHand: '42', reserved: '0', available: '42' });
    const snap = await h.prisma.orderProfitSnapshot.findUniqueOrThrow({ where: { orderId: job.orderId } });
    expect(Number(snap.cogs)).toBeCloseTo(75, 2); // 2 × 7 g × $5.357/g
    // The webhook for the same order arriving again never deducts twice.
    await signedWebhook(h, 'order.updated', wooOrder({ id: 7001, modified: '2026-12-10T16:00:00', lines: [{ id: 70011, productId: 700, variationId: 701, qty: 2, subtotal: '150.00' }] })).expect(200);
    await tick(h);
    expect((await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId } })).onHand).toBe(420);
  });

  it('a stock count sets the shelf amount', async () => {
    await h.http().post(`/inventory/items/${poolId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'cnt-a-000001').send({ amount: 40.5, unit: 'g' }).expect(200);
    expect((await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId } })).onHand).toBe(405);
  });

  it('website stock status follows the counts only when the owner turns it on and writes are enabled', async () => {
    const r = (await h.http().post('/inventory/settings').set(auth(h.tokens.admin)).send({ autoWebsiteStock: true }).expect(200)).body;
    expect(r.writeEnabled).toBe(false);
    expect(r.queued).toBe(0); // writes disabled in tests: nothing is sent to the website
    await h.http().post('/inventory/settings').set(auth(h.tokens.warehouse)).send({ autoWebsiteStock: true }).expect(403);
  });
});
