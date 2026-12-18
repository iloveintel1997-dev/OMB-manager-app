import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { env } from '../config/env';
import { WooOrder, wooOrderSchema, WooProduct, wooProductSchema, WooVariation, wooVariationSchema } from './woo-schemas';

export class WooApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface WooWebhook {
  id: number;
  name: string;
  status: string;
  topic: string;
  delivery_url: string;
}

export interface WooClientConfig {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  timeoutMs: number;
  writeEnabled: boolean;
}

/**
 * Minimal WooCommerce REST v3 client. Credentials are sent with HTTP Basic auth over HTTPS only.
 * All writes are gated by WOO_WRITE_ENABLED so nothing reaches production until approved.
 */
@Injectable()
export class WooClient {
  private readonly cfg: WooClientConfig | null;

  constructor() {
    const e = env();
    this.cfg =
      e.WOO_BASE_URL && e.WOO_CONSUMER_KEY && e.WOO_CONSUMER_SECRET
        ? { baseUrl: e.WOO_BASE_URL.replace(/\/$/, ''), consumerKey: e.WOO_CONSUMER_KEY, consumerSecret: e.WOO_CONSUMER_SECRET, timeoutMs: e.WOO_TIMEOUT_MS, writeEnabled: e.WOO_WRITE_ENABLED }
        : null;
    if (this.cfg && !this.cfg.baseUrl.startsWith('https://') && e.NODE_ENV !== 'test') throw new Error('WOO_BASE_URL must use https');
  }

  get configured(): boolean {
    return this.cfg !== null;
  }

  get writeEnabled(): boolean {
    return !!this.cfg?.writeEnabled;
  }

  async getOrder(id: number): Promise<WooOrder> {
    return parseWooOrder(await this.request('GET', `orders/${id}`));
  }

  /** Raw rows: the caller parses each one with parseWooOrder, so one odd order cannot fail the whole page. */
  async listOrdersModifiedAfter(after: Date, page: number, perPage: number): Promise<unknown[]> {
    const qs = new URLSearchParams({ modified_after: after.toISOString(), dates_are_gmt: 'true', orderby: 'modified', order: 'asc', per_page: String(perPage), page: String(page), status: 'any' });
    const rows = await this.request('GET', `orders?${qs}`);
    return Array.isArray(rows) ? rows : [];
  }

  /** A customer's orders (raw rows, newest first, any status). */
  async listCustomerOrders(customerId: number, perPage = 100): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams({ customer: String(customerId), per_page: String(perPage), orderby: 'date', order: 'desc', status: 'any' });
    const rows = await this.request('GET', `orders?${qs}`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  /** Orders created after a date with one status (raw rows, newest first). */
  async listOrdersCreatedAfter(after: Date, status: string, page: number, perPage = 100): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams({ after: after.toISOString(), dates_are_gmt: 'true', status, per_page: String(perPage), page: String(page), orderby: 'date', order: 'desc' });
    const rows = await this.request('GET', `orders?${qs}`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  /** Website customer accounts (all roles), newest first. Raw rows; the caller reads what it needs. */
  async listCustomers(page: number, perPage: number): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams({ per_page: String(perPage), page: String(page), role: 'all', orderby: 'id', order: 'asc' });
    const rows = await this.request('GET', `customers?${qs}`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  async getCustomer(id: number): Promise<Record<string, unknown>> {
    return (await this.request('GET', `customers/${id}`)) as Record<string, unknown>;
  }

  /** Product reviews written with this email (any status). */
  async listReviewsByEmail(email: string): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams({ reviewer_email: email, per_page: '50', status: 'all' });
    const rows = await this.request('GET', `products/reviews?${qs}`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  /** Product reviews by status (hold = waiting for approval), newest first. */
  async listReviews(status: 'hold' | 'approved' | 'all', perPage = 50): Promise<Record<string, unknown>[]> {
    const qs = new URLSearchParams({ status, per_page: String(perPage), orderby: 'date_gmt', order: 'desc' });
    const rows = await this.request('GET', `products/reviews?${qs}`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  async getReview(id: number): Promise<Record<string, unknown>> {
    return (await this.request('GET', `products/reviews/${id}`)) as Record<string, unknown>;
  }

  /** The order as WooCommerce returns it, meta_data included. */
  async getOrderRaw(id: number): Promise<Record<string, unknown>> {
    return (await this.request('GET', `orders/${id}`)) as Record<string, unknown>;
  }

  async updateOrderMeta(id: number, meta: { key: string; value: unknown }[]): Promise<Record<string, unknown>> {
    return (await this.request('PUT', `orders/${id}`, { meta_data: meta })) as Record<string, unknown>;
  }

  async setReviewStatus(id: number, status: 'approved' | 'hold' | 'spam' | 'trash'): Promise<Record<string, unknown>> {
    return (await this.request('PUT', `products/reviews/${id}`, { status })) as Record<string, unknown>;
  }

  async findCustomerByEmail(email: string): Promise<Record<string, unknown> | null> {
    const rows = await this.request('GET', `customers?${new URLSearchParams({ email, role: 'all' })}`);
    return Array.isArray(rows) && rows.length ? (rows[0] as Record<string, unknown>) : null;
  }

  async updateCustomerMeta(id: number, meta: { key: string; value: unknown }[]): Promise<Record<string, unknown>> {
    return (await this.request('PUT', `customers/${id}`, { meta_data: meta })) as Record<string, unknown>;
  }

  async getProduct(id: number): Promise<WooProduct> {
    return wooProductSchema.parse(await this.request('GET', `products/${id}`));
  }

  async listProducts(page: number, perPage: number, modifiedAfter?: Date): Promise<WooProduct[]> {
    // Oldest change first, so a run that stops after a few pages continues from its checkpoint next time.
    const qs = new URLSearchParams({ per_page: String(perPage), page: String(page), status: 'any', orderby: 'modified', order: 'asc' });
    if (modifiedAfter) {
      qs.set('modified_after', modifiedAfter.toISOString());
      qs.set('dates_are_gmt', 'true');
    }
    const rows = (await this.request('GET', `products?${qs}`)) as unknown[];
    return rows.map((r) => wooProductSchema.parse(r));
  }

  async listVariations(productId: number): Promise<WooVariation[]> {
    const rows = (await this.request('GET', `products/${productId}/variations?per_page=100`)) as unknown[];
    return rows.map((r) => wooVariationSchema.parse(r));
  }

  async updateOrderStatus(id: number, status: string): Promise<WooOrder> {
    return parseWooOrder(await this.request('PUT', `orders/${id}`, { status }));
  }

  /** Changes the delivery (shipping) address of an order, and the billing phone when given. */
  async updateOrderAddress(id: number, shipping: Record<string, string>, phone?: string): Promise<WooOrder> {
    return parseWooOrder(await this.request('PUT', `orders/${id}`, { shipping, ...(phone ? { billing: { phone } } : {}) }));
  }

  /** Replaces order lines (Paul, 2026-12-18: an item ran out, the owner gives the customer another one). Quantity 0 removes a line. */
  async updateOrderLines(id: number, lineItems: Record<string, unknown>[]): Promise<WooOrder> {
    return parseWooOrder(await this.request('PUT', `orders/${id}`, { line_items: lineItems }));
  }

  async addOrderNote(id: number, note: string, customerNote = false): Promise<{ id: number }> {
    return (await this.request('POST', `orders/${id}/notes`, { note, customer_note: customerNote })) as { id: number };
  }

  async updateStockStatus(productId: number, variationId: number, stockStatus: 'instock' | 'outofstock'): Promise<{ stock_status: string }> {
    const path = variationId ? `products/${productId}/variations/${variationId}` : `products/${productId}`;
    return (await this.request('PUT', path, { stock_status: stockStatus })) as { stock_status: string };
  }

  async getStock(productId: number, variationId: number): Promise<{ manage_stock: boolean; stock_quantity: number | null; stock_status: string }> {
    const path = variationId ? `products/${productId}/variations/${variationId}` : `products/${productId}`;
    const r = (await this.request('GET', path)) as { manage_stock: boolean | 'parent'; stock_quantity: number | null; stock_status: string };
    return { manage_stock: r.manage_stock === true, stock_quantity: r.stock_quantity, stock_status: r.stock_status };
  }

  async listWebhooks(): Promise<WooWebhook[]> {
    const out: WooWebhook[] = [];
    for (let page = 1; page <= 5; page++) {
      const rows = (await this.request('GET', `webhooks?per_page=100&page=${page}`)) as WooWebhook[];
      out.push(...rows);
      if (rows.length < 100) break;
    }
    return out;
  }

  /** Allowed only when WOO_MANAGE_WEBHOOKS=true (independent of WOO_WRITE_ENABLED). */
  async createWebhook(input: { name: string; topic: string; delivery_url: string; secret: string }): Promise<WooWebhook> {
    return (await this.request('POST', 'webhooks', { ...input, status: 'active', api_version: 'wp_api_v3' }, { webhookWrite: true })) as WooWebhook;
  }

  private async request(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, opts: { webhookWrite?: boolean } = {}): Promise<unknown> {
    if (!this.cfg) throw new ServiceUnavailableException('WooCommerce integration is not configured');
    const webhookWriteAllowed = opts.webhookWrite === true && env().WOO_MANAGE_WEBHOOKS;
    if (method !== 'GET' && !this.cfg.writeEnabled && !webhookWriteAllowed) throw new WooApiError('WooCommerce writes are disabled (WOO_WRITE_ENABLED=false)', 0, false);
    const auth = Buffer.from(`${this.cfg.consumerKey}:${this.cfg.consumerSecret}`).toString('base64');
    let res: Response;
    try {
      res = await fetch(`${this.cfg.baseUrl}/wp-json/wc/v3/${path}`, {
        method,
        headers: { Authorization: `Basic ${auth}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': 'OmybudsBusinessManager/0.1' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw new WooApiError(`Network error calling WooCommerce: ${(err as Error).message}`, 0, true);
    }
    const text = await res.text();
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new WooApiError(`WooCommerce ${method} ${path.split('?')[0]} failed: HTTP ${res.status} ${text.slice(0, 200)}`, res.status, retryable);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new WooApiError(`WooCommerce returned non-JSON for ${path.split('?')[0]}`, res.status, true);
    }
  }
}

/** Parses a WooCommerce order; on unexpected data the error names the order and the fields, readable in the app. */
export function parseWooOrder(raw: unknown): WooOrder {
  const r = wooOrderSchema.safeParse(raw);
  if (r.success) return r.data;
  const fields = r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(order)'}: ${i.message}`).join('; ');
  throw new WooOrderDataError(`WooCommerce order ${String((raw as { id?: unknown } | null)?.id ?? '?')} has unexpected data (${fields})`);
}

export class WooOrderDataError extends Error {}
