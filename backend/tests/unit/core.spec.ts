import { computeWooSignature, isWooPing, verifyWooSignature } from '../../src/woocommerce/woo-signature';
import { costTimesQty, fromCents, toCents } from '../../src/common/money';
import { normalizeOrder } from '../../src/woocommerce/order-mapper';
import { wooOrderSchema } from '../../src/woocommerce/woo-schemas';
import { calculateOrderProfit, periodProfit } from '../../src/financials/profit-calculator';
import { canTransition } from '../../src/deliveries/delivery-state';
import { backoffMs } from '../../src/synchronization/sync-queue.service';
import { renderTextPdf, toCsv } from '../../src/reports/pdf';
import { loadEnv } from '../../src/config/env';
import { mixAndMatchLines, wooOrder } from '../fixtures/woo';

describe('webhook signature', () => {
  const body = Buffer.from(JSON.stringify({ id: 1, status: 'processing' }));
  it('accepts a correct HMAC-SHA256 base64 signature', () => {
    expect(verifyWooSignature(body, computeWooSignature(body, 's3cret-value'), 's3cret-value')).toBe(true);
  });
  it('rejects wrong secret, tampered body and missing header', () => {
    const sig = computeWooSignature(body, 's3cret-value');
    expect(verifyWooSignature(body, sig, 'other-secret')).toBe(false);
    expect(verifyWooSignature(Buffer.from(body.toString().replace('1', '2')), sig, 's3cret-value')).toBe(false);
    expect(verifyWooSignature(body, undefined, 's3cret-value')).toBe(false);
  });
  it('recognises the unsigned creation ping only', () => {
    expect(isWooPing(Buffer.from('webhook_id=12'), 'application/x-www-form-urlencoded')).toBe(true);
    expect(isWooPing(Buffer.from('webhook_id=12'), 'application/json')).toBe(false);
    expect(isWooPing(Buffer.from('webhook_id=12&x=1'), 'application/x-www-form-urlencoded')).toBe(false);
  });
});

describe('money', () => {
  it('converts without float drift', () => {
    expect(toCents('0.10') + toCents('0.20')).toBe(30);
    expect(fromCents(-1234)).toBe('-12.34');
    expect(costTimesQty('3.3333', 3)).toBe(1000);
    expect(costTimesQty('12.5', 4)).toBe(5000);
    expect(() => toCents('abc')).toThrow();
  });
});

describe('order normalisation', () => {
  it('uses billing as delivery address and keeps GMT dates', () => {
    const n = normalizeOrder(wooOrderSchema.parse(wooOrder({ id: 5 })));
    expect(n.deliveryAddress.city).toBe('Toronto');
    expect(n.dateCreated.toISOString()).toBe('2026-12-10T15:00:00.000Z');
    expect(n.subtotal).toBe(6000);
    expect(n.shippingTotal).toBe(1000);
  });

  it('treats mix-and-match containers as non-stock and links children', () => {
    const n = normalizeOrder(wooOrderSchema.parse(wooOrder({ id: 6, lines: mixAndMatchLines(61) })));
    const container = n.lines.find((l) => l.wcLineItemId === 61)!;
    const child = n.lines.find((l) => l.wcLineItemId === 62)!;
    expect(container.isBundleContainer).toBe(true);
    expect(container.isStockLine).toBe(false);
    expect(child.parentLineItemId).toBe(61);
    expect(child.isStockLine).toBe(true);
    expect(n.subtotal).toBe(12000); // no double counting
  });

  it('rejects malformed payloads', () => {
    expect(wooOrderSchema.safeParse({ id: 'x' }).success).toBe(false);
  });
});

describe('profit calculation', () => {
  const lookup = (p: number) => (p === 501 ? { unitCost: '10.0000', costRowId: 1 } : p === 502 ? { unitCost: '12.5000', costRowId: 2 } : null);

  it('excludes tax, subtracts discounts/points/refunds, uses recorded cost', () => {
    const n = normalizeOrder(
      wooOrderSchema.parse(
        wooOrder({ id: 7, tax: '7.80', lines: [{ id: 71, productId: 501, variationId: 601, qty: 2, subtotal: '60.00', total: '54.00' }], fees: [{ name: 'Points discount', total: '-4.00' }], refunds: ['5.00'] }),
      ),
    );
    const r = calculateOrderProfit({ lines: n.lines, feeTotal: n.feeTotal, shippingTotal: n.shippingTotal, taxTotal: n.taxTotal, refundTotal: n.refundTotal, orderDate: n.dateCreated }, lookup);
    expect(r.productSales).toBe(6000);
    expect(r.discounts).toBe(600 + 400);
    expect(r.netProductRevenue).toBe(5400 - 400 - 500);
    expect(r.taxCollected).toBe(780);
    expect(r.cogs).toBe(2000);
    expect(r.grossProfit).toBe(4500 - 2000);
    expect(r.missingCostLines).toBe(0);
  });

  it('counts COGS from bundle children only and flags missing costs', () => {
    const n = normalizeOrder(wooOrderSchema.parse(wooOrder({ id: 8, lines: [...mixAndMatchLines(81), { id: 90, productId: 999, qty: 1, subtotal: '20.00' }] })));
    const r = calculateOrderProfit({ lines: n.lines, feeTotal: 0, shippingTotal: 0, taxTotal: 0, refundTotal: 0, orderDate: n.dateCreated }, lookup);
    expect(r.cogs).toBe(1000 + 1250);
    expect(r.missingCostLines).toBe(1);
    expect(r.netProductRevenue).toBe(14000);
  });

  it('period formulas', () => {
    expect(periodProfit({ netProductRevenue: 10000, cogs: 4000, deliveryRevenue: 1000, otherOperatingRevenue: 0, operatingExpenses: 2500, additionalExpenses: 500 })).toEqual({ grossProfit: 6000, operatingProfit: 4500, netProfit: 4000 });
  });
});

describe('delivery workflow', () => {
  it('enforces allowed transitions per actor', () => {
    expect(canTransition('ASSIGNED', 'PICKED_UP', 'DRIVER').ok).toBe(true);
    expect(canTransition('READY', 'ASSIGNED', 'DRIVER').ok).toBe(false);
    expect(canTransition('OUT_FOR_DELIVERY', 'DELIVERED', 'DRIVER').ok).toBe(true);
    expect(canTransition('DELIVERED', 'READY', 'STAFF').ok).toBe(false);
    expect(canTransition('FAILED', 'READY', 'DRIVER').ok).toBe(false);
  });
});

describe('misc', () => {
  it('backoff grows and is capped', () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(3)).toBe(240_000);
    expect(backoffMs(30)).toBe(6 * 3600_000);
  });
  it('CSV neutralises formulas', () => {
    expect(toCsv([['=HYPERLINK("x")', '-12.50', 'a,b']])).toBe(`"'=HYPERLINK(""x"")",-12.50,"a,b"\r\n`);
  });
  it('renders a valid-looking PDF', () => {
    const pdf = renderTextPdf('Report', Array.from({ length: 120 }, (_, i) => `Line ${i}`));
    const s = pdf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s).toContain('/Count 3');
    expect(s.trim().endsWith('%%EOF')).toBe(true);
  });
  it('env validation rejects weak secrets', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://a:b@127.0.0.1/x', JWT_ACCESS_SECRET: 'short', CRON_SECRET: 'x' } as NodeJS.ProcessEnv)).toThrow(/JWT_ACCESS_SECRET/);
  });
});
