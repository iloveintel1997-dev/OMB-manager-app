import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';

/**
 * Cat (owner): "Each driver has their own inventory. Once I send them an order, will the app deduct their inventory?"
 * and "How many orders each driver completed and the total EMT and cash at end of shift".
 */
describe('Driver bags and shifts (e2e)', () => {
  let h: Harness;
  let itemId: number;
  const now = () => new Date().toISOString().slice(0, 19);
  beforeAll(async () => {
    h = await createHarness();
    await h.prisma.productCache.create({ data: { wcProductId: 1100, name: 'Vape Pen', slug: 'vape-pen', type: 'simple', status: 'publish', manageStock: false, stockStatus: 'instock', price: '40.00', dateModified: new Date('2026-12-01') } });
    itemId = (await h.prisma.inventoryItem.create({ data: { wcProductId: 1100, wcVariationId: 0, label: 'Vape Pen' } })).id;
    await h.http().post(`/inventory/items/${itemId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-cnt-000001').send({ amount: 10, unit: 'unit' }).expect(200);
  });
  afterAll(async () => h.close());

  const bag = async (driverId = h.driverIds.driver) => (await h.http().get(`/drivers/${driverId}/bag`).set(auth(h.tokens.admin)).expect(200)).body.items as { itemId: number; onHand: string; forOrders: string; free: string }[];
  const total = async () => (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } })).onHand;
  const store = async () => (await h.http().get('/inventory/products?q=Vape').set(auth(h.tokens.admin)).expect(200)).body.products[0].stocks[0];

  it('gives stock to a driver: it moves from the store to their bag, the total stays', async () => {
    await h.http().post(`/drivers/${h.driverIds.driver}/bag/load`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-load-000001').send({ lines: [{ itemId, amount: 4, unit: 'unit' }] }).expect(200);
    await h.http().post(`/drivers/${h.driverIds.driver}/bag/load`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-load-000001').send({ lines: [{ itemId, amount: 4, unit: 'unit' }] }).expect(200); // replay
    expect((await bag())[0]).toMatchObject({ itemId, onHand: '4' });
    expect(await store()).toMatchObject({ onHand: '10', withDrivers: '4', inStore: '6' });
    await h.http().post(`/drivers/${h.driverIds.driver2}/bag/load`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-load-000002').send({ lines: [{ itemId, amount: 7, unit: 'unit' }] }).expect(400);
  });

  it('an order sent to the driver shows in their bag, and delivery takes it out of the bag', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 7401, payment: 'cod', created: now(), lines: [{ id: 74011, productId: 1100, qty: 2, subtotal: '80.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7401 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    expect((await bag())[0]).toMatchObject({ onHand: '4', forOrders: '2', free: '2' });
    const send = (body: object) => h.http().post(`/driver/deliveries/${job.id}/status`).set(auth(h.tokens.driver)).send(body);
    await send({ toStatus: 'PICKED_UP', operationId: 'bag-op-000001' }).expect(200);
    await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'bag-op-000002' }).expect(200);
    await send({ toStatus: 'DELIVERED', operationId: 'bag-op-000003', idVerified: true }).expect(200);
    expect((await bag())[0]).toMatchObject({ onHand: '2', forOrders: '0' });
    expect(await total()).toBe(8);
    // The same order arriving again from the website changes nothing.
    await signedWebhook(h, 'order.updated', wooOrder({ id: 7401, payment: 'cod', created: now(), modified: now(), lines: [{ id: 74011, productId: 1100, qty: 2, subtotal: '80.00' }] })).expect(200);
    await tick(h);
    expect((await bag())[0]).toMatchObject({ onHand: '2' });
  });

  it('a phone order taken by the driver comes out of their bag; cancelling puts it back', async () => {
    const sale = (await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-ms-000001').send({ customerName: 'Pat', driverId: h.driverIds.driver, paymentMethod: 'EMT', lines: [{ wcProductId: 1100, quantity: 1 }] }).expect(200)).body;
    expect(sale).toMatchObject({ driverId: h.driverIds.driver, paymentMethod: 'EMT' });
    expect((await bag())[0]).toMatchObject({ onHand: '1' });
    const other = (await h.http().post('/manual-sales').set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-ms-000002').send({ driverId: h.driverIds.driver, paymentMethod: 'CASH', lines: [{ wcProductId: 1100, quantity: 1 }] }).expect(200)).body;
    await h.http().post(`/manual-sales/${other.id}/void`).set(auth(h.tokens.admin)).send({ reason: 'mistake' }).expect(200);
    expect((await bag())[0]).toMatchObject({ onHand: '1' });
  });

  it('shift report: orders completed, cash and EMT; the driver sees their own', async () => {
    const s = (await h.http().get(`/drivers/${h.driverIds.driver}/shift`).set(auth(h.tokens.admin)).expect(200)).body.current;
    expect(s).toMatchObject({ delivered: 2, websiteDelivered: 1, phoneDelivered: 1, cash: '90.00', emt: '40.00', failed: 0 });
    const all = (await h.http().get('/drivers/shifts').set(auth(h.tokens.manager)).expect(200)).body.items;
    expect(all.find((x: { driverId: number }) => x.driverId === h.driverIds.driver)).toMatchObject({ delivered: 2, cash: '90.00', emt: '40.00', bagItems: 1 });
    const mine = (await h.http().get('/driver/shift').set(auth(h.tokens.driver)).expect(200)).body;
    expect(mine.current).toMatchObject({ delivered: 2, cash: '90.00' });
    expect(JSON.stringify(mine)).not.toMatch(/cost|profit/i);
    await h.http().get('/drivers/shifts').set(auth(h.tokens.driver)).expect(403);
  });

  it('closing the shift records the cash handed in, returns the bag and starts a new shift', async () => {
    const closed = (await h.http().post(`/drivers/${h.driverIds.driver}/shift/close`).set(auth(h.tokens.admin)).send({ cashReceived: '85.00', returnStock: true }).expect(200)).body;
    expect(closed).toMatchObject({ delivered: 2, cash: '90.00', emt: '40.00', cashReceived: '85.00', cashDifference: '-5.00', stockReturned: true });
    expect(await bag()).toEqual([]);
    expect(await store()).toMatchObject({ withDrivers: '0', inStore: '7' });
    const after = (await h.http().get(`/drivers/${h.driverIds.driver}/shift`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(after.current.delivered).toBe(0);
    expect(after.history).toHaveLength(1);
  });

  it('counting a bag fixes the bag and the shop total', async () => {
    await h.http().post(`/drivers/${h.driverIds.driver2}/bag/load`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-load-000003').send({ lines: [{ itemId, amount: 3, unit: 'unit' }] }).expect(200);
    await h.http().post(`/drivers/${h.driverIds.driver2}/bag/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-cnt-000002').send({ itemId, amount: 2, unit: 'unit' }).expect(200);
    expect((await bag(h.driverIds.driver2))[0]).toMatchObject({ onHand: '2' });
    expect(await total()).toBe(6);
    await h.http().post(`/drivers/${h.driverIds.driver2}/bag/return`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-ret-000001').send({ lines: [{ itemId, amount: 1, unit: 'unit' }] }).expect(200);
    expect((await bag(h.driverIds.driver2))[0]).toMatchObject({ onHand: '1' });
    await h.http().post(`/drivers/${h.driverIds.driver2}/bag/return`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'bag-ret-000002').send({ lines: [{ itemId, amount: 5, unit: 'unit' }] }).expect(400);
  });
});
