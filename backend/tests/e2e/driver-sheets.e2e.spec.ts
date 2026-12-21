import ExcelJS from 'exceljs';
import { auth, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';
import { ProductSyncService } from '../../src/synchronization/product-sync.service';
import { googleSheetId, syncGoogleSheet } from '../../src/inventory/driver-sheet-sync';
import { buildDriverStockReport, torontoClock } from '../../src/reports/driver-stock-report';
import { setDriverSheetsEnabled } from '../../src/inventory/driver-packs';

/**
 * Paul / Cat: every driver has their own inventory, like their spreadsheets (packs per product and size). The owner
 * can see it, add and take away stock; deliveries and phone orders by that driver come off their sheet.
 * Also: orders completed and cash / EMT at the end of a shift.
 */
describe('Driver stock sheets and shifts (e2e)', () => {
  let h: Harness;
  let vapeId: number;
  let poolId: number;
  const now = () => new Date().toISOString().slice(0, 19);
  beforeAll(async () => {
    setDriverSheetsEnabled(true); // drivers' own sheets (off 2026-12-17, back on 2026-12-18)
    h = await createHarness();
    await h.prisma.productCache.create({ data: { wcProductId: 1100, name: 'Vape Pen', slug: 'vape-pen', type: 'simple', status: 'publish', manageStock: false, stockStatus: 'instock', price: '40.00', categories: ['Vape pen'], dateModified: new Date('2026-12-01') } });
    vapeId = (await h.prisma.inventoryItem.create({ data: { wcProductId: 1100, wcVariationId: 0, label: 'Vape Pen' } })).id;
    const p = await h.prisma.productCache.create({ data: { wcProductId: 1200, name: 'Tangilope', slug: 'tangilope', type: 'variable', status: 'publish', manageStock: false, stockStatus: 'instock', categories: ['Flowers'], dateModified: new Date('2026-12-01') } });
    for (const v of [{ id: 1201, option: '1/4 OZ', price: '75.00' }, { id: 1202, option: '1/2 OZ', price: '140.00' }, { id: 1203, option: '1 OZ', price: '260.00' }]) {
      await h.prisma.productVariationCache.create({ data: { wcVariationId: v.id, wcProductId: 1200, productId: p.id, attributes: [{ name: 'Weight', option: v.option }], label: `Tangilope – ${v.option}`, price: v.price, manageStock: false, stockStatus: 'instock', dateModified: new Date('2026-12-01') } });
      await h.prisma.inventoryItem.create({ data: { wcProductId: 1200, wcVariationId: v.id, label: `Tangilope – ${v.option}` } });
    }
    await h.app.get(ProductSyncService).rebuildWeightPools();
    poolId = (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 1200, wcVariationId: 0 } } })).id;
    await h.http().post(`/inventory/items/${vapeId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'sh-cnt-000001').send({ amount: 10, unit: 'unit' }).expect(200);
    await h.http().post(`/inventory/items/${poolId}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'sh-cnt-000002').send({ amount: 10, unit: 'oz' }).expect(200);
  });
  afterAll(async () => {
    setDriverSheetsEnabled(true);
    await h.close();
  });

  type Cell = { wcVariationId: number; option: string; qty: number | null; forOrders: number; onSheet: boolean; price?: string | null };
  type Sheet = { holder: { id: number }; team: { id: number }[]; totals: { packs: number }; sections: { title: string; columns: string[]; rows: { wcProductId: number; name: string; cells: Cell[] }[] }[] };
  const sheet = async (driverId = h.driverIds.driver) => (await h.http().get(`/drivers/${driverId}/inventory`).set(auth(h.tokens.admin)).expect(200)).body as Sheet;
  const cell = (s: Sheet, p: number, v: number) => s.sections.flatMap((x) => x.rows).find((r) => r.wcProductId === p)?.cells.find((c) => c.wcVariationId === v);
  const onHand = async (id: number) => (await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id } })).onHand;
  const deliver = async (jobId: number, tag: string) => {
    for (const [i, st] of ['PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED'].entries()) {
      await h.http().post(`/deliveries/${jobId}/status`).set(auth(h.tokens.admin)).send({ toStatus: st, operationId: `sh-${tag}-00000${i}`, idVerified: true }).expect((r) => expect([200, 201]).toContain(r.status));
    }
  };
  let key = 0;
  const post = (path: string, body: object) => h.http().post(path).set(auth(h.tokens.admin)).set('Idempotency-Key', `sheet-key-${String(++key).padStart(6, '0')}`).send(body);

  it('puts a product on a driver\'s sheet and adds / takes packs', async () => {
    await post(`/drivers/${h.driverIds.driver}/inventory/add`, { wcProductId: 1200, lines: [{ wcVariationId: 1201, quantity: 8 }, { wcVariationId: 1202, quantity: 3 }] }).expect(200);
    await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: 1200, wcVariationId: 1201, delta: 2 }).expect(200);
    await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: 1200, wcVariationId: 1202, delta: -1 }).expect(200);
    await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: 1200, wcVariationId: 1202, delta: -5 }).expect(400);
    const s = await sheet();
    expect(s.sections[0]).toMatchObject({ title: 'Flowers', columns: ['1 oz', '1/2 oz', '1/4 oz'] });
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 10, onSheet: true });
    expect(cell(s, 1200, 1202)).toMatchObject({ qty: 2 });
    expect(cell(s, 1200, 1203)).toMatchObject({ qty: null, onSheet: false });
    expect(s.totals.packs).toBe(12);
    // Other drivers' sheets are separate; a driver sees only their own, without costs.
    expect((await sheet(h.driverIds.driver2)).sections).toEqual([]);
    const mine = (await h.http().get('/driver/inventory').set(auth(h.tokens.driver)).expect(200)).body;
    expect(cell(mine, 1200, 1201)).toMatchObject({ qty: 10 });
    expect(JSON.stringify(mine)).not.toMatch(/cost|profit|price/i);
    await h.http().get(`/drivers/${h.driverIds.driver2}/inventory`).set(auth(h.tokens.driver)).expect(403);
    await h.http().post(`/drivers/${h.driverIds.driver}/inventory/adjust`).set(auth(h.tokens.driver)).set('Idempotency-Key', 'sheet-drv-000001').send({ wcProductId: 1200, wcVariationId: 1201, delta: 5 }).expect(403);
  });

  it('a delivery by that driver comes off their sheet, not the main stock; other products use the main stock', async () => {
    const before = await onHand(poolId);
    await signedWebhook(h, 'order.created', wooOrder({ id: 7501, payment: 'cod', created: now(), lines: [{ id: 75011, productId: 1200, variationId: 1201, qty: 2, subtotal: '150.00' }, { id: 75012, productId: 1100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7501 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 10, forOrders: 2 });
    const send = (body: object) => h.http().post(`/driver/deliveries/${job.id}/status`).set(auth(h.tokens.driver)).send(body);
    await send({ toStatus: 'PICKED_UP', operationId: 'sh-op-000001' }).expect(200);
    await send({ toStatus: 'OUT_FOR_DELIVERY', operationId: 'sh-op-000002' }).expect(200);
    await send({ toStatus: 'DELIVERED', operationId: 'sh-op-000003', idVerified: true }).expect(200);
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 8, forOrders: 0 });
    expect(await onHand(poolId)).toBe(before);
    expect(await onHand(vapeId)).toBe(9);
    // The same order arriving again from the website changes nothing.
    await signedWebhook(h, 'order.updated', wooOrder({ id: 7501, payment: 'cod', created: now(), modified: now(), lines: [{ id: 75011, productId: 1200, variationId: 1201, qty: 2, subtotal: '150.00' }, { id: 75012, productId: 1100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 8 });
    expect(await onHand(vapeId)).toBe(9);
  });

  it('a phone order taken by the driver comes off their sheet; cancelling puts it back', async () => {
    const sale = (await post('/manual-sales', { customerName: 'Pat', driverId: h.driverIds.driver, paymentMethod: 'EMT', lines: [{ wcProductId: 1200, wcVariationId: 1202, quantity: 1, unitPrice: '40.00' }] }).expect(200)).body;
    expect(sale).toMatchObject({ driverId: h.driverIds.driver, paymentMethod: 'EMT' });
    expect(cell(await sheet(), 1200, 1202)).toMatchObject({ qty: 1 });
    const other = (await post('/manual-sales', { driverId: h.driverIds.driver, paymentMethod: 'CASH', lines: [{ wcProductId: 1200, wcVariationId: 1202, quantity: 1 }] }).expect(200)).body;
    expect(cell(await sheet(), 1200, 1202)).toMatchObject({ qty: 0 });
    await h.http().post(`/manual-sales/${other.id}/void`).set(auth(h.tokens.admin)).send({ reason: 'mistake' }).expect(200);
    expect(cell(await sheet(), 1200, 1202)).toMatchObject({ qty: 1 });
  });

  it('a phone order saved for the driver waits; marking it delivered takes it off their sheet (also Other items)', async () => {
    await post(`/drivers/${h.driverIds.driver}/inventory/add`, { wcProductId: 1200, lines: [{ wcVariationId: 1203, quantity: 4 }] }).expect(200);
    const papers = await h.prisma.driverCustomLine.create({ data: { holderDriverId: h.driverIds.driver, name: 'Rolling Papers', size: 'Qty', quantity: 6 } });
    const s0 = await sheet();
    expect(cell(s0, 1200, 1203)).toMatchObject({ qty: 4, price: '260.00' });
    const pool = await onHand(poolId);
    const sale = (await post('/manual-sales', {
      driverId: h.driverIds.driver, paymentMethod: 'CASH', deliverLater: true, customerName: 'Wait',
      lines: [{ wcProductId: 1200, wcVariationId: 1203, quantity: 1 }, { wcProductId: -papers.id, wcVariationId: -papers.id, quantity: 2, lineTotal: '6.00' }],
    }).expect(200)).body;
    expect(sale).toMatchObject({ status: 'PENDING', total: '266.00' });
    // A WhatsApp text for the driver, laid out like the website orders' one (Paul, 2026-12-21).
    const msg = (await h.http().get(`/manual-sales/${sale.id}/driver-message`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(msg.driver.id).toBe(h.driverIds.driver);
    expect(msg.orderNumber).toBe(`M${sale.id}`);
    expect(msg.text).toContain(`new delivery M${sale.id} (phone order)`);
    expect(msg.text).toContain('Customer: Wait');
    expect(msg.text).toContain('- 2 x Rolling Papers');
    expect(msg.text).toContain('Payment: Collect $266.00 cash');
    await h.http().get(`/manual-sales/${sale.id}/driver-message`).set(auth(h.tokens.driver)).expect(403);
    // Nothing taken yet: reserved for the order.
    const s1 = await sheet();
    expect(cell(s1, 1200, 1203)).toMatchObject({ qty: 4, forOrders: 1 });
    expect(cell(s1, -papers.id, -papers.id)).toMatchObject({ qty: 6, forOrders: 2 });
    const done = (await h.http().post(`/manual-sales/${sale.id}/deliver`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(done.status).toBe('ACTIVE');
    expect(done.stockSummary).toContain('Rolling Papers −2 (4 left)');
    const s2 = await sheet();
    expect(cell(s2, 1200, 1203)).toMatchObject({ qty: 3, forOrders: 0 });
    expect(cell(s2, -papers.id, -papers.id)).toMatchObject({ qty: 4 });
    expect(await onHand(poolId)).toBe(pool); // not taken twice from the main stock
    // A second tap changes nothing.
    await h.http().post(`/manual-sales/${sale.id}/deliver`).set(auth(h.tokens.admin)).expect(200);
    expect(cell(await sheet(), -papers.id, -papers.id)).toMatchObject({ qty: 4 });
    // Cancelling a delivered one puts it back; a waiting one needs a driver.
    await h.http().post(`/manual-sales/${sale.id}/void`).set(auth(h.tokens.admin)).send({ reason: 'returned' }).expect(200);
    const s3 = await sheet();
    expect(cell(s3, 1200, 1203)).toMatchObject({ qty: 4 });
    expect(cell(s3, -papers.id, -papers.id)).toMatchObject({ qty: 6 });
    await post('/manual-sales', { deliverLater: true, lines: [{ wcProductId: 1100, quantity: 1 }] }).expect(400);
    // Waiting then cancelled: nothing was taken, nothing comes back.
    const w = (await post('/manual-sales', { driverId: h.driverIds.driver, deliverLater: true, lines: [{ wcProductId: -papers.id, wcVariationId: -papers.id, quantity: 1 }] }).expect(200)).body;
    await h.http().post(`/manual-sales/${w.id}/void`).set(auth(h.tokens.admin)).send({ reason: 'no' }).expect(200);
    expect(cell(await sheet(), -papers.id, -papers.id)).toMatchObject({ qty: 6 });
    await h.http().post(`/manual-sales/${w.id}/deliver`).set(auth(h.tokens.admin)).expect(400);
    await h.prisma.driverCustomLine.delete({ where: { id: papers.id } });
    await post(`/drivers/${h.driverIds.driver}/inventory/remove`, { wcProductId: 1200, wcVariationId: 1203 }).expect(200);
  });

  it('two drivers working as a pair share one sheet', async () => {
    await h.http().patch(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.admin)).send({ shareStockWith: h.driverIds.driver }).expect(200);
    const s = await sheet(h.driverIds.driver2);
    expect(s.holder.id).toBe(h.driverIds.driver);
    expect(s.team.map((t) => t.id).sort()).toEqual([h.driverIds.driver, h.driverIds.driver2].sort());
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 8 });
    await signedWebhook(h, 'order.created', wooOrder({ id: 7502, payment: 'bacs', created: now(), lines: [{ id: 75021, productId: 1200, variationId: 1201, qty: 1, subtotal: '75.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7502 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver2 }).expect(200);
    await deliver(job.id, 'pair');
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 7 });
    await h.http().patch(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.admin)).send({ shareStockWith: 0 }).expect(200);
    expect((await sheet(h.driverIds.driver2)).sections).toEqual([]);
  });

  it('two drivers can keep separate stock as a team: own sheet first, then the teammate\'s', async () => {
    await h.http().patch(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.admin)).send({ shareStockWith: h.driverIds.driver, shareMode: 'SEPARATE' }).expect(200);
    // driver2 keeps an own sheet with only the 1 oz size.
    await post(`/drivers/${h.driverIds.driver2}/inventory/add`, { wcProductId: 1200, lines: [{ wcVariationId: 1203, quantity: 4 }] }).expect(200);
    const s2 = (await sheet(h.driverIds.driver2)) as Sheet & { share: { mode: string; partners: { id: number; packs: number; holderId: number }[] } };
    expect(s2.holder.id).toBe(h.driverIds.driver2);
    expect(s2.share.mode).toBe('SEPARATE');
    expect(s2.share.partners).toEqual([expect.objectContaining({ id: h.driverIds.driver, holderId: h.driverIds.driver, packs: (await sheet()).totals.packs })]);
    expect(((await sheet()) as unknown as { share: { mode: string } }).share.mode).toBe('SEPARATE');
    const first = cell(await sheet(), 1200, 1201)!.qty!;
    await signedWebhook(h, 'order.created', wooOrder({ id: 7509, payment: 'bacs', created: now(), lines: [{ id: 75091, productId: 1200, variationId: 1201, qty: 1, subtotal: '75.00' }, { id: 75092, productId: 1200, variationId: 1203, qty: 1, subtotal: '260.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7509 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver2 }).expect(200);
    const pool = await onHand(poolId);
    await deliver(job.id, 'team');
    // 1 oz from driver2's own sheet, 1/4 oz from the teammate's sheet; nothing from the main stock.
    expect(cell(await sheet(h.driverIds.driver2), 1200, 1203)).toMatchObject({ qty: 3 });
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: first - 1 });
    expect(await onHand(poolId)).toBe(pool);
    const ov = (await h.http().get('/drivers/inventory/overview').set(auth(h.tokens.admin)).expect(200)).body as { holders: { holderId: number; group: number | null }[] };
    const groups = ov.holders.filter((x) => x.holderId === h.driverIds.driver || x.holderId === h.driverIds.driver2).map((x) => x.group);
    expect(groups).toEqual([h.driverIds.driver, h.driverIds.driver]);
    // One shared sheet is refused while driver2 still has own stock.
    await h.http().patch(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.admin)).send({ shareStockWith: h.driverIds.driver, shareMode: 'MERGED' }).expect(400);
    await post(`/drivers/${h.driverIds.driver2}/inventory/remove`, { wcProductId: 1200, wcVariationId: 1203 }).expect(200);
    await h.http().patch(`/drivers/${h.driverIds.driver2}`).set(auth(h.tokens.admin)).send({ shareStockWith: 0 }).expect(200);
    expect(((await sheet()) as unknown as { share: { mode: string } }).share.mode).toBe('NONE');
    // Put the teammate's pack back so the next tests start from the same counts.
    await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: 1200, wcVariationId: 1201, delta: 1 }).expect(200);
  });

  it('imports the driver\'s spreadsheet: preview first, then set the counts', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Josh');
    ws.addRow(['JOSH', '', '', 'WEST']);
    ws.addRow(['PRODUCT', '1 oz', '1/2 oz', '1/4 oz', '', 'PRODUCT', 'INDICA', 'SATIVA']);
    ws.addRow(['TANGELOPE', '', '5', '9 new', '', 'VAPE PEN', 3, '']);
    ws.addRow(['MYSTERY KUSH', '', 2, '', '', '', '', '']);
    ws.addRow(['BOTTOM LIST', 'BOTTOM LIST', 'BOTTOM LIST', 'BOTTOM LIST']);
    const fileBase64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const preview = (await post(`/drivers/${h.driverIds.driver}/inventory/import`, { fileBase64 }).expect(200)).body;
    expect(preview.applied).toBe(false);
    expect(preview.matched).toEqual(expect.arrayContaining([
      expect.objectContaining({ wcProductId: 1200, wcVariationId: 1202, quantity: 5, current: 1 }),
      expect.objectContaining({ wcProductId: 1200, wcVariationId: 1201, quantity: 9, current: 7 }),
      expect.objectContaining({ wcProductId: 1100, wcVariationId: 0, quantity: 3 }),
    ]));
    expect(preview.unmatched).toEqual([]);
    expect(preview.custom).toEqual([{ name: 'MYSTERY KUSH', size: '1/2 oz', quantity: 2 }]); // not a website product: still goes on the sheet
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 7 }); // preview changes nothing
    await post(`/drivers/${h.driverIds.driver}/inventory/import`, { fileBase64, apply: true }).expect(200);
    const s = await sheet();
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 9 });
    expect(cell(s, 1200, 1202)).toMatchObject({ qty: 5 });
    expect(cell(s, 1100, 0)).toMatchObject({ qty: 3 });
    // The other item shows in its own section and can be edited like any line.
    const other = s.sections.find((x) => x.title === 'Other items')!;
    const row = other.rows.find((r) => r.name === 'MYSTERY KUSH')!;
    expect(row.cells[0]).toMatchObject({ option: '1/2 oz', qty: 2, onSheet: true });
    let o = (await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: row.wcProductId, wcVariationId: row.cells[0].wcVariationId, delta: 3 }).expect(200)).body as Sheet;
    expect(o.sections.find((x) => x.title === 'Other items')!.rows[0].cells[0].qty).toBe(5);
    await post(`/drivers/${h.driverIds.driver}/inventory/adjust`, { wcProductId: row.wcProductId, wcVariationId: row.cells[0].wcVariationId, delta: -9 }).expect(400);
    o = (await post(`/drivers/${h.driverIds.driver}/inventory/set`, { wcProductId: row.wcProductId, wcVariationId: row.cells[0].wcVariationId, quantity: 7 }).expect(200)).body as Sheet;
    expect(o.sections.find((x) => x.title === 'Other items')!.rows[0].cells[0].qty).toBe(7);
    o = (await post(`/drivers/${h.driverIds.driver}/inventory/remove`, { wcProductId: row.wcProductId }).expect(200)).body as Sheet;
    expect(o.sections.find((x) => x.title === 'Other items')).toBeUndefined();
    await post(`/drivers/${h.driverIds.driver}/inventory/import`, { fileBase64: Buffer.from('not excel').toString('base64') }).expect(400);
  });

  it('removing a product from the sheet sends its orders back to the main stock', async () => {
    await post(`/drivers/${h.driverIds.driver}/inventory/remove`, { wcProductId: 1100 }).expect(200);
    expect(cell(await sheet(), 1100, 0)).toBeUndefined();
    await signedWebhook(h, 'order.created', wooOrder({ id: 7503, payment: 'cod', created: now(), lines: [{ id: 75031, productId: 1100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7503 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    await deliver(job.id, 'rmv');
    expect(await onHand(vapeId)).toBe(8);
  });

  it('shift report: orders completed, cash and EMT; closing records the cash handed in', async () => {
    const s = (await h.http().get(`/drivers/${h.driverIds.driver}/shift`).set(auth(h.tokens.admin)).expect(200)).body.current;
    expect(s).toMatchObject({ websiteDelivered: 2, phoneDelivered: 1, failed: 0 });
    const mine = (await h.http().get('/driver/shift').set(auth(h.tokens.driver)).expect(200)).body;
    expect(mine.current.delivered).toBe(s.delivered);
    expect(JSON.stringify(mine)).not.toMatch(/cost|profit/i);
    await h.http().get('/drivers/shifts').set(auth(h.tokens.driver)).expect(403);
    const closed = (await h.http().post(`/drivers/${h.driverIds.driver}/shift/close`).set(auth(h.tokens.admin)).send({ cashReceived: '100.00' }).expect(200)).body;
    expect(closed).toMatchObject({ delivered: s.delivered, cash: s.cash, emt: s.emt, cashReceived: '100.00' });
    const after = (await h.http().get(`/drivers/${h.driverIds.driver}/shift`).set(auth(h.tokens.admin)).expect(200)).body;
    expect(after.current.delivered).toBe(0);
    expect(after.history).toHaveLength(1);
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 9 }); // the sheet stays with the driver
  });

  it('dispatch board lists drivers with orders first, with order value and payment', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 7504, payment: 'bacs', created: now(), lines: [{ id: 75041, productId: 1100, qty: 1, subtotal: '40.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7504 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver2 }).expect(200);
    const items = (await h.http().get('/drivers').set(auth(h.tokens.admin)).expect(200)).body.items;
    expect(items[0].id).toBe(h.driverIds.driver2);
    expect(items[0].current[0]).toMatchObject({ payment: 'EMT', items: 1 });
    expect(Number(items[0].current[0].total)).toBeGreaterThan(0);
  });

  it('Inventory quick + / − adds or takes away stock, never below zero', async () => {
    const before = await onHand(vapeId);
    await post(`/inventory/items/${vapeId}/adjust`, { amount: 3, unit: 'unit', direction: 'add' }).expect(200);
    await post(`/inventory/items/${vapeId}/adjust`, { amount: 1, unit: 'unit', direction: 'remove' }).expect(200);
    expect(await onHand(vapeId)).toBe(before + 2);
    await post(`/inventory/items/${vapeId}/adjust`, { amount: 999, unit: 'unit', direction: 'remove' }).expect(400);
    await post(`/inventory/items/${poolId}/adjust`, { amount: 0.25, unit: 'oz', direction: 'remove' }).expect(200);
  });

  it('reads the driver\'s Google Sheet: applies it when it changed, leaves the app alone when it did not', async () => {
    const xlsx = async (quarter: string) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Josh');
      ws.addRow(['PRODUCT', '1 oz', '1/2 oz', '1/4 oz']);
      ws.addRow(['TANGILOPE', '', '', quarter]);
      ws.addRow(['ROSIN HASH 3G', '', '', '1']);
      ws.addRow(['ODD THING', '', '', '?']);
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    let file = await xlsx('6');
    let calls = 0;
    const fetcher = (async () => { calls++; return new Response(new Uint8Array(file), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } }); }) as unknown as typeof fetch;
    expect(googleSheetId('https://docs.google.com/spreadsheets/d/1_kg1SFRx7mFkXZ__ddJ4xeipDjpe1M4Uva1KUNLrftI/edit?gid=7#gid=7')).toBe('1_kg1SFRx7mFkXZ__ddJ4xeipDjpe1M4Uva1KUNLrftI');
    await post(`/drivers/${h.driverIds.driver}/inventory/google-sheet`, { url: 'https://example.com/sheet' }).expect(400);
    await h.prisma.driver.update({ where: { id: h.driverIds.driver }, data: { sheetUrl: 'https://docs.google.com/spreadsheets/d/1_kg1SFRx7mFkXZ__ddJ4xeipDjpe1M4Uva1KUNLrftI/edit' } });
    const r1 = await syncGoogleSheet(h.prisma, h.driverIds.driver, { fetcher });
    expect(r1).toMatchObject({ status: 'updated', lines: 2 });
    let s = await sheet();
    expect(s.sections.find((x) => x.title === 'Other items')!.rows).toEqual([expect.objectContaining({ name: 'ROSIN HASH 3G', total: 1 })]);
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 6 });
    expect(cell(s, 1200, 1202)).toMatchObject({ onSheet: false }); // not in the Google Sheet: comes off
    // A delivery deducts in the app; an unchanged sheet does not undo it.
    await h.prisma.driverPackMovement.create({ data: { holderDriverId: h.driverIds.driver, wcProductId: 1200, wcVariationId: 1201, type: 'SALE', quantityDelta: -1, reference: 'gs-test-sale' } });
    const rows = await h.prisma.driverPackMovement.count();
    expect(await syncGoogleSheet(h.prisma, h.driverIds.driver, { fetcher })).toMatchObject({ status: 'unchanged' });
    expect(await h.prisma.driverPackMovement.count()).toBe(rows);
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 5 });
    // The driver edits the sheet: the sheet wins.
    file = await xlsx('12');
    expect(await syncGoogleSheet(h.prisma, h.driverIds.driver, { fetcher })).toMatchObject({ status: 'updated', changed: 1 });
    s = await sheet();
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 12 });
    expect((s as unknown as { googleSheet: { error: string | null; undoAt: string | null } }).googleSheet).toMatchObject({ error: null, undoAt: expect.any(String) });
    // Read too early (the driver had not updated the sheet yet): undo puts the stock back as it was, deliveries kept.
    const undone = (await post(`/drivers/${h.driverIds.driver}/inventory/google-sheet/undo`, {}).expect(200)).body;
    expect(undone.undone).toBe(1);
    s = await sheet();
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 5, onSheet: true });
    expect(s.sections.find((x) => x.title === 'Other items')!.rows).toEqual([expect.objectContaining({ name: 'ROSIN HASH 3G', total: 1 })]);
    expect((s as unknown as { googleSheet: { undoAt: string | null } }).googleSheet.undoAt).toBeNull();
    await post(`/drivers/${h.driverIds.driver}/inventory/google-sheet/undo`, {}).expect(400);
    // The same sheet is not applied again by a Sync tap or the 30-minute read, until the driver edits it.
    const again = (await post(`/drivers/${h.driverIds.driver}/inventory/google-sheet/sync`, {}).expect(200)).body;
    expect(again.result.status).not.toBe('updated');
    expect(await syncGoogleSheet(h.prisma, h.driverIds.driver, { fetcher })).toMatchObject({ status: 'unchanged' });
    expect(cell(await sheet(), 1200, 1201)).toMatchObject({ qty: 5 });
    // Not shared: Google answers with a sign-in page; nothing changes and the reason shows.
    const privateFetch = (async () => new Response('<html>Sign in</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })) as unknown as typeof fetch;
    expect(await syncGoogleSheet(h.prisma, h.driverIds.driver, { fetcher: privateFetch, force: true })).toMatchObject({ status: 'error' });
    s = await sheet();
    expect(cell(s, 1200, 1201)).toMatchObject({ qty: 5 });
    expect((s as unknown as { googleSheet: { error: string } }).googleSheet.error).toMatch(/not shared/);
    expect(calls).toBe(4);
    await post(`/drivers/${h.driverIds.driver}/inventory/google-sheet`, { url: null }).expect(200);
    expect((await sheet() as unknown as { googleSheet: unknown }).googleSheet).toBeNull();
  });

  it('nightly stock report: one Excel per driver sheet with sold / now, and its deliveries', async () => {
    const reports = await buildDriverStockReport(h.prisma, new Date(Date.now() - 86400_000), new Date());
    const mine = reports.find((r) => r.holderId === h.driverIds.driver)!;
    expect(mine).toBeDefined();
    expect(mine.filename).toMatch(/^Stock-.+-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(mine.sold).toBeGreaterThan(0);
    expect(mine.deliveries).toBeGreaterThan(0);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(mine.file as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Stock')!;
    expect(ws.getRow(4).values).toEqual(expect.arrayContaining(['Product', 'Size', 'Start', 'Sold', 'Now', 'In open orders']));
    const tangilope = ws.getRows(5, ws.rowCount - 4)!.find((r) => r.getCell(2).value === 'Tangilope' && r.getCell(3).value === '1/4 oz')!;
    expect(Number(tangilope.getCell(8).value)).toBe(cell(await sheet(), 1200, 1201)!.qty);
    expect(wb.getWorksheet('Deliveries')!.rowCount).toBeGreaterThan(1);
    // Without email settings the run is recorded with a clear error, nothing is thrown.
    const st = (await h.http().post('/reports/driver-stock/send').set(auth(h.tokens.admin)).expect(200)).body;
    expect(st).toMatchObject({ sentTo: null, error: expect.stringMatching(/Email is not set up/) });
    expect((await h.http().get('/reports/driver-stock').set(auth(h.tokens.admin)).expect(200)).body).toMatchObject({ emailConfigured: false, to: 'omybuds999@gmail.com', time: '22:00' });
    await h.http().post('/reports/driver-stock/send').set(auth(h.tokens.driver)).expect(403);
    expect(torontoClock(new Date('2026-12-17T02:30:00Z'))).toEqual({ date: '2026-12-16', minutes: 21 * 60 + 30 });
  });

  it('a delivery made before the driver last changed their Google Sheet is already in it: nothing is taken again', async () => {
    const before = cell(await sheet(), 1200, 1201)!.qty!;
    const main = await onHand(poolId);
    await signedWebhook(h, 'order.created', wooOrder({ id: 7601, payment: 'cod', created: now(), lines: [{ id: 76011, productId: 1200, variationId: 1201, qty: 1, subtotal: '75.00' }] })).expect(200);
    await tick(h);
    const job = await h.prisma.deliveryJob.findFirstOrThrow({ where: { order: { wcOrderId: 7601 } } });
    await h.http().post(`/deliveries/${job.id}/assign`).set(auth(h.tokens.admin)).send({ driverId: h.driverIds.driver }).expect(200);
    // The driver edits their sheet (the app reads it) after delivering.
    await h.prisma.driver.update({ where: { id: h.driverIds.driver }, data: { sheetChangedAt: new Date(Date.now() + 60_000) } });
    await deliver(job.id, 'gs');
    expect(cell(await sheet(), 1200, 1201)!.qty).toBe(before);
    expect(await onHand(poolId)).toBe(main);
    await h.prisma.driver.update({ where: { id: h.driverIds.driver }, data: { sheetChangedAt: null } });
  });
});
