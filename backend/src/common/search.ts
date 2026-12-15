import { Prisma } from '../generated/prisma/client';

type Raw = { $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> };

/**
 * Text search that works on the hosting MySQL. Prisma's `contains` sends the pattern with the connection's
 * collation, and the host's MySQL refused it ("Illegal mix of collations"), which broke every search box.
 * Here the pattern is converted to the tables' collation explicitly.
 */
export function likePattern(term: string): Prisma.Sql {
  const escaped = term.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  return Prisma.sql`CONVERT(${`%${escaped}%`} USING utf8mb4) COLLATE utf8mb4_unicode_ci`;
}

/** Ids of rows in `table` where any of `columns` contains the term. Table/column names are code constants. */
export async function idsMatching(db: Raw, table: string, columns: string[], term: string, limit = 2000): Promise<number[]> {
  const p = likePattern(term);
  const conds = Prisma.join(columns.map((c) => Prisma.sql`${Prisma.raw(c)} LIKE ${p}`), ' OR ');
  const rows = await db.$queryRaw<{ id: number | bigint }[]>(Prisma.sql`SELECT id FROM ${Prisma.raw(table)} WHERE ${conds} LIMIT ${limit}`);
  return rows.map((r) => Number(r.id));
}

/** Orders matching number, customer name/phone/email, driver, zone or a product in the order. */
export async function orderIdsMatching(db: Raw, term: string, limit = 2000): Promise<number[]> {
  const p = likePattern(term.replace(/^#/, ''));
  const rows = await db.$queryRaw<{ id: number | bigint }[]>(Prisma.sql`
    SELECT o.id FROM orders_cache o
    LEFT JOIN delivery_jobs j ON j.order_id = o.id
    LEFT JOIN drivers d ON d.id = j.driver_id
    LEFT JOIN delivery_zones z ON z.id = j.zone_id
    WHERE o.wc_order_number LIKE ${p} OR o.customer_name LIKE ${p} OR o.customer_phone LIKE ${p} OR o.customer_email LIKE ${p}
       OR d.name LIKE ${p} OR z.name LIKE ${p}
       OR EXISTS (SELECT 1 FROM order_items_cache i WHERE i.order_id = o.id AND i.name LIKE ${p})
    ORDER BY o.date_created DESC LIMIT ${limit}`);
  return rows.map((r) => Number(r.id));
}

/**
 * Ids of rows whose phone column contains these digits, ignoring spaces, dashes, brackets and +1
 * ("416 555-0199" finds "+1 (416) 555-0199"). Compares in code so it works on any MySQL/MariaDB.
 */
export async function idsByPhoneDigits(db: Raw, table: string, column: string, digits: string, limit = 2000): Promise<number[]> {
  const want = digits.replace(/\D/g, '');
  if (want.length < 4) return [];
  const rows = await db.$queryRaw<{ id: number | bigint; p: string | null }[]>(
    Prisma.sql`SELECT id, ${Prisma.raw(column)} AS p FROM ${Prisma.raw(table)} WHERE ${Prisma.raw(column)} IS NOT NULL AND ${Prisma.raw(column)} <> ''`,
  );
  return rows.filter((r) => (r.p ?? '').replace(/\D/g, '').includes(want)).slice(0, limit).map((r) => Number(r.id));
}
