/**
 * Loyalty points as the website keeps them (WPSwings Points & Rewards on omybuds.com), read for the app:
 * - balance: user meta wps_wpr_points
 * - log: user meta points_details, an object of entry lists by type, e.g.
 *     registration [{registration: 100, date}]               sign-up bonus (+)
 *     pro_conversion_points [{…: 95, refered_order_id}]       earned on a completed order, $1 = 1 point (+)
 *     cart_subtotal_point [{…: 155, date}]                    spent at checkout, 20 points = $1 (−)
 *     order__rewards_points [{…: 5, reason, icon}]            e.g. "Review for order #8808" (+)
 *     admin_points [{…: "178", sign: "+", reason}]            changed by an admin (sign)
 * - which order points were spent on: order meta "wps_cart_discount#points" and the discount "wps_cart_discount#$fee_id".
 * - order reviews (site snippet, wp-admin "omb-order-reviews"): order meta _omb_rv_status pending | approved | rejected,
 *   _omb_rv_data {lineItemId: {r rating, t text, n product}}, _omb_rv_time (unix). Approving gives REVIEW_POINTS.
 * Nothing here writes to the website.
 */

export const REVIEW_POINTS = 5;
/** Orders still open: their points are added when they are completed. */
export const OPEN_STATUSES = ['pending', 'processing', 'on-hold'];
const SPEND_TYPES = new Set(['cart_subtotal_point', 'points_deduct', 'deduct_points', 'points_on_cart']);

type Meta = { key: string; value: unknown }[];
export const metaValue = (meta: unknown, key: string) => (Array.isArray(meta) ? (meta as Meta).find((m) => m.key === key)?.value : undefined);
const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** "2026-12-16 03:58:58am" (site time) → "2026-12-16 03:58:58" (24 h), sortable. */
export function wpsDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i.exec(raw.trim());
  if (!m) return raw.slice(0, 19);
  let h = Number(m[2]);
  const ap = m[5]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${m[1]} ${String(h).padStart(2, '0')}:${m[3]}:${m[4] ?? '00'}`;
}

export type PointsEntry = { type: string; points: number; date: string | null; wcOrderId: number | null; orderNumber: string | null; reason: string | null };

/** The points log as signed entries, newest first. */
export function pointsLog(details: unknown): PointsEntry[] {
  const out: PointsEntry[] = [];
  if (!details || typeof details !== 'object' || Array.isArray(details)) return out;
  for (const [type, entries] of Object.entries(details as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    for (const e of entries as Record<string, unknown>[]) {
      if (!e || typeof e !== 'object') continue;
      const raw = num(e[type]) ?? num(Object.entries(e).find(([k, v]) => !['date', 'sign', 'reason', 'icon'].includes(k) && !k.includes('order') && num(v) != null)?.[1]);
      if (raw == null) continue;
      const negative = SPEND_TYPES.has(type) || e.sign === '-' || raw < 0;
      const reason = typeof e.reason === 'string' ? e.reason : null;
      const fromReason = reason ? /#(\d+)/.exec(reason)?.[1] : undefined;
      const wcOrderId = num(e.refered_order_id ?? e.order_id ?? fromReason);
      out.push({ type, points: negative ? -Math.abs(raw) : Math.abs(raw), date: wpsDate(e.date), wcOrderId, orderNumber: wcOrderId != null ? String(wcOrderId) : null, reason });
    }
  }
  return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

export type LoyaltyOrder = {
  wcOrderId: number; number: string; status: string; total: string; date: string | null;
  pointsEarned: number | null; pointsSpent: number | null; pointsDiscount: string | null;
  /** Points the order will give when it is completed (open orders only). */
  pointsPending: number | null;
  review: { status: string; at: string | null; items: { product: string; rating: number | null; text: string; commentId: number | null }[] } | null;
};

/** A website order (raw REST row) with its points and review. */
export function loyaltyOrder(o: Record<string, unknown>, log: PointsEntry[]): LoyaltyOrder {
  const id = Number(o.id);
  const meta = o.meta_data;
  const spent = num(metaValue(meta, 'wps_cart_discount#points'));
  const discount = num(metaValue(meta, 'wps_cart_discount#$fee_id'));
  const status = String(o.status ?? '');
  const earned = log.filter((e) => e.wcOrderId === id && e.points > 0 && e.type === 'pro_conversion_points').reduce((a, e) => a + e.points, 0);
  return {
    wcOrderId: id,
    number: String(o.number ?? id),
    status,
    total: String(o.total ?? '0'),
    date: typeof o.date_created === 'string' ? o.date_created.replace('T', ' ').slice(0, 19) : null,
    pointsEarned: earned || null,
    pointsSpent: spent && spent > 0 ? spent : null,
    pointsDiscount: discount && discount > 0 ? discount.toFixed(2) : null,
    pointsPending: OPEN_STATUSES.includes(status) ? Math.round(Number(o.total ?? 0)) : null,
    review: orderReview(meta),
  };
}

/** The customer's review of an order (site snippet), if any. */
export function orderReview(meta: unknown): LoyaltyOrder['review'] {
  const status = metaValue(meta, '_omb_rv_status');
  if (typeof status !== 'string' || !status) return null;
  const data = metaValue(meta, '_omb_rv_data');
  const items = data && typeof data === 'object' ? Object.values(data as Record<string, Record<string, unknown>>).map((d) => ({ product: String(d?.n ?? ''), rating: num(d?.r), text: String(d?.t ?? ''), commentId: num(d?.c) })) : [];
  const t = num(metaValue(meta, '_omb_rv_time'));
  return { status, at: t ? new Date(t * 1000).toISOString() : null, items };
}

/**
 * Spent entries in the log do not say which order they paid for; the order does (its points meta). Matches each
 * spend to the order with the same points closest in time, so the app can show "155 points used on #8808".
 */
export function linkSpends(log: PointsEntry[], orders: LoyaltyOrder[]): PointsEntry[] {
  const free = orders.filter((o) => o.pointsSpent);
  return log.map((e) => {
    if (e.points >= 0 || e.wcOrderId != null) return e;
    const t = e.date ? Date.parse(e.date.replace(' ', 'T')) : NaN;
    let best = -1;
    let bestGap = Infinity;
    free.forEach((o, i) => {
      if (o.pointsSpent !== -e.points) return;
      const gap = o.date && Number.isFinite(t) ? Math.abs(Date.parse(o.date.replace(' ', 'T')) - t) : 1e15;
      if (gap < bestGap) { bestGap = gap; best = i; }
    });
    if (best < 0) return e;
    const o = free.splice(best, 1)[0];
    return { ...e, wcOrderId: o.wcOrderId, orderNumber: o.number };
  });
}

/** Points not added yet: open orders (when completed) and reviews waiting for approval. */
export function pendingPoints(orders: LoyaltyOrder[]): { label: string; points: number; wcOrderId: number; kind: 'order' | 'review' }[] {
  const out: { label: string; points: number; wcOrderId: number; kind: 'order' | 'review' }[] = [];
  for (const o of orders) {
    if (o.pointsPending && o.pointsPending > 0) out.push({ kind: 'order', label: `#${o.number} (${o.status})`, points: o.pointsPending, wcOrderId: o.wcOrderId });
    if (o.review?.status === 'pending') out.push({ kind: 'review', label: `Review #${o.number}`, points: REVIEW_POINTS, wcOrderId: o.wcOrderId });
  }
  return out;
}

/** The "1,000 points after every 7 completed orders" bonus (site snippet #64, claimed by the customer). */
export const BONUS7_ORDERS = 7;
export const BONUS7_POINTS = 1000;
const BONUS7_OLD_KEYS = ['reward_every_7_orders', 'omybuds_every_7_orders'];

/** Times the customer got the 7-order bonus, newest first (dates in site time). */
export function bonusHistory(details: unknown): { date: string | null; points: number }[] {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  const d = details as Record<string, unknown>;
  const out: { date: string | null; points: number }[] = [];
  for (const e of Array.isArray(d.order__rewards_points) ? (d.order__rewards_points as Record<string, unknown>[]) : []) {
    if (e && num(e.order__rewards_points) === BONUS7_POINTS) out.push({ date: wpsDate(e.date), points: BONUS7_POINTS });
  }
  for (const k of BONUS7_OLD_KEYS) for (const e of Array.isArray(d[k]) ? (d[k] as Record<string, unknown>[]) : []) out.push({ date: wpsDate(e?.date), points: BONUS7_POINTS });
  return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/**
 * Progress to the next bonus, as the website counts it: completed orders since the last claimed bonus
 * (user meta _omybuds_last_reward_order; without it, 7 orders per bonus already given). Ready = the customer can claim it.
 */
export function bonusProgress(meta: unknown, completedOrders: number) {
  const history = bonusHistory(metaValue(meta, 'points_details'));
  const raw = metaValue(meta, '_omybuds_last_reward_order');
  let base = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : history.length * BONUS7_ORDERS;
  if (base > completedOrders) base = completedOrders;
  const done = completedOrders - base;
  return { count: history.length, points: history.length * BONUS7_POINTS, lastAt: history[0]?.date ?? null, history, completedOrders, progress: Math.min(done, BONUS7_ORDERS), every: BONUS7_ORDERS, ready: done >= BONUS7_ORDERS };
}
