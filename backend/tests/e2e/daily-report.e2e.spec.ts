import ExcelJS from 'exceljs';
import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';
import { SyncQueueService } from '../../src/synchronization/sync-queue.service';
import { todayToronto } from '../../src/reports/daily-report';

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
  afterAll(async () => h.close());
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

  it('stock template: matched by hidden key; preview, apply, and the same file never applies twice', async () => {
    const tpl = await h.http().get('/inventory/template').set(auth(h.tokens.admin)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl.body);
    const ws = wb.worksheets[0];
    ws.eachRow((row) => {
      if (row.getCell(1).value === `item:${vapeId}`) row.getCell(7).value = 5; // received 5
      if (row.getCell(1).value === `item:${poolId}`) {
        row.getCell(2).value = 'Day Kush (typo in name does not matter)';
        row.getCell(6).value = 1.5; // counted 1.5 oz
      }
    });
    ws.addRow(['', 'Something typed by hand', '', 'pcs', '', 3, '']);
    const bad = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const preview = (await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: bad }).expect(200)).body;
    expect(preview.lines).toHaveLength(2);
    expect(preview.errors).toHaveLength(1);
    await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: bad, apply: true }).expect(400);
    ws.spliceRows(ws.rowCount, 1);
    const good = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const done = (await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: good, apply: true }).expect(200)).body;
    expect(done.errors).toHaveLength(0);
    expect(await onHand(vapeId)).toBe(13);
    expect(await onHand(poolId)).toBe(420);
    await h.http().post('/inventory/template/import').set(auth(h.tokens.admin)).send({ fileBase64: good, apply: true }).expect(200);
    expect(await onHand(vapeId)).toBe(13);
  });

  it('9:15 PM reminder counts the orders still open', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 8802, payment: 'bacs', created: now(), lines: [{ id: 88021, productId: 2100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    const r = await h.app.get(SyncQueueService).remindOpenOrders(todayToronto());
    expect(r.open).toBeGreaterThanOrEqual(1);
  });

  it('app passwords need 8 characters, any characters', async () => {
    await h.http().post('/users').set(auth(h.tokens.admin)).send({ email: 'short.pw@test.local', displayName: 'Short', temporaryPassword: 'ab@12', roles: ['WAREHOUSE'] }).expect(400);
    await h.http().post('/users').set(auth(h.tokens.admin)).send({ email: 'eight.pw@test.local', displayName: 'Eight', temporaryPassword: 'ab@12345', roles: ['ADMINISTRATOR'] }).expect(201);
  });
});
