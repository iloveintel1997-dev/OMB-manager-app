import { z } from 'zod';

/**
 * Validation schemas for the parts of WooCommerce REST v3 payloads that Business Manager uses.
 * Unknown fields are stripped. Shapes verified against omybuds.com (WC 11.3.2, HPOS) on 2026-12-14.
 */
const money = z.union([z.string(), z.number()]).transform((v) => String(v));
const meta = z.object({ id: z.number().optional(), key: z.string(), value: z.unknown() });
const address = z
  .object({
    first_name: z.string().optional().default(''),
    last_name: z.string().optional().default(''),
    company: z.string().optional().default(''),
    address_1: z.string().optional().default(''),
    address_2: z.string().optional().default(''),
    city: z.string().optional().default(''),
    state: z.string().optional().default(''),
    postcode: z.string().optional().default(''),
    country: z.string().optional().default(''),
    email: z.string().optional(),
    phone: z.string().optional(),
  })
  .partial();

export const wooLineItemSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  product_id: z.number().int(),
  variation_id: z.number().int().default(0),
  quantity: z.number().int(),
  subtotal: money,
  subtotal_tax: money.optional(),
  total: money,
  total_tax: money,
  meta_data: z.array(meta).default([]),
});

export const wooOrderSchema = z.object({
  id: z.number().int().positive(),
  number: z.union([z.string(), z.number()]).transform(String),
  status: z.string().min(1).max(40),
  currency: z.string().length(3),
  prices_include_tax: z.boolean().default(false),
  date_created_gmt: z.string().nullable(),
  date_modified_gmt: z.string().nullable(),
  date_completed_gmt: z.string().nullable().optional(),
  date_paid_gmt: z.string().nullable().optional(),
  discount_total: money,
  shipping_total: money,
  total: money,
  total_tax: money,
  customer_id: z.number().int().default(0),
  customer_note: z.string().optional().default(''),
  billing: address.default({}),
  shipping: address.default({}),
  payment_method: z.string().optional().default(''),
  payment_method_title: z.string().optional().default(''),
  meta_data: z.array(meta).default([]),
  line_items: z.array(wooLineItemSchema).default([]),
  shipping_lines: z.array(z.object({ id: z.number(), method_id: z.string(), method_title: z.string(), total: money })).default([]),
  fee_lines: z.array(z.object({ id: z.number(), name: z.string(), total: money, total_tax: money.optional() })).default([]),
  coupon_lines: z.array(z.object({ id: z.number(), code: z.string(), discount: money })).default([]),
  refunds: z.array(z.object({ id: z.number(), reason: z.string().nullable().optional(), total: money })).default([]),
});
export type WooOrder = z.infer<typeof wooOrderSchema>;
export type WooLineItem = z.infer<typeof wooLineItemSchema>;

export const wooProductSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  slug: z.string(),
  type: z.string(),
  status: z.string(),
  sku: z.string().nullable().optional().default(''),
  price: z.string().nullable().optional(),
  regular_price: z.string().nullable().optional(),
  manage_stock: z.union([z.boolean(), z.literal('parent')]).transform((v) => v === true),
  stock_quantity: z.number().int().nullable().optional(),
  stock_status: z.string(),
  date_modified_gmt: z.string().nullable(),
  images: z.array(z.object({ src: z.string() })).default([]),
  categories: z.array(z.object({ id: z.number(), name: z.string() })).default([]),
  variations: z.array(z.number()).default([]),
});
export type WooProduct = z.infer<typeof wooProductSchema>;

export const wooVariationSchema = z.object({
  id: z.number().int().positive(),
  sku: z.string().nullable().optional().default(''),
  price: z.string().nullable().optional(),
  regular_price: z.string().nullable().optional(),
  manage_stock: z.union([z.boolean(), z.literal('parent')]).transform((v) => v === true),
  stock_quantity: z.number().int().nullable().optional(),
  stock_status: z.string(),
  date_modified_gmt: z.string().nullable(),
  attributes: z.array(z.object({ name: z.string(), option: z.string() })).default([]),
});
export type WooVariation = z.infer<typeof wooVariationSchema>;

export const wooCustomerSchema = z.object({
  id: z.number().int().positive(),
  email: z.string(),
  first_name: z.string().optional().default(''),
  last_name: z.string().optional().default(''),
  date_modified_gmt: z.string().nullable().optional(),
});

/** WooCommerce gives GMT timestamps without a zone suffix: "2026-12-14T22:05:20". */
export function wooGmt(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
