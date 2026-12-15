/**
 * Synthetic WooCommerce payloads shaped like omybuds.com (WC 11.3, HPOS) responses.
 * All names, emails, phones and addresses are fictitious test data.
 */
export interface LineSpec {
  id: number;
  productId: number;
  variationId?: number;
  qty: number;
  subtotal: string;
  total?: string;
  name?: string;
  meta?: { key: string; value: unknown }[];
}

export function wooOrder(opts: {
  id: number;
  status?: string;
  modified?: string;
  created?: string;
  lines?: LineSpec[];
  shipping?: string;
  discount?: string;
  fees?: { name: string; total: string }[];
  refunds?: string[];
  payment?: 'bacs' | 'cod';
  email?: string;
  customerId?: number;
  tax?: string;
  city?: string;
  postcode?: string;
}) {
  const lines = opts.lines ?? [{ id: opts.id * 10 + 1, productId: 501, variationId: 601, qty: 2, subtotal: '60.00' }];
  const shipping = opts.shipping ?? '10.00';
  const lineTotal = lines.reduce((a, l) => a + Number(l.total ?? l.subtotal), 0);
  const fees = opts.fees ?? [];
  const feeTotal = fees.reduce((a, f) => a + Number(f.total), 0);
  const total = (lineTotal + Number(shipping) + feeTotal + Number(opts.tax ?? '0')).toFixed(2);
  return {
    id: opts.id,
    number: String(opts.id),
    status: opts.status ?? 'processing',
    currency: 'CAD',
    version: '11.3.2',
    prices_include_tax: false,
    date_created: '2026-12-10T10:00:00',
    date_created_gmt: opts.created ?? '2026-12-10T15:00:00',
    date_modified_gmt: opts.modified ?? '2026-12-10T15:00:05',
    date_completed_gmt: opts.status === 'completed' ? (opts.modified ?? '2026-12-10T18:00:00') : null,
    date_paid_gmt: null,
    discount_total: opts.discount ?? '0.00',
    discount_tax: '0.00',
    shipping_total: shipping,
    shipping_tax: '0.00',
    cart_tax: '0.00',
    total,
    total_tax: opts.tax ?? '0.00',
    customer_id: opts.customerId ?? 77,
    order_key: 'wc_order_test',
    billing: {
      first_name: 'Test',
      last_name: 'Customer',
      company: '',
      address_1: '1 Example Street',
      address_2: '',
      city: opts.city ?? 'Toronto',
      state: 'ON',
      postcode: opts.postcode ?? 'M5V 0A1',
      country: 'CA',
      email: opts.email ?? 'test.customer@example.com',
      phone: '555-0100',
    },
    shipping: { first_name: '', last_name: '', company: '', address_1: '', address_2: '', city: '', state: '', postcode: '', country: '', phone: '' },
    payment_method: opts.payment ?? 'bacs',
    payment_method_title: opts.payment === 'cod' ? 'Cash on delivery' : 'Interac e-Transfer',
    transaction_id: '',
    customer_note: 'Ring the bell',
    created_via: 'checkout',
    meta_data: [{ id: 1, key: '_omybuds_different_shipping', value: '' }],
    line_items: lines.map((l) => ({
      id: l.id,
      name: l.name ?? `Product ${l.productId}`,
      product_id: l.productId,
      variation_id: l.variationId ?? 0,
      quantity: l.qty,
      tax_class: '',
      subtotal: l.subtotal,
      subtotal_tax: '0.00',
      total: l.total ?? l.subtotal,
      total_tax: '0.00',
      taxes: [],
      meta_data: l.meta ?? [{ id: 9, key: 'pa_weight', value: '1-4-oz' }],
      sku: '',
      price: Number(l.subtotal) / l.qty,
    })),
    tax_lines: [],
    shipping_lines: [{ id: 900 + opts.id, method_title: Number(shipping) > 0 ? 'Delivery fee' : 'Free shipping', method_id: Number(shipping) > 0 ? 'flat_rate' : 'free_shipping', total: shipping, total_tax: '0.00' }],
    fee_lines: fees.map((f, i) => ({ id: 800 + i, name: f.name, total: f.total, total_tax: '0.00' })),
    coupon_lines: [],
    refunds: (opts.refunds ?? []).map((r, i) => ({ id: 700 + i, reason: 'test', total: `-${r}` })),
  };
}

/** Mix-and-match bundle: priced container + two zero-priced children (per_product_pricing = no). */
export function mixAndMatchLines(baseId: number): LineSpec[] {
  return [
    { id: baseId, productId: 900, qty: 1, subtotal: '120.00', name: '40% OFF 1oz bundle', meta: [{ key: '_mnm_config', value: { a: 1 } }, { key: '_mnm_cart_key', value: 'cartkey1' }, { key: '_mnm_container_size', value: '2' }] },
    { id: baseId + 1, productId: 501, variationId: 602, qty: 1, subtotal: '0.00', name: 'Strain A 1/2 OZ', meta: [{ key: '_mnm_container', value: 'cartkey1' }, { key: 'pa_weight', value: '1-2-oz' }] },
    { id: baseId + 2, productId: 502, variationId: 603, qty: 1, subtotal: '0.00', name: 'Strain B 1/2 OZ', meta: [{ key: '_mnm_container', value: 'cartkey1' }, { key: 'pa_weight', value: '1-2-oz' }] },
  ];
}
