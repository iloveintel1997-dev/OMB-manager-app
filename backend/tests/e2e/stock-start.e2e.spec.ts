import { auth, countedItem, createHarness, Harness, signedWebhook, tick } from './harness';
import { wooOrder } from '../fixtures/woo';

/** Stock is tracked from the owner's first count: old or uncounted sales never push stock below zero. */
describe('Stock starts at the first count (e2e)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => h.close());

  it('completed orders of an uncounted item do not deduct; after a count they do', async () => {
    await signedWebhook(h, 'order.created', wooOrder({ id: 7701, status: 'completed', lines: [{ id: 77011, productId: 770, variationId: 0, qty: 3, subtotal: '30.00' }] })).expect(200);
    await tick(h);
    const item = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { wcProductId_wcVariationId: { wcProductId: 770, wcVariationId: 0 } } });
    expect(item.onHand).toBe(0);

    await h.http().post(`/inventory/items/${item.id}/count`).set(auth(h.tokens.admin)).set('Idempotency-Key', 'cnt-770-000001').send({ amount: 10, unit: 'unit' }).expect(200);
    // The same old order updated again later still does not deduct (it left before the count).
    await signedWebhook(h, 'order.updated', wooOrder({ id: 7701, status: 'completed', modified: '2026-12-10T16:00:00', lines: [{ id: 77011, productId: 770, variationId: 0, qty: 3, subtotal: '30.00' }] })).expect(200);
    await tick(h);
    expect((await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).onHand).toBe(10);

    await signedWebhook(h, 'order.created', wooOrder({ id: 7702, status: 'completed', modified: '2099-01-01T00:00:00', lines: [{ id: 77021, productId: 770, variationId: 0, qty: 2, subtotal: '20.00' }] })).expect(200);
    await tick(h);
    // dateCompleted in the future of the count → deducted
    expect((await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).onHand).toBe(8);
    void countedItem;
  });
});
