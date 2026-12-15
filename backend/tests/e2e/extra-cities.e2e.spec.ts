import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';

/** Cities the owner delivers to beyond the website list: Markham, West Gwillimbury, Milton by default; add / remove. */
describe('Extra delivery cities (e2e)', () => {
  let h: Harness;
  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => h.close());

  const list = async () => (await h.http().get('/delivery-zones/website-cities').set(auth(h.tokens.admin)).expect(200)).body.regions as { region: string; cities: { city: string; extra: boolean; zoneId: number | null }[] }[];
  const find = (regions: Awaited<ReturnType<typeof list>>, city: string) => regions.flatMap((r) => r.cities.map((c) => ({ ...c, region: r.region }))).find((c) => c.city === city);

  it('lists Markham, West Gwillimbury and Milton in their regions, each with a zone a driver can take', async () => {
    const { ensureCityZones, websiteCities } = await import('../../src/deliveries/website-cities');
    await ensureCityZones(h.prisma, (await websiteCities(h.prisma)).regions);
    const r = await list();
    expect(find(r, 'Markham')).toMatchObject({ region: 'York Region', extra: true });
    expect(find(r, 'West Gwillimbury')).toMatchObject({ region: 'Simcoe County', extra: true });
    expect(find(r, 'Milton')).toMatchObject({ region: 'Greater Toronto Area', extra: true });
    expect(find(r, 'Milton')!.zoneId).not.toBeNull();
    const d = (await h.http().post('/drivers').set(auth(h.tokens.admin)).send({ name: 'North Driver', cities: ['West Gwillimbury', 'Markham'] }).expect(201)).body;
    expect(find(await list(), 'Markham')!.zoneId).not.toBeNull();
    // An L3Z order in West Gwillimbury goes to that zone, not Bradford's (same postal area).
    await signedWebhook(h, 'order.created', wooOrder({ id: 7301, postcode: 'L3Z 2A1', city: 'West Gwillimbury', created: new Date().toISOString().slice(0, 19) })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7301 } }, include: { zone: true } });
    expect(job.zone?.name).toBe('West Gwillimbury');
    expect(job.suggestedDriverId).toBe(d.id);
  });

  it('adds and removes a city', async () => {
    await h.http().post('/delivery-zones/website-cities/extra').set(auth(h.tokens.admin)).send({ city: 'Stouffville', region: 'York Region' }).expect(201);
    expect(find(await list(), 'Stouffville')).toMatchObject({ extra: true });
    await h.http().post('/delivery-zones/website-cities/extra').set(auth(h.tokens.admin)).send({ city: 'markham', region: 'GTA' }).expect(400);
    await h.http().delete('/delivery-zones/website-cities/extra/Stouffville').set(auth(h.tokens.admin)).expect(200);
    expect(find(await list(), 'Stouffville')).toBeUndefined();
    await h.http().post('/delivery-zones/website-cities/extra').set(auth(h.tokens.driver)).send({ city: 'Ajax2', region: 'GTA' }).expect(403);
  });
});
