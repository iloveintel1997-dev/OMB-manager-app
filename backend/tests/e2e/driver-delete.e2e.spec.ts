import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';

/** Deleting a driver: refused while carrying orders; archived if they have history; removed if not. */
describe('Delete driver (e2e)', () => {
  let h: Harness;
  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => h.close());

  it('removes a driver with no history completely', async () => {
    const d = (await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'Temp Driver', cities: ['Brampton'] }).expect(201)).body;
    const res = (await h.http().delete(`/drivers/${d.id}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(res).toEqual({ ok: true, archived: false });
    expect(await h.prisma.driver.findUnique({ where: { id: d.id } })).toBeNull();
    expect(await h.prisma.driverZone.count({ where: { driverId: d.id } })).toBe(0);
  });

  it('refuses while the driver carries a delivery, then archives once it is done', async () => {
    const d = (await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'Busy Driver', cities: ['Toronto'] }).expect(201)).body;
    await signedWebhook(h, 'order.created', wooOrder({ id: 7101, created: new Date().toISOString().slice(0, 19) })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7101 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: d.id }).expect((r) => expect([200, 201]).toContain(r.status));
    await h.http().delete(`/drivers/${d.id}`).set(auth(h.tokens.admin)).expect(409);

    await h.prisma.deliveryJob.update({ where: { id: job.id }, data: { status: 'CANCELLED' } });
    const res = (await h.http().delete(`/drivers/${d.id}`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(res.archived).toBe(true);
    expect((await h.prisma.driver.findUniqueOrThrow({ where: { id: d.id } })).employmentStatus).toBe('TERMINATED');
    const list = (await h.http().get('/drivers').set(auth(h.tokens.admin)).expect(200)).body.items;
    expect(list.some((x: { id: number }) => x.id === d.id)).toBe(false);
    await h.http().delete(`/drivers/${d.id}`).set(auth(h.tokens.admin)).expect(404);
  });

  it('managers without driver rights cannot delete', async () => {
    await h.http().delete(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.driver)).expect(403);
  });
});
