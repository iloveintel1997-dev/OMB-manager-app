import { createHash } from 'node:crypto';
import { Cents, fromCents, sumCents, toCents } from '../common/money';
import { WooLineItem, WooOrder, wooGmt } from './woo-schemas';

export interface NormalizedLine {
  wcLineItemId: number;
  wcProductId: number;
  wcVariationId: number;
  name: string;
  quantity: number;
  subtotal: Cents;
  total: Cents;
  totalTax: Cents;
  isBundleContainer: boolean;
  parentLineItemId: number | null;
  /** True when this line represents physical stock (not a mix-and-match container). */
  isStockLine: boolean;
  attributes: Record<string, string>;
}

export interface NormalizedOrder {
  wcOrderId: number;
  number: string;
  status: string;
  currency: string;
  pricesIncludeTax: boolean;
  wcCustomerId: number | null;
  subtotal: Cents;
  discountTotal: Cents;
  shippingTotal: Cents;
  feeTotal: Cents;
  taxTotal: Cents;
  refundTotal: Cents;
  total: Cents;
  paymentMethod: string;
  paymentMethodTitle: string;
  dateCreated: Date;
  dateModified: Date;
  dateCompleted: Date | null;
  datePaid: Date | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  deliveryAddress: Record<string, string>;
  customerNote: string;
  shippingMethod: string | null;
  couponCodes: string[];
  lines: NormalizedLine[];
  rawHash: string;
}

const ATTRIBUTE_KEYS = new Set(['pa_weight', 'pa_strain', 'weight', 'strain']);

function metaValue(line: WooLineItem, key: string): string | undefined {
  const m = line.meta_data.find((x) => x.key === key);
  return m && (typeof m.value === 'string' || typeof m.value === 'number') ? String(m.value) : undefined;
}

/**
 * Mix-and-Match (WooCommerce Mix and Match Products 2.x):
 * - the container line carries `_mnm_cart_key` and `_mnm_config`;
 * - each child line carries `_mnm_container` = the container's cart key.
 * Revenue is taken from line totals as WooCommerce reports them (priced container or per-product children),
 * so it is never double counted. Stock and COGS come only from child lines.
 */
export function normalizeLines(items: WooLineItem[]): NormalizedLine[] {
  const containerByKey = new Map<string, number>();
  for (const li of items) {
    const key = metaValue(li, '_mnm_cart_key');
    if (key && li.meta_data.some((m) => m.key === '_mnm_config')) containerByKey.set(key, li.id);
  }
  return items.map((li) => {
    const isContainer = li.meta_data.some((m) => m.key === '_mnm_config');
    const parentKey = metaValue(li, '_mnm_container');
    const parent = parentKey ? (containerByKey.get(parentKey) ?? null) : null;
    const attributes: Record<string, string> = {};
    for (const m of li.meta_data) if (ATTRIBUTE_KEYS.has(m.key) && typeof m.value === 'string') attributes[m.key] = m.value;
    return {
      wcLineItemId: li.id,
      wcProductId: li.product_id,
      wcVariationId: li.variation_id ?? 0,
      name: li.name.slice(0, 255),
      quantity: li.quantity,
      subtotal: toCents(li.subtotal),
      total: toCents(li.total),
      totalTax: toCents(li.total_tax),
      isBundleContainer: isContainer,
      parentLineItemId: parent,
      isStockLine: !isContainer,
      attributes,
    };
  });
}

export function payloadHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function normalizeOrder(o: WooOrder): NormalizedOrder {
  const lines = normalizeLines(o.line_items);
  // omybuds.com checkout uses a single address (billing) as the delivery address (snippets #37/#124).
  const hasShipping = !!(o.shipping.address_1 && o.shipping.address_1.trim());
  const addr = hasShipping ? o.shipping : o.billing;
  const deliveryAddress: Record<string, string> = {};
  for (const k of ['address_1', 'address_2', 'city', 'state', 'postcode', 'country'] as const) {
    const v = addr[k];
    if (v) deliveryAddress[k] = v;
  }
  const created = wooGmt(o.date_created_gmt);
  const modified = wooGmt(o.date_modified_gmt) ?? created;
  if (!created || !modified) throw new Error(`Order ${o.id} has no valid creation date`);
  return {
    wcOrderId: o.id,
    number: o.number,
    status: o.status,
    currency: o.currency,
    pricesIncludeTax: o.prices_include_tax,
    wcCustomerId: o.customer_id > 0 ? o.customer_id : null,
    subtotal: sumCents(lines.map((l) => l.subtotal)),
    discountTotal: toCents(o.discount_total),
    shippingTotal: toCents(o.shipping_total),
    feeTotal: sumCents(o.fee_lines.map((f) => toCents(f.total))),
    taxTotal: toCents(o.total_tax),
    refundTotal: Math.abs(sumCents(o.refunds.map((r) => toCents(r.total)))),
    total: toCents(o.total),
    paymentMethod: o.payment_method,
    paymentMethodTitle: o.payment_method_title,
    dateCreated: created,
    dateModified: modified,
    dateCompleted: wooGmt(o.date_completed_gmt),
    datePaid: wooGmt(o.date_paid_gmt),
    customerName: `${o.billing.first_name ?? ''} ${o.billing.last_name ?? ''}`.trim(),
    customerPhone: o.billing.phone || null,
    customerEmail: o.billing.email || null,
    deliveryAddress,
    customerNote: o.customer_note,
    shippingMethod: o.shipping_lines[0]?.method_title ?? null,
    couponCodes: o.coupon_lines.map((c) => c.code),
    lines,
    rawHash: payloadHash(o),
  };
}

export const money = fromCents;

/** WooCommerce statuses where goods are committed to the customer (stock consumed). */
export const COMMITTED_STATUSES = new Set(['processing', 'on-hold', 'completed']);
/** Statuses where the sale did not / no longer happens. */
export const RELEASED_STATUSES = new Set(['cancelled', 'refunded', 'failed', 'trash']);
