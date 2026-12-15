import { auth, createHarness, Harness } from './harness';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';

/** Orders taken by text message: owner picks products, stock is deducted at once; voiding puts it back. */
describe('Message orders (e2e)', () => {
  let h: Harness;
  let poolId: number;
  beforeAll(async () => {
    h = await createHarness();
    const product = await h.prisma.productCache.create({
      data: { wcProductId: 900, name: 'Blue Dream', slug: 'blue-dream', type: 'variable', status: 'publish', manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
    });
    for (const v of [{ id: 901, option: '1/4 OZ', price: '75.00' }, { id: 902, option: '1 OZ', price: '260.00' }]) {
      await h.prisma.productVariationCache.create({
        data: { wcVariationId: v.id, wcProductId: 900, productId: product.id, attributes: [{ name: 'Weight', option: v.option }], label: `Blue Dream – ${v.option}`, price: v.price, manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') },
      });
      await h.prisma.inventoryItem.create({ data: { wcProductId: 900, wcVariationId: v.id, label: `Blue Dream – ${v.option}` } });
    }
    await h.prisma.productCache.create({
      data: { wcProductId: 950, name: 'Pipe', slug: 'pipe', type: 'simple', status: 'publish', manageStock: false, stockStatus: 'instock', price: '20.00', dateModified: new Date('2026-12-01') },
    });
    await h.app.get(ProductSyncService).rebuildWeightPools();
    poolId = (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 900, wcVariationId: 0 } } })).id;
    await h.http().post(`/inventory/items/${poolId}/receive`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'rcv-ms-000001').send({ amount: 2, unit: 'oz', costPerUnit: '140' }).expect(200);
  });
  afterAll(async () => h.close());

  const body = {
    channel: 'WhatsApp',
    customerName: 'Sam',
    lines: [
      { wcProductId: 900, wcVariationId: 901, quantity: 2 },
      { wcProductId: 900, grams: 3.5, lineTotal: '40.00' },
      { wcProductId: 950, quantity: 1 },
    ],
  };

  it('deducts stock right away, once per Idempotency-Key', async () => {
    await h.http().post('/manual-sales').set(auth(h.tokens.driver)).set('Idempotency-Key', 'ms-drv-000001').send(body).expect(403);
    const r = await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'ms-adm-000001').send(body).expect(200);
    await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'ms-adm-000001').send(body).expect(200);
    expect(r.body.total).toBe('210.00'); // 2 × 75 + 40 + 20
    expect(r.body.lines.map((l: { stockUsed: string }) => l.stockUsed)).toEqual(['14 g', '3.5 g', '1 pcs']);
    const pool = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId } });
    expect(pool.onHand).toBe(560 - 140 - 35);
    const pipe = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 950, wcVariationId: 0 } } });
    expect(pipe.onHand).toBe(-1);
    expect(await h.prisma.manualSale.count()).toBe(1);
  });

  it('shows on the owner dashboard with profit; pool stock is valued per gram', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
    const d = (await h.http().get(`/dashboard?from=${today}&to=${tomorrow}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(d.messageOrders.count).toBe(1);
    expect(d.messageOrders.total).toBe('210.00');
    expect(d.attention).toBeDefined();
    // 38.5 g left at $5/g (140 per oz / 28) = 192.50; the pipe has no cost.
    expect(d.inventoryValue.value).toBe('192.50');
  });

  it('rejects a variable product without a size', async () => {
    await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'ms-adm-000002').send({ lines: [{ wcProductId: 900, quantity: 1 }] }).expect(400);
  });

  it('lists orders and voiding returns the stock once', async () => {
    const list = await h.http().get('/manual-sales').set(auth(h.tokens.admin)).expect(200);
    expect(list.body.summary.count).toBe(1);
    const id = list.body.items[0].id;
    await h.http().post(`/manual-sales/${id}/void`).set(auth(h.tokens.admin)).send({ reason: 'Customer cancelled' }).expect(200);
    await h.http().post(`/manual-sales/${id}/void`).set(auth(h.tokens.admin)).send({ reason: 'again' }).expect(200);
    const pool = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: poolId } });
    expect(pool.onHand).toBe(560);
    const after = await h.http().get('/manual-sales').set(auth(h.tokens.admin)).expect(200);
    expect(after.body.summary.count).toBe(0);
    expect(after.body.items[0].status).toBe('VOIDED');
  });

  it('searches by name, phone or number, filters by status, and fills a repeat customer from the phone', async () => {
    const order = { ...body, customerName: 'Jordan Lee', customerPhone: '+1 (416) 555-0199', address: '12 King St W, Toronto', lines: [{ wcProductId: 950, quantity: 2 }] };
    const r = (await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'ms-adm-000010').send(order).expect(200)).body;
    const get = async (qs: string) => (await h.http().get(`/manual-sales?${qs}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect((await get('q=jordan')).items.map((x: { id: number }) => x.id)).toEqual([r.id]);
    expect((await get('q=5550199')).items.map((x: { id: number }) => x.id)).toEqual([r.id]);
    expect((await get(`q=M${r.id}`)).items.map((x: { id: number }) => x.id)).toEqual([r.id]);
    expect((await get('status=VOIDED')).items.every((x: { status: string }) => x.status === 'VOIDED')).toBe(true);
    expect((await get('status=ACTIVE')).items.map((x: { id: number }) => x.id)).toEqual([r.id]);
    expect((await get('')).summary.today).toBe(1);

    const look = (await h.http().get('/manual-sales/customer-lookup?phone=4165550199').set(auth(h.tokens.admin)).expect(200)).body;
    expect(look).toMatchObject({ found: true, name: 'Jordan Lee', address: '12 King St W, Toronto', messageOrders: 1, blocked: null });
    expect(look.lastOrder.lines[0]).toMatchObject({ wcProductId: 950, quantity: 2 });
    expect((await h.http().get('/manual-sales/customer-lookup?phone=6475550000').set(auth(h.tokens.admin)).expect(200)).body.found).toBe(false);
    await h.http().get('/manual-sales/customer-lookup?phone=4165550199').set(auth(h.tokens.driver)).expect(403);
  });
});
