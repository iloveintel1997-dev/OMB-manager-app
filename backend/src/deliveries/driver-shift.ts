import { Prisma } from '../generated/prisma/client';

type Db = Prisma.TransactionClient | Prisma.DefaultPrismaClient;
const dec = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);
export const SHOP_TZ = 'America/Toronto';

/** Midnight today in the shop's time zone (Toronto), as an instant. */
export function startOfShopDay(now = new Date()): Date {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000; // shop local − UTC
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset);
}

export type PayKind = 'CASH' | 'EMT' | 'OTHER';

/** How the customer pays: cash on delivery, Interac e-Transfer (WooCommerce "bacs"), or something else. */
export function payKind(method: string | null | undefined, title?: string | null): PayKind {
  const m = (method ?? '').toLowerCase();
  const t = (title ?? '').toLowerCase();
  if (m === 'cod' || m === 'cash' || /cash/.test(t)) return 'CASH';
  if (m === 'bacs' || m === 'emt' || /e-?transfer|interac|emt/.test(t)) return 'EMT';
  return 'OTHER';
}

/**
 * The current shift starts when the owner last closed this driver's shift (if within 36 hours, so a night shift that
 * runs past midnight stays whole), otherwise at midnight today shop time.
 */
export async function currentShiftStart(db: Db, driverId: number, now = new Date()): Promise<Date> {
  const last = await db.driverShift.findFirst({ where: { driverId }, orderBy: { closedAt: 'desc' }, select: { closedAt: true } });
  if (last && last.closedAt.getTime() > now.getTime() - 36 * 3600_000) return last.closedAt;
  return startOfShopDay(now);
}

export interface ShiftOrder {
  kind: 'website' | 'phone';
  id: number;
  number: string;
  customer: string | null;
  total: string;
  pay: PayKind;
  payLabel: string | null;
  at: string;
  outcome: 'DELIVERED' | 'FAILED';
}

/**
 * What a driver did between two instants: website orders delivered (driver marked Delivered, or the owner completed
 * an order given to them), failed deliveries, phone orders they took, and the money: cash to hand in, e-Transfer
 * (EMT) and other payments.
 */
export async function computeShift(db: Db, driverId: number, from: Date, to = new Date()) {
  const jobs = await db.deliveryJob.findMany({
    where: {
      driverId,
      OR: [{ events: { some: { toStatus: { in: ['DELIVERED', 'FAILED'] }, occurredAt: { gte: from, lte: to } } } }, { order: { status: 'completed', dateCompleted: { gte: from, lte: to } } }],
    },
    include: {
      order: { select: { id: true, wcOrderNumber: true, customerName: true, total: true, refundTotal: true, paymentMethod: true, paymentMethodTitle: true, status: true, dateCompleted: true } },
      events: { where: { toStatus: { in: ['DELIVERED', 'FAILED'] } }, orderBy: { occurredAt: 'desc' }, select: { toStatus: true, occurredAt: true } },
    },
  });
  const orders: ShiftOrder[] = [];
  for (const j of jobs) {
    const delivered = j.events.find((e) => e.toStatus === 'DELIVERED');
    const failed = j.events.find((e) => e.toStatus === 'FAILED');
    const doneAt = delivered?.occurredAt ?? (j.order.status === 'completed' && j.status !== 'FAILED' && j.status !== 'RETURNED' && j.status !== 'CANCELLED' ? j.order.dateCompleted : null);
    const base = { kind: 'website' as const, id: j.order.id, number: `#${j.order.wcOrderNumber}`, customer: j.order.customerName, total: dec(j.order.total).sub(j.order.refundTotal ?? 0).toFixed(2), pay: payKind(j.order.paymentMethod, j.order.paymentMethodTitle), payLabel: j.order.paymentMethodTitle };
    if (doneAt && doneAt >= from && doneAt <= to) orders.push({ ...base, at: doneAt.toISOString(), outcome: 'DELIVERED' });
    else if (failed && failed.occurredAt >= from && failed.occurredAt <= to && j.status !== 'DELIVERED') orders.push({ ...base, at: failed.occurredAt.toISOString(), outcome: 'FAILED' });
  }
  const phone = await db.manualSale.findMany({ where: { driverId, status: 'ACTIVE', createdAt: { gte: from, lte: to } }, orderBy: { id: 'asc' } });
  for (const s of phone) {
    orders.push({ kind: 'phone', id: s.id, number: `M${s.id}`, customer: s.customerName, total: s.total.toFixed(2), pay: payKind(s.paymentMethod), payLabel: s.paymentMethod, at: s.createdAt.toISOString(), outcome: 'DELIVERED' });
  }
  orders.sort((a, b) => a.at.localeCompare(b.at));
  const done = orders.filter((o) => o.outcome === 'DELIVERED');
  const sum = (k: PayKind) => done.filter((o) => o.pay === k).reduce((a, o) => a.add(o.total), dec(0));
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    delivered: done.length,
    websiteDelivered: done.filter((o) => o.kind === 'website').length,
    phoneDelivered: done.filter((o) => o.kind === 'phone').length,
    failed: orders.filter((o) => o.outcome === 'FAILED').length,
    cash: sum('CASH').toFixed(2),
    emt: sum('EMT').toFixed(2),
    other: sum('OTHER').toFixed(2),
    total: done.reduce((a, o) => a.add(o.total), dec(0)).toFixed(2),
    orders,
  };
}
