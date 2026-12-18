import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { countedItem } from './harness';
import { wooOrder } from '../fixtures/woo';

/**
 * New order → zone matched from the delivery address → suggested driver → admins notified →
 * admin assigns → driver notified → delivered → profit frozen, owner notified, settlement with stock.
 */
/** A website order time a few minutes ago (only orders under 6 hours old raise a "new order" alert). */
const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19);

describe('Delivery zones, driver suggestion and delivery settlement (e2e)', () => {
  let h: Harness;
  let downtown: number;
  beforeAll(async () => {
    h = await createHarness();
    await countedItem(h, 501, 601, 10);
    // Notifications are logged even without FCM (status SKIPPED) so the flow can be verified.
    await h.http().post('/inventory/costs').set(auth(h.tokens.admin)).send({ wcProductId: 501, wcVariationId: 601, unitCost: '10.0000', effectiveFrom: '2026-01-01' }).expect(201);
  });
  afterAll(async () => h.close());

  it('admin manages zones and their drivers; drivers cannot', async () => {
    await h.http().post('/delivery-zones').set(auth(h.tokens.driver)).send({ name: 'X', postcodePrefixes: ['M5V'] }).expect(403);
    await h.http().post('/delivery-zones').set(auth(h.tokens.admin)).send({ name: 'Empty' }).expect(400);
    downtown = (await h.http().post('/delivery-zones').set(auth(h.tokens.admin)).send({ name: 'Downtown', postcodePrefixes: ['m5v', 'M5H'] }).expect(201)).body.id;
    await h.http().post('/delivery-zones').set(auth(h.tokens.admin)).send({ name: 'Mississauga', cities: ['Mississauga'] }).expect(201);
    await h.http().put(`/delivery-zones/${downtown}/drivers`).set(auth(h.tokens.admin)).send({ drivers: [{ driverId: h.driverIds.driver, isPrimary: true }, { driverId: h.driverIds.driver2, isPrimary: true }] }).expect(400);
    const list = (await h.http().put(`/delivery-zones/${downtown}/drivers`).set(auth(h.tokens.admin)).send({ drivers: [{ driverId: h.driverIds.driver, isPrimary: false }, { driverId: h.driverIds.driver2, isPrimary: true }] }).expect(200)).body;
    const z = list.items.find((x: { name: string }) => x.name === 'Downtown');
    expect(z.postcodePrefixes).toEqual(['M5V', 'M5H']);
    expect(z.drivers[0]).toMatchObject({ id: h.driverIds.driver2, isPrimary: true });
    expect((await h.http().get('/delivery-zones/match?postcode=m5v%201a1').set(auth(h.tokens.manager)).expect(200)).body.zone).toBe('Downtown');
  });

  it('a new order gets the zone and suggested driver, and admins are told', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 3001, postcode: 'M5V 2T6', created: recent(10) })).expect(200);
    await signedWebhook(h, 'order.created', wooOrder({ id: 3002, postcode: 'L4Z 9Z9', city: 'Mississauga', created: recent(5) })).expect(200);
    await signedWebhook(h, 'order.created', wooOrder({ id: 3003, postcode: 'V8W 1A1', city: 'Victoria', created: recent(1) })).expect(200);
    await tick(h);

    const j1 = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3001 } }, include: { zone: true } });
    expect(j1.zone?.name).toBe('Downtown');
    expect(j1.suggestedDriverId).toBe(h.driverIds.driver2); // primary driver
    expect(j1.driverId).toBeNull(); // a suggestion only
    const j2 = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3002 } }, include: { zone: true } });
    expect(j2.zone?.name).toBe('Mississauga');
    expect(j2.suggestedDriverId).toBeNull();
    const j3 = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3003 } } });
    expect(j3.zoneId).toBeNull();

    const logs = await h.prisma.notificationLog.findMany({ where: { eventType: 'order.new' } });
    const titles = [...new Set(logs.map((l) => l.title))];
    // Title: order value first ("$60.00 · New order #3001"); zone and suggested driver go in the text below it.
    for (const n of [3001, 3002, 3003]) expect(titles.some((t) => new RegExp(`\\$\\d[\\d,]*\\.\\d{2} . New order #${n}$`).test(t ?? ''))).toBe(true);
    // Admin and manager each get it; drivers do not.
    const driverUsers = (await h.prisma.driver.findMany()).map((d) => d.userId);
    expect(logs.some((l) => driverUsers.includes(l.userId))).toBe(false);

    // Staff see the suggestion on the board and in the order detail.
    const board = (await h.http().get('/deliveries?status=READY').set(auth(h.tokens.manager)).expect(200)).body.items;
    expect(board.find((d: { id: number }) => d.id === j1.id).suggestedDriver.name).toBe('Driver Two');
    const detail = (await h.http().get(`/orders/${j1.orderId}`).set(auth(h.tokens.manager)).expect(200)).body;
    expect(detail.deliveryJob.zone.name).toBe('Downtown');
  });

  it('a zone that names a known city covers all of its postal areas (Mississauga L5B without typing prefixes)', async () => {
    const { matchZone } = await import('../../src/deliveries/zones');
    const zones = [{ id: 1, name: 'West', postcodePrefixes: [], cities: ['mississauga'], isActive: true }, { id: 2, name: 'Brampton', postcodePrefixes: [], cities: [], isActive: true }];
    expect(matchZone(zones, { postcode: 'L5B 2C9', city: 'Somewhere' })?.zone.name).toBe('West');
    expect(matchZone(zones, { postcode: 'L6Y 1A1', city: '' })?.zone.name).toBe('Brampton'); // zone name is a known city
    expect(matchZone(zones, { postcode: 'K1A 0B1', city: 'Ottawa' })).toBeNull();
    expect((await h.http().get('/delivery-zones/presets').set(auth(h.tokens.manager)).expect(200)).body.items.find((c: { city: string }) => c.city === 'Mississauga').postcodePrefixes).toContain('L5B');
  });

  it('admin adds a driver with only a name and zones (no email or app login); waiting orders get them suggested', async () => {
    const zones = (await h.http().get('/delivery-zones').set(auth(h.tokens.admin)).expect(200)).body.items;
    const miss = zones.find((z: { name: string }) => z.name === 'Mississauga').id;
    await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'Bad Zone', zoneIds: [999999] }).expect(400);
    const d = (await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'Minh West', zoneIds: [miss] }).expect(201)).body;
    expect(d.userId).toBeNull();
    const j2 = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3002 } } });
    expect(j2.suggestedDriverId).toBe(d.id);
    const listed = (await h.http().get('/drivers').set(auth(h.tokens.admin)).expect(200)).body.items.find((x: { id: number }) => x.id === d.id);
    expect(listed.zones).toEqual([{ id: miss, name: 'Mississauga', isPrimary: false }]);
    // Changing zones replaces them; an empty list removes the driver from every zone.
    await h.http().patch(`/drivers/${d.id}`).set(auth(h.tokens.admin)).send({ zoneIds: [downtown, miss] }).expect(200);
    expect(await h.prisma.driverZone.count({ where: { driverId: d.id } })).toBe(2);
    await h.http().patch(`/drivers/${d.id}`).set(auth(h.tokens.admin)).send({ zoneIds: [] }).expect(200);
    expect(await h.prisma.driverZone.count({ where: { driverId: d.id } })).toBe(0);
    expect((await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3002 } } })).suggestedDriverId).toBeNull();
  });

  it('changing zone drivers re-suggests waiting deliveries', async () => {
    const mis = (await h.http().get('/delivery-zones').set(auth(h.tokens.admin)).expect(200)).body.items.find((z: { name: string }) => z.name === 'Mississauga');
    await h.http().put(`/delivery-zones/${mis.id}/drivers`).set(auth(h.tokens.admin)).send({ drivers: [{ driverId: h.driverIds.driver }] }).expect(200);
    const j2 = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3002 } } });
    expect(j2.suggestedDriverId).toBe(h.driverIds.driver);
  });

  it('assigning notifies the driver; delivery freezes profit, notifies the owner and shows stock', async () => {
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 3001 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: job.suggestedDriverId }).expect(200);
    const driver2User = (await h.prisma.driver.findUniqueOrThrow({ where: { id: h.driverIds.driver2 } })).userId!;
    const assigned = await h.prisma.notificationLog.findFirstOrThrow({ where: { eventType: 'delivery.assigned', userId: driver2User } });
    expect(assigned.title).toBe('New delivery #3001 assigned to you');

    // Paul: after assigning, a message with the order details to send the driver by WhatsApp / SMS (editable in the app).
    const msg = (await h.http().get(`/deliveries/${job.id}/driver-message`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(msg.driver).toMatchObject({ id: h.driverIds.driver2, name: 'Driver Two' });
    expect(msg.text).toContain('Hi Driver Two, new delivery #3001');
    expect(msg.text).toMatch(/Address: .*M5V 2T6/);
    expect(msg.text).toMatch(/Items:\n- \d+ x /);
    expect(msg.text).toMatch(/Payment: /);
    expect(msg.text).not.toMatch(/cost|profit/i);
    // And the optional message for the customer (Paul, 2026-12-18).
    expect(msg.customer).toHaveProperty('phone');
    expect(msg.customerText).toMatch(/^Eta 1-2 hours\. Driver will message you 15m before arriving/);
    await h.http().get(`/deliveries/${job.id}/driver-message`).set(auth(h.tokens.driver2)).expect(403);

    const send = (body: object) => h.http().post(`/driver/deliveries/${job.id}/status`).set(auth(h.tokens.driver2)).send(body);
    await send({ toStatus: 'PICKED_UP', operationId: 'zop-000001' }).expect(200);
    await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'zop-000002' }).expect(200);
    expect(await h.prisma.orderProfitSnapshot.count({ where: { orderId: job.orderId } })).toBe(0);
    await send({ toStatus: 'DELIVERED', operationId: 'zop-000003', idVerified: true }).expect(200);

    const snap = await h.prisma.orderProfitSnapshot.findUniqueOrThrow({ where: { orderId: job.orderId } });
    expect(snap.netProductRevenue.toString()).toBe('60');
    expect(snap.cogs.toString()).toBe('20');
    expect(snap.grossProfit.toString()).toBe('40');

    const owner = await h.prisma.notificationLog.findMany({ where: { eventType: 'delivery.completed' } });
    expect(owner.map((n) => n.title)).toEqual(['✅ #3001 delivered by Driver Two · stock updated']); // administrator only
    expect(owner[0].title).not.toMatch(/\$|\d+\.\d{2}/); // no amounts on the lock screen

    // Drivers cannot read the settlement; the owner can.
    await h.http().get(`/deliveries/${job.id}/settlement`).set(auth(h.tokens.driver2)).expect(403);
    await h.http().post(`/drivers/${h.driverIds.driver2}/compensation`).set(auth(h.tokens.admin)).send({ type: 'PER_DELIVERY', amount: '8.00', periodDate: '2026-12-15', deliveryJobId: job.id }).expect(201);
    const s = (await h.http().get(`/deliveries/${job.id}/settlement`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(s.profit).toMatchObject({ netProductRevenue: '60', cogs: '20', grossProfit: '40', deliveryRevenue: '10', driverCost: '8.00', contribution: '42.00', missingCostLines: 0 });
    expect(s.zone).toBe('Downtown');
    expect(s.stock).toEqual([{ name: expect.any(String), quantitySold: 2, onHandNow: 8, unit: 'pcs', alert: null }]); // only the delivered order (2) left the shelf; the other 2 orders are reserved

    const list = (await h.http().get('/deliveries/settlements').set(auth(h.tokens.admin)).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ orderNumber: '3001', grossProfit: '40', driver: 'Driver Two' });

    // WooCommerce later marking the order completed keeps the frozen figures.
    await signedWebhook(h, 'order.updated', wooOrder({ id: 3001, status: 'completed', postcode: 'M5V 2T6', created: '2026-12-15T15:00:00', modified: '2026-12-15T18:00:00' })).expect(200);
    await tick(h);
    expect(await h.prisma.orderProfitSnapshot.count({ where: { orderId: job.orderId } })).toBe(1);
  });
});
