import ExcelJS from 'exceljs';
import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';
import { SyncQueueService } from '../../src/synchronization/sync-queue.service';
import { todayToronto } from '../../src/reports/daily-report';
import { loadCatalog } from '../../src/inventory/driver-catalog';
import { setDriverSheetsEnabled } from '../../src/inventory/driver-packs';

/**
 * Paul, 2026-12-17: one main stock kept by the admin (drivers' sheets are out of the app); deliveries take from it;
 * a daily report (Excel, by email and in the app); a stock update template that matches by hidden key, never by name;
 * a 9:15 PM reminder to finish open orders; app passwords of 8+ characters.
 */
describe('One main stock and the daily report (e2e)', () => {
  let h: Harness;
  let vapeId: number;
  let poolId: number;
  const now = () => new Date().toISOString().slice(0, 19);
  beforeAll(async () => {
    setDriverSheetsEnabled(false); // these cases are about the main stock alone
    h = await createHarness();
    await h.prisma.productCache.create({ data: { wcProductId: 2100, name: 'Day Vape', slug: 'day-vape', type: 'simple', status: 'publish', manageStock: false, stockStatus: 'instock', price: '40.00', categories: ['Vape pen'], dateModified: new Date('2026-12-01') } });
    vapeId = (await h.prisma.inventoryItem.create({ data: { wcProductId: 2100, wcVariationId: 0, label: 'Day Vape' } })).id;
    const p = await h.prisma.productCache.create({ data: { wcProductId: 2200, name: 'Day Kush', slug: 'day-kush', type: 'variable', status: 'publish', manageStock: false, stockStatus: 'instock', categories: ['Flowers'], dateModified: new Date('2026-12-01') } });
    for (const v of [{ id: 2201, option: '1/4 OZ', price: '75.00' }, { id: 2202, option: '1/2 OZ', price: '140.00' }]) {
      await h.prisma.productVariationCache.create({ data: { wcVariationId: v.id, wcProductId: 2200, productId: p.id, attributes: [{ name: 'Weight', option: v.option }], label: `Day Kush – ${v.option}`, price: v.price, manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') } });
      await h.prisma.inventoryItem.create({ data: { wcProductId: 2200, wcVariationId: v.id, label: `Day Kush – ${v.option}` } });
    }
    await h.app.get(ProductSyncService).rebuildWeightPools();
    poolId = (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 2200, wcVariationId: 0 } } })).id;
    await h.http().post(`/inventory/items/${vapeId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'dr-cnt-000001').send({ amount: 10, unit: 'unit' }).expect(200);
    await h.http().post(`/inventory/items/${poolId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'dr-cnt-000002').send({ amount: 2, unit: 'oz' }).expect(200);
  });
  afterAll(async () => { setDriverSheetsEnabled(true); await h.close(); });
  const onHand = async (id: number) => (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id } })).onHand;

  it('a delivery takes from the main stock even when the driver had a sheet line', async () => {
    // An old sheet line for this driver: it no longer holds anything back.
    await h.prisma.driverPackMovement.create({ data: { holderDriverId: h.driverIds.driver, wcProductId: 2200, wcVariationId: 2201, type: 'ADD', quantityDelta: 5, reference: 'old-sheet-1' } });
    await signedWebhook(h, 'order.created', wooOrder({ id: 8801, payment: 'cod', created: now(), lines: [{ id: 88011, productId: 2200, variationId: 2201, qty: 1, subtotal: '75.00' }, { id: 88012, productId: 2100, qty: 2, subtotal: '80.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 8801 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    const send = (body: object) => h.http().post(`/driver/deliveries/${job.id}/status`).set(auth(h.tokens.driver)).send(body);
    await send({ toStatus: 'PICKED_UP', operationId: 'dr-op-000001' }).expect(200);
    await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'dr-op-000002' }).expect(200);
    await send({ toStatus: 'DELIVERED', operationId: 'dr-op-000003', idVerified: true }).expect(200);
    expect(await onHand(vapeId)).toBe(8);
    expect(await onHand(poolId)).toBe(560 - 70); // 2 oz = 56 g; a quarter = 7 g (tenths of a gram)
    // Replaying the order changes nothing.
    await signedWebhook(h, 'order.updated', wooOrder({ id: 8801, payment: 'cod', created: now(), modified: now(), lines: [{ id: 88011, productId: 2200, variationId: 2201, qty: 1, subtotal: '75.00' }, { id: 88012, productId: 2100, qty: 2, subtotal: '80.00' }] })).expect(200);
    await tick(h);
    expect(await onHand(vapeId)).toBe(8);
  });

  it('daily report: per-driver deliveries and cash, and an Excel file with 4 sheets', async () => {
    const date = todayToronto();
    const r = (await h.http().get(`/reports/daily?date=${date}`).set(auth(h.tokens.admin)).expect(200)).body;
    const me = r.drivers.find((d: { driverId: number }) => d.driverId === h.driverIds.driver);
    expect(me).toMatchObject({ delivered: 1, cash: expect.any(String) });
    expect(Number(me.cash)).toBeGreaterThan(0);
    expect(r.stock.counted).toBeGreaterThanOrEqual(2);
    await h.http().get(`/reports/daily?date=${date}`).set(auth(h.tokens.driver)).expect(403);
    const file = await h.http().get(`/reports/daily/file?date=${date}`).set(auth(h.tokens.admin)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Orders', 'Items by driver', 'Stock']);
    const stock = wb.getWorksheet('Stock')!;
    let vapeRow: (string | number)[] | null = null;
    stock.eachRow((row) => { if (row.getCell(1).value === 'Day Vape') vapeRow = row.values as (string | number)[]; });
    expect(vapeRow).not.toBeNull();
    // values are 1-based: [, product, size, unit, start, received, adjusted, delivered, end]
    expect(vapeRow![7]).toBe(2);
    expect(vapeRow![8]).toBe(8);
  });

  it('Dashboard card: the last report kept, refreshed on demand, with items and every stock line', async () => {
    await h.http().get('/reports/daily/dashboard').set(auth(h.tokens.driver)).expect(403);
    const first = (await h.http().get('/reports/daily/dashboard').set(auth(h.tokens.admin)).expect(200)).body;
    expect(first).toMatchObject({ date: todayToronto(), today: todayToronto(), time: '22:00', scheduled: false, totals: { delivered: 1 } });
    expect(first.products).toEqual(expect.arrayContaining([{ product: expect.any(String), qty: 2 }]));
    // Each driver on their own: their orders and the items they handed out.
    const mine = first.drivers.find((d: { driverId: number }) => d.driverId === h.driverIds.driver);
    expect(mine.orders).toEqual([expect.objectContaining({ ref: expect.any(String), outcome: 'Delivered', pay: 'Cash' })]);
    expect(mine.items).toHaveLength(2);
    expect(mine.orders[0]).not.toHaveProperty('driverId');
    const vape = first.stockRows.find((x: { product: string }) => x.product === 'Day Vape');
    expect(vape).toMatchObject({ delivered: 2, end: 8, unit: 'pcs' });
    const again = (await h.http().get('/reports/daily/dashboard').set(auth(h.tokens.admin)).expect(200)).body;
    expect(again.builtAt).toBe(first.builtAt); // kept, not rebuilt on every open
    const fresh = (await h.http().post('/reports/daily/refresh').set(auth(h.tokens.admin)).expect(200)).body;
    expect(fresh.builtAt >= first.builtAt).toBe(true);
    expect(fresh.stock.counted).toBeGreaterThanOrEqual(2);
  });

  const download = (path: string) => h.http().get(path).set(auth(h.tokens.admin)).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

  it('stock grid: sizes as columns; packs add up into the weight pool; preview then save', async () => {
    const g = (await h.http().get('/inventory/grid').set(auth(h.tokens.admin)).expect(200)).body;
    const flowers = g.sections.find((s: { title: string }) => s.title === 'Flowers');
    expect(flowers.columns).toEqual(['1/2 oz', '1/4 oz']);
    const kush = flowers.rows.find((r: { wcProductId: number }) => r.wcProductId === 2200);
    expect(kush).toMatchObject({ pool: 'GRAM', counted: true });
    expect(kush.cells.map((c: { column: string }) => c.column)).toEqual(flowers.columns); // every box can be written in
    // A size the website does not sell still goes into a weight pool (1 in "1 oz" = 28 g); a strain column does not.
    const odd = (await h.http().post('/inventory/grid').set(auth(h.tokens.admin)).set('Idempotency-Key', 'grid-000000').send({ mode: 'receive', entries: [{ wcProductId: 2200, column: '1 oz', qty: 1 }, { wcProductId: 2200, column: 'Hybrid', qty: 1 }] }).expect(200)).body;
    expect(odd.lines).toEqual([expect.objectContaining({ itemId: poolId, result: '2.75', detail: '1 × 1 oz' })]);
    expect(odd.errors).toHaveLength(1);
    const body = { mode: 'count', entries: [{ wcProductId: 2200, wcVariationId: 2201, qty: 4 }, { wcProductId: 2200, column: '1/2 oz', qty: 1 }] };
    const preview = (await h.http().post('/inventory/grid').set(auth(h.tokens.admin)).set('Idempotency-Key', 'grid-000001').send(body).expect(200)).body;
    expect(preview.lines).toEqual([expect.objectContaining({ itemId: poolId, size: 'All sizes', result: '1.5', unit: 'oz' })]); // 4 × 7 g + 14 g = 42 g
    expect(await onHand(poolId)).toBe(490);
    await h.http().post('/inventory/grid').set(auth(h.tokens.admin)).set('Idempotency-Key', 'grid-000002').send({ ...body, apply: true }).expect(200);
    await h.http().post('/inventory/grid').set(auth(h.tokens.admin)).set('Idempotency-Key', 'grid-000002').send({ ...body, apply: true }).expect(200);
    expect(await onHand(poolId)).toBe(420);
    await h.http().post('/inventory/grid').set(auth(h.tokens.admin)).set('Idempotency-Key', 'grid-000003').send({ mode: 'receive', entries: [{ wcProductId: 2100, wcVariationId: 0, qty: 2 }], apply: true }).expect(200);
    expect(await onHand(vapeId)).toBe(10);
  });

  it('Excel template like the drivers\' sheets: Count now and Received tabs, matched by hidden key', async () => {
    const tpl = await download('/inventory/template').expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Count now', 'Received']);
    // Tables sit in two blocks side by side; each block has its own hidden key column.
    const fill = (ws: ExcelJS.Worksheet, key: string, column: string, v: number | string) => {
      const header = new Map<number, string[]>();
      ws.eachRow((row) => {
        for (let k = 1; k <= ws.columnCount; k++) {
          if (row.getCell(k).value === 'h') header.set(k, (row.values as unknown[]).slice(k + 2).map((x) => String(x ?? '')));
          if (row.getCell(k).value === key) row.getCell(k + 2 + header.get(k)!.indexOf(column)).value = v;
        }
      });
    };
    fill(wb.getWorksheet('Count now')!, 'p:2200', '1/4 oz', 8); // 56 g
    fill(wb.getWorksheet('Received')!, 'p:2100', 'Qty', 5);
    const count = wb.getWorksheet('Count now')!;
    count.eachRow((row) => { for (let k = 1; k <= count.columnCount; k++) if (row.getCell(k).value === 'p:2200') row.getCell(k + 1).value = 'Day Kush (renamed by hand)'; });
    expect(count.columns.filter((c) => c.hidden).length).toBeGreaterThanOrEqual(1);
    count.addRow(['', 'Something typed by hand', 3]);
    const bad = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const preview = (await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: bad }).expect(200)).body;
    expect(preview.lines).toHaveLength(2);
    expect(preview.errors).toHaveLength(1);
    await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: bad, apply: true }).expect(400);
    count.spliceRows(count.rowCount, 1);
    const good = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const done = (await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: good, apply: true }).expect(200)).body;
    expect(done.errors).toHaveLength(0);
    expect(await onHand(poolId)).toBe(560);
    expect(await onHand(vapeId)).toBe(15);
    await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: good, apply: true }).expect(200);
    expect(await onHand(vapeId)).toBe(15);
  });

  it('a product sits under its main category whatever order the website lists them in', async () => {
    const mk = (id: number, categories: string[]) => h.prisma.productCache.create({ data: { wcProductId: id, name: `Gummies ${id}`, slug: `g-${id}`, type: 'simple', status: 'publish', manageStock: false, stockStatus: 'instock', categories, dateModified: new Date('2026-12-01') } });
    await mk(2301, ['Edibles', 'Gummies &amp; Candies']);
    await mk(2302, ['Gummies &amp; Candies', 'Edibles']); // like OH! 3000mg on the website
    await mk(2303, ['Hot Deals', 'Edibles']);
    const sections = (await loadCatalog(h.prisma)).filter((c) => c.wcProductId > 2300).map((c) => c.section);
    expect(sections).toEqual(['Edibles', 'Edibles', 'Edibles']);
  });

  it('9:15 PM reminder counts the orders still open', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 8802, payment: 'bacs', created: now(), lines: [{ id: 88021, productId: 2100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    const r = await h.app.get(SyncQueueService).remindOpenOrders(todayToronto());
    expect(r.open).toBeGreaterThanOrEqual(1);
  });

  it('Orders tab red dot: orders waiting for a driver', async () => {
    const a = (await h.http().get('/orders/attention').set(auth(h.tokens.admin)).expect(200)).body;
    expect(a.waitingForDriver).toBeGreaterThanOrEqual(1);
    expect(a.latestAt).toEqual(expect.any(String));
  });

  it('app passwords need 8 characters, any characters', async () => {
    await h.http().post('/users').set(auth(h.tokens.admin)).send({ email: 'short.pw@test.local', displayName: 'Short', temporaryPassword: 'ab@12', roles: ['WAREHOUSE'] }).expect(400);
    await h.http().post('/users').set(auth(h.tokens.admin)).send({ email: 'eight.pw@test.local', displayName: 'Eight', temporaryPassword: 'ab@12345', roles: ['ADMINISTRATOR'] }).expect(201);
  });
});
