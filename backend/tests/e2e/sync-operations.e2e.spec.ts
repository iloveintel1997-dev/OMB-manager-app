import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { countedItem } from './harness';
import { mixAndMatchLines, wooOrder } from '../fixtures/woo';

/**
 * End-to-end: WooCommerce webhook → durable queue → cron tick → order cache, delivery job,
 * stock ledger, profit snapshot → driver workflow → inventory → financial report.
 */
describe('Synchronization, delivery, inventory and financials (e2e)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    await countedItem(h, 501, 601);
    await countedItem(h, 501, 602);
    // Product costs (append-only history): an old cost and a newer one.
    await h.http().post('/inventory/costs').set(auth(h.tokens.admin)).send({ wcProductId: 501, wcVariationId: 601, unitCost: '8.0000', effectiveFrom: '2026-01-01' }).expect(201);
    await h.http().post('/inventory/costs').set(auth(h.tokens.admin)).send({ wcProductId: 501, wcVariationId: 601, unitCost: '10.0000', effectiveFrom: '2026-12-01' }).expect(201);
    await h.http().post('/inventory/costs').set(auth(h.tokens.admin)).send({ wcProductId: 501, wcVariationId: 602, unitCost: '15.0000', effectiveFrom: '2026-12-01' }).expect(201);
  });
  afterAll(async () => h.close());

  describe('webhook endpoint', () => {
    it('rejects bad signatures and accepts the creation ping', async () => {
      await signedWebhook(h, 'order.created', wooOrder({ id: 1 }), 'wrong-secret-value-000').expect(401);
      await h.http().post('/webhooks/woocommerce').set('Content-Type', 'application/x-www-form-urlencoded').send('webhook_id=5').expect(200);
      expect(await h.prisma.webhookEvent.count()).toBe(0);
    });

    it('stores an event once even when WooCommerce retries the delivery', async () => {
      const payload = wooOrder({ id: 1001 });
      expect((await signedWebhook(h, 'order.created', payload).expect(200)).body).toEqual({ ok: true });
      expect((await signedWebhook(h, 'order.created', payload).expect(200)).body).toEqual({ ok: true, duplicate: true });
      expect(await h.prisma.webhookEvent.count()).toBe(1);
    });

    it('ignores topics it does not handle without storing them', async () => {
      expect((await signedWebhook(h, 'coupon.created', { id: 3 }).expect(200)).body.ignored).toBe(true);
    });
  });

  describe('order processing', () => {
    it('cron tick creates the order cache and a delivery job; stock is only reserved until delivery', async () => {
      const r = await tick(h);
      expect(r.webhooks.processed).toBe(1);
      const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 1001 }, include: { items: true, deliveryJob: true, paymentRecon: true } });
      expect(order.status).toBe('processing');
      expect(order.items).toHaveLength(1);
      expect(order.deliveryJob?.status).toBe('READY');
      expect(order.paymentRecon?.status).toBe('UNPAID');
      const item = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 501, wcVariationId: 601 } } });
      expect(item.onHand).toBe(0); // stock leaves the shelf only when the delivery is completed
    });

    it('replaying the same update or an older update never deducts stock twice', async () => {
      await signedWebhook(h, 'order.updated', wooOrder({ id: 1001, modified: '2026-12-10T15:00:05', status: 'processing' })).expect(200); // same as create → dedupe
      await signedWebhook(h, 'order.updated', wooOrder({ id: 1001, modified: '2026-12-10T14:00:00', status: 'on-hold' })).expect(200); // older → stale
      await tick(h);
      const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 1001 } });
      expect(order.status).toBe('processing');
      const moves = await h.prisma.inventoryMovement.findMany({ where: { reference: { startsWith: 'wc_order:1001:' } } });
      expect(moves.reduce((a, m) => a + m.quantityDelta, 0)).toBe(0);
    });

    it('a quantity edit posts only the difference', async () => {
      await signedWebhook(h, 'order.updated', wooOrder({ id: 1001, modified: '2026-12-10T16:00:00', lines: [{ id: 10011, productId: 501, variationId: 601, qty: 3, subtotal: '90.00' }] })).expect(200);
      await tick(h);
      const moves = await h.prisma.inventoryMovement.findMany({ where: { reference: { startsWith: 'wc_order:1001:' } } });
      expect(moves.reduce((a, m) => a + m.quantityDelta, 0)).toBe(0); // still only reserved
    });

    it('cancelling an order that was never delivered changes no stock and needs no restock review', async () => {
      await signedWebhook(h, 'order.created', wooOrder({ id: 1002, modified: '2026-12-11T10:00:00', lines: [{ id: 10021, productId: 501, variationId: 601, qty: 1, subtotal: '30.00' }] })).expect(200);
      await tick(h);
      const before = (await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 601 } })).onHand;
      await signedWebhook(h, 'order.updated', wooOrder({ id: 1002, status: 'cancelled', modified: '2026-12-11T11:00:00', lines: [{ id: 10021, productId: 501, variationId: 601, qty: 1, subtotal: '30.00' }] })).expect(200);
      await tick(h);
      const after = (await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 601 } })).onHand;
      expect(after).toBe(before);
      expect(await h.prisma.stockAdjustment.findUnique({ where: { idempotencyKey: 'restock:wc_order:1002:line:10021' } })).toBeNull();
      const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 1002 } } });
      expect(job.status).toBe('CANCELLED');
    });

    it('mix-and-match bundles deduct only the child items', async () => {
      await signedWebhook(h, 'order.created', wooOrder({ id: 1003, modified: '2026-12-12T10:00:00', lines: mixAndMatchLines(10031) })).expect(200);
      await tick(h);
      expect(await h.prisma.inventoryItem.count({ where: { wcProductId: 900 } })).toBe(0);
      const child = await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 602 } });
      expect(child.onHand).toBe(0); // reserved until delivered
    });

    it('invalid payloads go to DEAD with a visible error and can be retried', async () => {
      await signedWebhook(h, 'order.updated', { id: 1004, status: 'processing' }).expect(200);
      await tick(h);
      const status = (await h.http().get('/sync/status').set(auth(h.tokens.admin)).expect(200)).body;
      expect(status.webhooks.dead).toBe(1);
      expect(status.recentErrors[0].error).toMatch(/Invalid payload/);
      const failed = (await h.http().get('/sync/failed').set(auth(h.tokens.admin)).expect(200)).body;
      await h.http().post(`/sync/webhook-events/${failed.events[0].id}/retry`).set(auth(h.tokens.admin)).expect(200);
      await h.http().post(`/sync/webhook-events/${failed.events[0].id}/retry`).set(auth(h.tokens.manager)).expect(403);
    });

    it('cron endpoint requires its secret', async () => {
      await h.http().post('/internal/cron/tick').set('X-Cron-Secret', 'nope').expect(401);
    });
  });

  describe('driver workflow', () => {
    let jobId: number;
    beforeAll(async () => {
      jobId = (await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 1001 } } })).id;
    });

    it('manager assigns; payment/WooCommerce status are untouched', async () => {
      await h.http().post(`/deliveries/${jobId}/assign`).set(auth(h.tokens.manager)).send({ driverId: h.driverIds.driver }).expect(200);
      const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 1001 }, include: { paymentRecon: true } });
      expect(order.status).toBe('processing');
      expect(order.paymentRecon?.status).toBe('UNPAID');
      expect(await h.prisma.synchronizationJob.count({ where: { type: 'PUSH_ORDER_STATUS' } })).toBe(0);
    });

    it('drivers see only their own deliveries, without financial data', async () => {
      const mine = (await h.http().get('/driver/deliveries').set(auth(h.tokens.driver)).expect(200)).body.items;
      expect(mine).toHaveLength(1);
      expect(Object.keys(mine[0])).not.toEqual(expect.arrayContaining(['total', 'profitSnapshot', 'unitCost', 'customerEmail']));
      expect((await h.http().get('/driver/deliveries').set(auth(h.tokens.driver2)).expect(200)).body.items).toHaveLength(0);
      await h.http().get(`/driver/deliveries/${jobId}`).set(auth(h.tokens.driver2)).expect(404);
      await h.http().post(`/driver/deliveries/${jobId}/status`).set(auth(h.tokens.driver2)).send({ toStatus: 'PICKED_UP', operationId: 'op-other-driver-1' }).expect(403);
    });

    it('enforces the workflow, ID check, and offline replay idempotency', async () => {
      const send = (body: object) => h.http().post(`/driver/deliveries/${jobId}/status`).set(auth(h.tokens.driver)).send(body);
      await send({ toStatus: 'DELIVERED', operationId: 'op-0000001' }).expect(409);
      await send({ toStatus: 'PICKED_UP', operationId: 'op-0000002' }).expect(200);
      const replay = await send({ toStatus: 'PICKED_UP', operationId: 'op-0000002' }).expect(200);
      expect(replay.body.replayed).toBe(true);
      await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'op-0000003' }).expect(200);
      await send({ toStatus: 'DELIVERED', operationId: 'op-0000004' }).expect(400); // ID not verified
      const done = await send({ toStatus: 'DELIVERED', operationId: 'op-0000005', idVerified: true, note: 'Left with customer' }).expect(200);
      expect(done.body.delivery.status).toBe('DELIVERED');
      expect(await h.prisma.deliveryEvent.count({ where: { deliveryJobId: jobId } })).toBe(5); // READY, ASSIGNED, PICKED_UP, OUT, DELIVERED
      const hist = await h.prisma.driverDeliveryHistory.findFirstOrThrow({ where: { deliveryJobId: jobId } });
      expect(hist.outcome).toBe('DELIVERED');
      // Delivered: the 3 pieces leave the shelf now, exactly once (replay above did not deduct again).
      const item = await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 601 } });
      expect(item.onHand).toBe(-3);
    });

    it('GPS points are refused once the delivery is finished', async () => {
      await h.http().post(`/driver/deliveries/${jobId}/locations`).set(auth(h.tokens.driver)).send({ points: [{ lat: 43.65, lng: -79.38, recordedAt: new Date().toISOString() }] }).expect(409);
    });
  });

  describe('inventory', () => {
    it('warehouse adjustment needs approval; Idempotency-Key prevents duplicates; negatives are refused', async () => {
      const body = { wcProductId: 501, wcVariationId: 601, quantityDelta: 20, reason: 'OPENING_BALANCE' };
      const a = await h.http().post('/inventory/adjustments').set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'adj-key-00001').send(body).expect(201);
      expect(a.body.adjustment.status).toBe('PENDING');
      const again = await h.http().post('/inventory/adjustments').set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'adj-key-00001').send(body).expect(201);
      expect(again.body.replayed).toBe(true);
      await h.http().post('/inventory/adjustments').set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'adj-key-00001').send({ ...body, quantityDelta: 5 }).expect(409);
      await h.http().post(`/inventory/adjustments/${a.body.adjustment.id}/approve`).set(auth(h.tokens.warehouse)).expect(403);
      const approved = await h.http().post(`/inventory/adjustments/${a.body.adjustment.id}/approve`).set(auth(h.tokens.manager)).expect(200);
      expect(approved.body.status).toBe('APPLIED');
      await h.http().post(`/inventory/adjustments/${a.body.adjustment.id}/approve`).set(auth(h.tokens.manager)).expect(409);
      const item = await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 501, wcVariationId: 601 } });
      expect(item.onHand).toBe(-3 + 20); // order 1001 delivered (3); order 1002 was cancelled before delivery
      await h.http().post('/inventory/adjustments').set(auth(h.tokens.manager)).set('Idempotency-Key', 'adj-key-00002').send({ ...body, quantityDelta: -500, reason: 'DAMAGE' }).expect(400);
      const audit = await h.prisma.auditLog.count({ where: { action: { startsWith: 'inventory.adjustment' } } });
      expect(audit).toBe(2); // request + apply; the refused request never reached the ledger
    });

    it('pushing to WooCommerce is refused while writes are disabled', async () => {
      await h.http().post('/inventory/adjustments').set(auth(h.tokens.manager)).set('Idempotency-Key', 'adj-key-00003').send({ wcProductId: 501, wcVariationId: 601, quantityDelta: 1, reason: 'OTHER', pushStockStatusToWoo: true }).expect(503);
    });

    it('warehouse cannot see costs; manager can', async () => {
      const w = (await h.http().get('/inventory/items').set(auth(h.tokens.warehouse)).expect(200)).body.items[0];
      expect(w.unitCost).toBeUndefined();
      const m = (await h.http().get('/inventory/items').set(auth(h.tokens.manager)).expect(200)).body.items.find((i: { wcVariationId: number }) => i.wcVariationId === 601);
      expect(m.unitCost).toBe('10');
      expect(m.inventoryValue).toBe('170.00');
    });

    it('receiving a purchase order adds stock once and appends a new cost', async () => {
      const s = await h.http().post('/suppliers').set(auth(h.tokens.manager)).send({ name: 'Licensed Supplier Inc.' }).expect(201);
      const po = await h.http().post('/purchase-orders').set(auth(h.tokens.manager)).send({ supplierId: s.body.id, reference: 'PO-0001', items: [{ wcProductId: 502, wcVariationId: 603, quantityOrdered: 10, unitCost: '11.0000' }] }).expect(201);
      const line = po.body.items[0].id;
      await h.http().post(`/purchase-orders/${po.body.id}/receive`).set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'rcv-0000001').send({ lines: [{ itemId: line, quantity: 4 }] }).expect(200);
      await h.http().post(`/purchase-orders/${po.body.id}/receive`).set(auth(h.tokens.warehouse)).set('Idempotency-Key', 'rcv-0000001').send({ lines: [{ itemId: line, quantity: 4 }] }).expect(200);
      const item = await h.prisma.inventoryItem.findFirstOrThrow({ where: { wcProductId: 502, wcVariationId: 603 } });
      expect(item.onHand).toBe(4); // the bundle order 1003 is not delivered yet
      expect(await h.prisma.productCostHistory.count({ where: { wcProductId: 502 } })).toBe(1);
    });

    it('reconciliation reports ledger vs WooCommerce mismatches without changing anything', async () => {
      const r = await h.http().post('/inventory/reconciliation').set(auth(h.tokens.manager)).expect(200);
      expect(r.body.items).toBeGreaterThan(0);
      expect(await h.prisma.stockReconciliationLog.count({ where: { runId: r.body.runId } })).toBe(r.body.items);
    });
  });

  describe('financials', () => {
    it('freezes cost at completion; later cost changes do not rewrite history', async () => {
      await signedWebhook(h, 'order.updated', wooOrder({ id: 1001, status: 'completed', modified: '2026-12-12T18:00:00', tax: '11.70', lines: [{ id: 10011, productId: 501, variationId: 601, qty: 3, subtotal: '90.00' }] })).expect(200);
      await tick(h);
      const snap = await h.prisma.orderProfitSnapshot.findFirstOrThrow({ where: { order: { wcOrderId: 1001 } } });
      expect(snap.cogs.toString()).toBe('30');
      expect(snap.taxCollected.toString()).toBe('11.7');
      await h.http().post('/inventory/costs').set(auth(h.tokens.admin)).send({ wcProductId: 501, wcVariationId: 601, unitCost: '20.0000', effectiveFrom: '2026-12-05' }).expect(201);
      const again = await h.prisma.orderProfitSnapshot.findFirstOrThrow({ where: { order: { wcOrderId: 1001 } } });
      expect(again.cogs.toString()).toBe('30');
    });

    it('report separates tax, delivery revenue, expenses and cash; exports CSV and PDF', async () => {
      await h.http().post('/expenses').set(auth(h.tokens.manager)).send({ amount: '25.00', expenseDate: '2026-12-11', categoryCode: 'FUEL', description: 'Fuel', paymentMethod: 'card' }).expect(201);
      const voided = await h.http().post('/expenses').set(auth(h.tokens.manager)).send({ amount: '999.00', expenseDate: '2026-12-11', categoryCode: 'OTHER', description: 'Entered by mistake', paymentMethod: 'card' }).expect(201);
      await h.http().post(`/expenses/${voided.body.id}/void`).set(auth(h.tokens.manager)).send({ reason: 'duplicate' }).expect(201);
      const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 1001 } });
      await h.http().post(`/orders/${order.id}/payment`).set(auth(h.tokens.manager)).send({ receivedAmount: '111.70', receivedAt: '2026-12-12T19:00:00Z' }).expect(201);

      const r = (await h.http().get('/reports/financial?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.manager)).expect(200)).body;
      // Committed orders: 1001 (completed, 3×30 = 90, tax 11.70, cogs frozen 30) and 1003 (processing bundle 120, children: 602 cost 15, 603 cost missing at order date)
      expect(r.orders).toBe(2);
      expect(r.netProductRevenue).toBe('210.00');
      expect(r.taxCollected).toBe('11.70');
      expect(r.cogs).toBe('45.00');
      expect(r.grossProfit).toBe('165.00');
      expect(r.deliveryRevenue).toBe('20.00');
      expect(r.operatingExpenses).toBe('25.00');
      expect(r.operatingProfit).toBe('160.00');
      expect(r.cashReceived).toBe('111.70');
      expect(r.missingCostLines).toBe(1);
      expect(r.method.join(' ')).toMatch(/never counted as revenue or profit/);

      const csv = await h.http().get('/reports/financial.csv?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.manager)).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('netProductRevenue,210.00');
      const pdf = await h.http().get('/reports/financial.pdf?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.manager)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      expect((pdf.body as Buffer).subarray(0, 8).toString()).toBe('%PDF-1.4');
      await h.http().get('/reports/financial.csv?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.warehouse)).expect(403);
    });

    it('dashboard hides money from users without financial permission', async () => {
      const m = (await h.http().get('/dashboard?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.manager)).expect(200)).body;
      expect(m.financials.netProductRevenue).toBe('210.00');
      expect(m.operations.ordersTotal).toBe(3);
      await h.http().get('/dashboard?from=2026-12-10&to=2026-12-13').set(auth(h.tokens.driver)).expect(403);
    });

    it('order detail hides profit from staff without financial permission', async () => {
      const order = await h.prisma.orderCache.findUniqueOrThrow({ where: { wcOrderId: 1001 } });
      const w = (await h.http().get(`/orders/${order.id}`).set(auth(h.tokens.warehouse)).expect(200)).body;
      expect(w.profitSnapshot).toBeUndefined();
      const m = (await h.http().get(`/orders/${order.id}`).set(auth(h.tokens.manager)).expect(200)).body;
      expect(m.profitSnapshot.grossProfit).toBe('60');
    });
  });
});
