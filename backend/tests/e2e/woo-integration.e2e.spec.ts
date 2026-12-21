import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { emailHash } from '../../src/synchronization/order-sync.service';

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
  let putCount = 0;
  const reviewed: Record<string, unknown>[] = [
    { id: 9152, number: '9152', status: 'completed', billing: { first_name: 'Jay', last_name: 'M', email: 'jay@example.com' }, meta_data: [{ key: '_omb_rv_status', value: 'pending' }, { key: '_omb_rv_data', value: { 1: { r: 5, t: 'Very consistent', n: '2 OZ FOR 200', c: 11 } } }, { key: '_omb_rv_time', value: '1797343266' }] },
    { id: 9200, number: '9200', status: 'completed', customer_id: 9001, billing: { first_name: 'Rita', last_name: 'R', email: 'rita@example.com' }, meta_data: [{ key: '_omb_rv_status', value: 'pending' }, { key: '_omb_rv_data', value: { 3: { r: 5, t: '', n: 'Strain A' } } }, { key: '_omb_rv_time', value: '1797300000' }] },
    { id: 9300, number: '9300', status: 'completed', billing: { first_name: 'Sam', last_name: 'S', email: 'sam@example.com' }, meta_data: [{ key: '_omb_rv_status', value: 'pending' }, { key: '_omb_rv_data', value: { 4: { r: 1, t: 'spam spam', n: 'Strain A', c: 13 } } }, { key: '_omb_rv_time', value: '1797200000' }] },
    { id: 8808, number: '8808', status: 'completed', billing: { first_name: 'Colby', last_name: 'J', email: 'colby@example.com' }, meta_data: [{ key: '_omb_rv_status', value: 'approved' }, { key: '_omb_rv_data', value: { 2: { r: 4, t: 'Great deal', n: '24K Gold Shatter', c: 12 } } }, { key: '_omb_rv_time', value: '1797377528' }] },
    { id: 8700, number: '8700', status: 'completed', billing: {}, meta_data: [] },
  ];
  const websiteAwards: number[] = [];
  const reviews = new Map<number, Record<string, unknown>>([[11, { id: 11, status: 'hold' }], [13, { id: 13, status: 'hold' }], [71, { id: 71, status: 'hold', product_id: 501, product_name: 'Strain A', reviewer: 'Rita', reviewer_email: 'rita@example.com', review: '<p>Great &amp; fast</p>', rating: 5, verified: true, date_created: '2026-12-15T10:00:00' }]]);
  const customer = { id: 9001, email: 'rita@example.com', meta_data: [{ key: 'wps_wpr_points', value: '100' }, { key: 'points_details', value: { comment: [{ comment: 10, date: '2026-01-01 10:00:00' }] } }] as { key: string; value: unknown }[] };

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
      if (req.method === 'GET' && path === 'orders' && url.searchParams.get('modified_after')) return json(200, [...orders.values()].filter((o) => o.date_modified_gmt > url.searchParams.get('modified_after')!.replace('Z', '').slice(0, 19)));
      if (req.method === 'GET' && path === 'orders') return json(200, url.searchParams.get('page') && url.searchParams.get('page') !== '1' ? [] : reviewed.filter((o) => !url.searchParams.get('status') || o.status === url.searchParams.get('status')));
      const rv = (m = path.match(/^orders\/(\d+)$/)) ? reviewed.find((o) => o.id === Number(m![1])) : undefined;
      if (rv) {
        if (req.method === 'PUT') for (const x of body.meta_data ?? []) { const md = rv.meta_data as { key: string; value: unknown }[]; const i = md.findIndex((y) => y.key === x.key); if (i >= 0) md[i] = x; else md.push(x); }
        return json(200, rv);
      }
      if ((m = path.match(/^orders\/(\d+)$/))) {
        const o = orders.get(Number(m[1]));
        if (!o) return json(404, { code: 'woocommerce_rest_shop_order_invalid_id' });
        if (req.method === 'PUT') {
          if (failNextPut) { failNextPut = false; return json(503, { code: 'unavailable' }); }
          if (body.status) o.status = body.status;
          if (body.shipping) (o as unknown as Record<string, unknown>).shipping = { ...((o as unknown as Record<string, Record<string, string>>).shipping ?? {}), ...body.shipping };
          if (body.billing) (o as unknown as Record<string, unknown>).billing = { ...((o as unknown as Record<string, Record<string, string>>).billing ?? {}), ...body.billing };
          if (body.line_items) {
            const li = (o as unknown as { line_items: Record<string, unknown>[] }).line_items;
            const template = { ...li[0] };
            for (const x of body.line_items as Record<string, unknown>[]) {
              if (x.id && x.quantity === 0) li.splice(li.findIndex((y) => y.id === x.id), 1);
              else if (x.id && x.product_id) {
                // WooCommerce puts the new product on the same line and keeps its price and other meta.
                const y = li.find((z) => z.id === x.id)!;
                Object.assign(y, { product_id: x.product_id, variation_id: x.variation_id ?? 0, quantity: x.quantity ?? y.quantity, name: 'Strain A - 1/4 OZ' });
              } else if (!x.id) li.push({ ...template, ...x, total_tax: '0.00', subtotal_tax: '0.00', taxes: [], id: 7000 + li.length, name: 'Strain A - 1/4 OZ', variation_id: x.variation_id ?? 0, meta_data: [], price: Number(x.total) / Number(x.quantity) });
            }
          }
          o.date_modified_gmt = new Date(Date.UTC(2026, 11, 13, 12, 0, ++putCount)).toISOString().slice(0, 19);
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
      if (req.method === 'GET' && path === 'products/reviews') return json(200, [...reviews.values()].filter((r) => url.searchParams.get('status') === 'all' || r.status === url.searchParams.get('status')));
      if ((m = path.match(/^products\/reviews\/(\d+)$/))) {
        const r = reviews.get(Number(m[1]))!;
        if (req.method === 'PUT') {
          r.status = body.status;
          // The website's comment hook: approving a review comment approves its order review (+5 points there).
          const owner = reviewed.find((o) => Object.values(((o.meta_data as { key: string; value: unknown }[]).find((x) => x.key === '_omb_rv_data')?.value ?? {}) as Record<string, { c?: number }>).some((d) => d.c === Number(m![1])));
          const st = (owner?.meta_data as { key: string; value: unknown }[] | undefined)?.find((x) => x.key === '_omb_rv_status');
          if (body.status === 'approved' && st && st.value === 'pending') { st.value = 'approved'; websiteAwards.push(Number(owner!.id)); }
        }
        return json(200, r);
      }
      if (req.method === 'GET' && path === 'customers') return json(200, url.searchParams.get('email') === customer.email ? [customer] : []);
      if ((m = path.match(/^customers\/(\d+)$/))) {
        if (req.method === 'PUT') for (const x of body.meta_data) { const i = customer.meta_data.findIndex((y) => y.key === x.key); if (i >= 0) customer.meta_data[i] = x; else customer.meta_data.push(x); }
        return json(200, customer);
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

  it('fixes a wrong delivery address on the website and in the app', async () => {
    const o = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2002 } });
    const r = await h.http().post(`/orders/${o.id}/address`).set(auth(h.tokens.admin)).send({ address1: '12 King St W', city: 'Toronto', postcode: 'm5h 1a1', phone: '4165550000' }).expect(200);
    expect(r.body.address).toMatchObject({ address_1: '12 King St W', city: 'Toronto', postcode: 'M5H 1A1' });
    // The app offers the driver of the new zone next (and a message with the new address).
    expect(r.body).toHaveProperty('jobId');
    expect(r.body).toHaveProperty('suggestedDriver');
    expect(r.body).toHaveProperty('canReassign');
    const put = calls.filter((c) => c.method === 'PUT' && c.path === 'orders/2002').pop()!;
    expect(put.body).toMatchObject({ shipping: { address_1: '12 King St W', city: 'Toronto' }, billing: { phone: '4165550000' } });
    const notes = await h.prisma.orderNote.findMany({ where: { orderId: o.id } });
    expect(notes.some((n) => n.body.startsWith('Address changed:'))).toBe(true);
    await h.http().post(`/orders/${o.id}/address`).set(auth(h.tokens.admin)).send({ address1: 'x', city: 'T' }).expect(400);
  });

  it('swaps an item that ran out for another product, at the same price, on the website and in the app', async () => {
    const o = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2002 }, include: { items: true } });
    const line = o.items[0];
    const r = await h.http().post(`/orders/${o.id}/items/swap`).set(auth(h.tokens.admin)).send({ wcLineItemId: line.wcLineItemId, wcProductId: 501, wcVariationId: 601, quantity: 1 }).expect(200);
    expect(r.body.text).toMatch(/^Item changed: .* → Strain A - 1\/4 OZ × 1$/);
    const put = calls.filter((c) => c.method === 'PUT' && c.path === 'orders/2002').pop()!;
    expect((put.body as { line_items: unknown }).line_items).toEqual([{ id: line.wcLineItemId, product_id: 501, variation_id: 601, quantity: 1, subtotal: line.subtotal.toFixed(2), total: line.total.toFixed(2) }]);
    const items = await h.prisma.orderItemCache.findMany({ where: { orderId: o.id } });
    expect(items.find((i) => i.wcLineItemId === line.wcLineItemId)).toMatchObject({ wcProductId: 501, wcVariationId: 601 });
    expect(items.some((i) => i.wcProductId === 501 && i.wcVariationId === 601)).toBe(true);
    expect(calls.some((c) => c.method === 'POST' && c.path === 'orders/2002/notes' && String((c.body as { note?: string }).note).startsWith('Item changed:'))).toBe(true);
    // A variable product needs a size; the driver's role cannot do it.
    await h.http().post(`/orders/${o.id}/items/swap`).set(auth(h.tokens.admin)).send({ wcLineItemId: items[0].wcLineItemId, wcProductId: 501, wcVariationId: 0, quantity: 1 }).expect(400);
    await h.http().post(`/orders/${o.id}/items/swap`).set(auth(h.tokens.driver)).send({ wcLineItemId: items[0].wcLineItemId, wcProductId: 501, wcVariationId: 601, quantity: 1 }).expect(403);
  });

  it('completes every order the drivers marked delivered, and only those', async () => {
    const o = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 }, include: { deliveryJob: true } });
    // Re-open the order (an earlier test completed it) so the drivers' delivery is the only thing left.
    orders.get(2001)!.status = 'processing';
    await h.prisma.orderCache.update({ where: { id: o.id }, data: { status: 'processing' } });
    await h.prisma.deliveryJob.update({ where: { id: o.deliveryJob!.id }, data: { status: 'DELIVERED' } });
    expect((await h.http().get('/orders/attention').set(auth(h.tokens.admin)).expect(200)).body.deliveredNotCompleted).toBe(1);
    const r = await h.http().post('/orders/complete-delivered').set(auth(h.tokens.admin)).expect(200);
    expect(r.body).toMatchObject({ completed: 1, failed: 0, orders: [o.wcOrderNumber] });
    expect(orders.get(2001)!.status).toBe('completed');
    expect(orders.get(2002)!.status).not.toBe('completed');
    expect((await h.http().get('/orders/attention').set(auth(h.tokens.admin)).expect(200)).body.deliveredNotCompleted).toBe(0);
  });

  it('completes the open orders the owner ticked, delivered in the app or not', async () => {
    const o = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 2001 } });
    orders.get(2001)!.status = 'processing';
    await h.prisma.orderCache.update({ where: { id: o.id }, data: { status: 'processing' } });
    await h.prisma.deliveryJob.updateMany({ where: { orderId: o.id }, data: { status: 'ASSIGNED' } });
    expect((await h.http().get('/orders/attention').set(auth(h.tokens.admin)).expect(200)).body.openOrders).toBeGreaterThanOrEqual(1);
    const r = await h.http().post('/orders/complete-many').set(auth(h.tokens.admin)).send({ orderIds: [o.id, 999999] }).expect(200);
    expect(r.body).toMatchObject({ completed: 1, failed: 0, skipped: 1, orders: [o.wcOrderNumber] });
    expect(orders.get(2001)!.status).toBe('completed');
    await h.http().post('/orders/complete-many').set(auth(h.tokens.admin)).send({ orderIds: [] }).expect(400);
    await h.http().post('/orders/complete-many').set(auth(h.tokens.driver)).send({ orderIds: [o.id] }).expect(403);
  });

  it('shows order reviews as the website has them (approved there, +5 points); the app does not give points', async () => {
    const list = (await h.http().get('/reviews').set(auth(h.tokens.admin)).expect(200)).body;
    expect(list).toMatchObject({ pending: 3, reviewPoints: 5 });
    expect(list.manageUrl).toMatch(/wp-admin\/admin\.php\?page=omb-order-reviews$/);
    expect(list.reviews[0]).toEqual(expect.objectContaining({ orderNumber: '9152', customer: 'Jay M', status: 'pending', items: [{ product: '2 OZ FOR 200', rating: 5, text: 'Very consistent', commentId: 11 }] }));
    const all = (await h.http().get('/reviews?status=all').set(auth(h.tokens.admin)).expect(200)).body;
    expect(all.reviews.map((r: { orderNumber: string }) => r.orderNumber).sort()).toEqual(['8808', '9152', '9200', '9300']);
  });

  it('approves an order review from the app through the website (no points picked, never twice)', async () => {
    const pointsBefore = customer.meta_data.find((x) => x.key === 'wps_wpr_points')!.value;
    const r = (await h.http().post('/reviews/9152/approve').set(auth(h.tokens.admin)).expect(200)).body;
    expect(r).toMatchObject({ status: 'approved', points: 5, already: false });
    expect(reviews.get(11)!.status).toBe('approved');
    expect(websiteAwards).toEqual([9152]);
    // The website gave the points; the app wrote none itself.
    expect(customer.meta_data.find((x) => x.key === 'wps_wpr_points')!.value).toBe(pointsBefore);
    const again = (await h.http().post('/reviews/9152/approve').set(auth(h.tokens.admin)).expect(200)).body;
    expect(again).toMatchObject({ already: true, points: 0 });
    expect(websiteAwards).toEqual([9152]);
    const list = (await h.http().get('/reviews').set(auth(h.tokens.admin)).expect(200)).body;
    expect(list.pending).toBe(2);
  });

  it('approves a stars-only review (no comment) the same way the website does', async () => {
    const before = Number(customer.meta_data.find((x) => x.key === 'wps_wpr_points')!.value);
    const r = (await h.http().post('/reviews/9200/approve').set(auth(h.tokens.admin)).expect(200)).body;
    expect(r).toMatchObject({ status: 'approved', points: 5 });
    expect(Number(customer.meta_data.find((x) => x.key === 'wps_wpr_points')!.value)).toBe(before + 5);
    const log = customer.meta_data.find((x) => x.key === 'points_details')!.value as Record<string, { reason: string; order__rewards_points: number; date: string }[]>;
    expect(log.order__rewards_points.pop()).toMatchObject({ order__rewards_points: 5, reason: 'Review for order #9200' });
    expect(customer.meta_data.some((x) => x.key === '_omb_rv_paid_9200')).toBe(true);
    expect(calls.some((c) => c.method === 'POST' && c.path === 'orders/9200/notes' && /approved - 5 points/.test((c.body as { note: string }).note))).toBe(true);
    await h.http().post('/reviews/9200/approve').set(auth(h.tokens.admin)).expect(200);
    expect(Number(customer.meta_data.find((x) => x.key === 'wps_wpr_points')!.value)).toBe(before + 5);
  });

  it('rejects an order review: comments to trash, no points, cannot approve afterwards', async () => {
    const r = (await h.http().post('/reviews/9300/reject').set(auth(h.tokens.admin)).expect(200)).body;
    expect(r).toMatchObject({ status: 'rejected' });
    expect(reviews.get(13)!.status).toBe('trash');
    await h.http().post('/reviews/9300/approve').set(auth(h.tokens.admin)).expect(400);
    await h.http().post('/reviews/8808/reject').set(auth(h.tokens.admin)).expect(400);
    const list = (await h.http().get('/reviews?status=rejected').set(auth(h.tokens.admin)).expect(200)).body;
    expect(list.reviews.map((x: { orderNumber: string }) => x.orderNumber)).toEqual(['9300']);
  });

  it('deletes a customer\'s review (trash on the website), only for that customer\'s own reviews', async () => {
    const rita = await h.prisma.customerReferenceRecord.create({ data: { wcCustomerId: 9001, emailHash: 'f'.repeat(64), email: 'rita@example.com', displayName: 'Rita R' } });
    const other = await h.prisma.customerReferenceRecord.create({ data: { emailHash: 'e'.repeat(64), email: 'someone@example.com', displayName: 'Someone' } });
    await h.http().post(`/customers/${other.id}/reviews/71/delete`).set(auth(h.tokens.admin)).expect(400);
    const r = (await h.http().post(`/customers/${rita.id}/reviews/71/delete`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(r).toMatchObject({ deleted: true, rejected: false });
    expect(reviews.get(71)!.status).toBe('trash');
    await h.http().post(`/customers/${rita.id}/reviews/71/delete`).set(auth(h.tokens.driver)).expect(403);
  });

  it('filters and sorts customers', async () => {
    await h.prisma.customerReferenceRecord.updateMany({ where: { email: 'rita@example.com' }, data: { points: 1500, bonusCount: 2, orderCount: 9, totalSpent: 900, city: 'Toronto', lastOrderAt: new Date() } });
    const get = async (qs: string) => (await h.http().get(`/customers?${qs}`).set(auth(h.tokens.admin)).expect(200)).body.items.map((c: { email: string }) => c.email);
    expect(await get('minPoints=1000&bonus=yes&city=toronto')).toEqual(['rita@example.com']);
    expect(await get('bonus=no&account=no')).not.toContain('rita@example.com');
    expect(await get('minOrders=10')).not.toContain('rita@example.com');
    expect((await get('sort=points'))[0]).toBe('rita@example.com');
    expect(await get('orderedWithinDays=7&minSpent=500')).toEqual(['rita@example.com']);
    const cities = (await h.http().get('/customers/cities').set(auth(h.tokens.admin)).expect(200)).body.cities;
    expect(cities).toEqual(expect.arrayContaining([expect.objectContaining({ city: 'Toronto' })]));
  });
});
