import { Prisma } from '../generated/prisma/client';

type Db = Pick<Prisma.TransactionClient, 'customerReferenceRecord'>;

export interface BlockedMatch {
  customerId: number;
  name: string | null;
  reason: string | null;
}

/** Last 10 digits of a phone number, so "+1 (416) 555-0101" and "4165550101" match. */
export const phoneKey = (p: string | null | undefined) => {
  const d = (p ?? '').replace(/\D/g, '');
  return d.length >= 7 ? d.slice(-10) : null;
};

export interface BlockList {
  match(o: { customerRefId: number | null; customerPhone?: string | null; customerEmail?: string | null }): BlockedMatch | null;
}

/**
 * Customers the owner blocked for spam orders. An order is from a blocked customer when it belongs to the blocked
 * customer record, or uses the same phone number or email (a spammer checking out as a guest under another name).
 */
export async function loadBlockList(db: Db): Promise<BlockList> {
  const rows = await db.customerReferenceRecord.findMany({ where: { blockedAt: { not: null } }, select: { id: true, displayName: true, phone: true, email: true, blockedReason: true } });
  const view = (r: (typeof rows)[number]): BlockedMatch => ({ customerId: r.id, name: r.displayName, reason: r.blockedReason });
  return {
    match(o) {
      if (!rows.length) return null;
      const byId = o.customerRefId != null ? rows.find((r) => r.id === o.customerRefId) : undefined;
      if (byId) return view(byId);
      const pk = phoneKey(o.customerPhone);
      const em = o.customerEmail?.trim().toLowerCase();
      const other = rows.find((r) => (pk && phoneKey(r.phone) === pk) || (em && r.email?.trim().toLowerCase() === em));
      return other ? view(other) : null;
    },
  };
}
