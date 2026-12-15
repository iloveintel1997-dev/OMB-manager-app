import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';

/**
 * Bidirectional integration against a local fake WooCommerce REST API (no real store is touched):
 * webhook re-fetch, status push with verification, private note push, incremental reconciliation,
 * product/variation sync and stock-status push with read-back verification.
 */
describe('WooCommerce REST integration (fake store)', () => {
  let h: Harness;
  let server: Server;
  const calls: { method: string; path: string; body: unknown; auth: string | undefined }[] = [];
  const orders = new Map<number, ReturnType<typeof wooOrder>>();
  const variationStock = new Map<number, string>([[601, 'instock']]);
  let failNextPut = false;

  beforeAll(async () => {
    orders.set(2001, wooOrder({ id: 2001, status: 'processing', modified: '2026-12-13T10:00:00' }));
    orders.set(2002, wooOrder({ id: 2002, status: 'on-hold', modified: '2026-12-13T11:00:00', email: 'second@example.com' }));
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
      const url = new URL(req.url!, 'http://x');
      const path = url.pathname.replace('/wp-json/wc/v3/', '');
      calls.push({ method: req.method!, path: path + url.search, body, auth: req.headers.authorization });
      const json = (code: number, v: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
      let m: RegExpMatchArray | null;
      if (req.method === 'GET' && path === 'orders') return json(200, [...orders.values()].filter((o) => o.date_modified_gmt > url.searchParams.get('modified_after')!.replace('Z', '').slice(0, 19)));
      if ((m = path.match(/^orders\/(\d+)$/))) {
        const o = orders.get(Number(m[1]));
        if (!o) return json(404, { code: 'woocommerce_rest_shop_order_invalid_id' });
        if (req.method === 'PUT') {
          if (failNextPut) { failNextPut = false; return json(503, { code: 'unavailable' }); }
          o.status = body.status;
          o.date_modified_gmt = '2026-12-13T12:00:00';
        }
        return json(200, o);
      }
      if ((m = path.match(/^orders\/(\d+)\/notes$/)) && req.method === 'POST') return json(201, { id: 555, note: body.note, customer_note: body.customer_note });
      if (req.method === 'GET' && path === 'products') return json(200, [{ id: 501, name: 'Strain A', slug: 'strain-a', type: 'variable', status: 'publish', sku: '', price: '30', regular_price: '30', manage_stock: false, stock_quantity: null, stock_status: 'instock', date_modified_gmt: '2026-12-13T09:00:00', images: [], categories: [{ id: 1, name: 'Flower' }], variations: [601] }]);
      if (path === 'products/501/variations') return json(200, [{ id: 601, sku: '', price: '30', regular_price: '30', manage_stock: false, stock_quantity: null, stock_status: variationStock.get(601), date_modified_gmt: '2026-12-13T09:00:00', attributes: [{ name: 'Weight', option: '1/4 OZ' }] }]);
      if ((m = path.match(/^products\/501\/variations\/(\d+)$/))) {
        if (req.method === 'PUT') variationStock.set(Number(m[1]), body.stock_status);
        return json(200, { id: Number(m[1]), manage_stock: false, stock_quantity: null, stock_status: variationStock.get(Number(m[1])) });
      }
      json(404, { code: 'not_found' });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    h = await createHarness({ WOO_BASE_URL: `http://127.0.0.1:${port}`, WOO_CONSUMER_KEY: 'ck_test', WOO_CONSUMER_SECRET: 'cs_test', WOO_WRITE_ENABLED: 'true', WOO_REFETCH_ON_WEBHOOK: 'true' });
  });
  afterAll(async () => {
    await h.close();
    server.close();
    for (const k of ['WOO_BASE_URL', 'WOO_CONSUMER_KEY', 'WOO_CONSUMER_SECRET', 'WOO_WRITE_ENABLED']) delete process.env[k];
    process.env.WOO_REFETCH_ON_WEBHOOK = 'false';
  });

  it('re-fetches the authoritative order instead of trusting the webhook body', async () => {
    const forged = wooOrder({ id: 2001, status: 'completed', modified: '2026-12-13T10:00:00' }); // body says completed
    await signedWebhook(h, 'order.updated', forged).expect(200);
    await tick(h);
    expect((await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } })).status).toBe('processing'); // store says processing
    expect(calls.some((c) => c.method === 'GET' && c.path === 'orders/2001' && c.auth?.startsWith('Basic '))).toBe(true);
  });

  it('pushes a status change, retries on 503, then verifies by re-reading', async () => {
    const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } });
    failNextPut = true;
    const r = await h.http().post(`/orders/${order.id}/status`).set(auth(h.tokens.manager)).set('Idempotency-Key', 'status-key-001').send({ status: 'completed' }).expect(202);
    await h.http().post(`/orders/${order.id}/status`).set(auth(h.tokens.manager)).set('Idempotency-Key', 'status-key-001').send({ status: 'completed' }).expect(202); // duplicate tap
    expect(r.body.status).toBe('RETRYING'); // tried at once, WooCommerce answered 503
    expect(await h.prisma.synchronizationJob.count({ where: { type: 'PUSH_ORDER_STATUS' } })).toBe(1);
    await tick(h);
    let job = await h.prisma.synchronizationJob.findUniqueOrThrow({ where: { id: r.body.jobId } });
    expect(job.status).toBe('FAILED');
    await h.prisma.synchronizationJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date() } }); // skip backoff wait
    await tick(h);
    job = await h.prisma.synchronizationJob.findUniqueOrThrow({ where: { id: r.body.jobId } });
    expect(job.status).toBe('DONE');
    expect((await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } })).status).toBe('completed');
    const hist = await h.prisma.orderStatusHistory.findMany({ where: { orderId: order.id } });
    expect(hist.map((x) => x.toStatus)).toEqual(['processing', 'completed']);
  });

  it('refuses payment-related statuses', async () => {
    const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } });
    await h.http().post(`/orders/${order.id}/status`).set(auth(h.tokens.manager)).set('Idempotency-Key', 'status-key-002').send({ status: 'refunded' }).expect(400);
  });

  it('search finds orders by part of the number, customer and product; customers by name', async () => {
    const byNumber = (await h.http().get('/orders?q=200').set(auth(h.tokens.manager)).expect(200)).body;
    expect(byNumber.items.map((o: { wcOrderId: number }) => o.wcOrderId)).toContain(2001);
    expect((await h.http().get('/orders?q=%23zzz-none').set(auth(h.tokens.manager)).expect(200)).body.total).toBe(0);
    const o = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 }, include: { items: true } });
    const product = o.items[0].name.slice(0, 4);
    expect((await h.http().get(`/orders?q=${encodeURIComponent(product)}`).set(auth(h.tokens.manager)).expect(200)).body.total).toBeGreaterThan(0);
    const name = (o.customerName ?? '').split(' ')[0];
    const cs = (await h.http().get(`/customers?q=${encodeURIComponent(name)}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(cs.total).toBeGreaterThan(0);
    await h.http().get('/inventory/products?q=50%25_off').set(auth(h.tokens.admin)).expect(200); // LIKE wildcards are literal
  });

  it('pushes private notes once', async () => {
    const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } });
    const n = await h.http().post(`/orders/${order.id}/notes`).set(auth(h.tokens.warehouse)).send({ body: 'Packed in bag 3', pushToWoo: true }).expect(201);
    await tick(h);
    const note = await h.prisma.orderNote.findUniqueOrThrow({ where: { id: n.body.id } });
    expect(note.wcNoteId).toBe(555);
    const noteCall = calls.find((c) => c.path === 'orders/2001/notes');
    expect((noteCall!.body as { customer_note: boolean }).customer_note).toBe(false);
  });

  it('reconciliation pulls orders missed by webhooks and syncs products', async () => {
    await h.prisma.synchronizationJob.deleteMany({ where: { type: { in: ['RECONCILE_ORDERS', 'RECONCILE_PRODUCTS'] } } }); // let this tick schedule fresh ones
    await h.prisma.synchronizationCheckpoint.upsert({ where: { name: 'orders.modified_after' }, create: { name: 'orders.modified_after', value: '2026-12-13T00:00:00.000Z' }, update: { value: '2026-12-13T00:00:00.000Z' } });
    await tick(h); // schedules the reconcile jobs
    await tick(h); // runs them
    expect(await h.prisma.orderCache.findUnique({ where: { wcOrderId: 2002 } })).not.toBeNull();
    expect(await h.prisma.productVariationCache.findUnique({ where: { wcVariationId: 601 } })).not.toBeNull();
    const cp = await h.prisma.synchronizationCheckpoint.findUniqueOrThrow({ where: { name: 'orders.modified_after' } });
    expect(cp.value >= '2026-12-13T11:00:00').toBe(true);
  });

  it('"sync orders now" re-reads recent orders at once and skips (and reports) an order that cannot be saved', async () => {
    orders.set(2003, { ...wooOrder({ id: 2003, status: 'processing', modified: '2026-12-13T11:30:00' }), line_items: 'broken' } as never);
    const r = await h.http().post('/sync/reconcile/orders').set(auth(h.tokens.admin)).send({ days: 30 }).expect(200);
    expect(r.body.failed).toBe(1);
    expect(r.body.pulled).toBeGreaterThanOrEqual(1);
    expect(r.body.errors[0].error).toContain('Order 2003');
    orders.delete(2003);
  });

  it('approved adjustment pushes stock status and verifies it on the store', async () => {
    await h.http().post('/inventory/adjustments').set(auth(h.tokens.manager)).set('Idempotency-Key', 'adj-woo-0000').send({ wcProductId: 501, wcVariationId: 601, quantityDelta: -1, reason: 'DAMAGE' }).expect(400); // on hand is negative already
    expect(await h.prisma.stockAdjustment.count({ where: { idempotencyKey: 'adj-woo-0000' } })).toBe(0);
    const r = await h.http().post('/inventory/adjustments').set(auth(h.tokens.manager)).set('Idempotency-Key', 'adj-woo-0001').send({ wcProductId: 501, wcVariationId: 601, quantityDelta: 10, reason: 'COUNT_CORRECTION', pushStockStatusToWoo: true }).expect(201);
    expect(r.body.adjustment.status).toBe('APPLIED');
    await tick(h);
    const adj = await h.prisma.stockAdjustment.findUniqueOrThrow({ where: { id: r.body.adjustment.id } });
    const item = await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 601 } });
    const expected = item.onHand > 0 ? 'instock' : 'outofstock';
    expect(variationStock.get(601)).toBe(expected);
    expect(adj.wooVerifiedValue).toBe(expected);
  });
});
