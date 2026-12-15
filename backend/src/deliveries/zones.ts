import { loadBlockList } from '../customers/blocking';
import { Prisma } from '../generated/prisma/client';
import { prefixesForCity } from './city-postcodes';

type Tx = Prisma.TransactionClient;

export interface ZoneDef {
  id: number;
  name: string;
  postcodePrefixes: string[];
  cities: string[];
  isActive: boolean;
}

export interface ZoneMatch {
  zone: ZoneDef;
  reason: string;
}

/** "v8w 1a1" → "V8W1A1" */
export function normalizePostcode(value: string | null | undefined): string {
  return (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const normCity = (v: string | null | undefined) => (v ?? '').trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

export function toStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Picks the delivery zone for an address.
 * 1. Longest matching postal-code prefix wins (so "V8W1" beats "V8W"). A city with built-in postal
 *    areas (see city-postcodes.ts) counts as all of its prefixes, so the whole city matches.
 * 2. Otherwise an exact city match (case and accent insensitive).
 * Inactive zones are ignored. Returns null when nothing matches (staff assign manually).
 */
export function matchZone(zones: ZoneDef[], address: { postcode?: string | null; city?: string | null }): ZoneMatch | null {
  const pc = normalizePostcode(address.postcode);
  const active = zones.filter((z) => z.isActive);
  if (pc) {
    let best: { zone: ZoneDef; len: number; namesCity: boolean } | null = null;
    for (const z of active) {
      // Typed prefixes plus the built-in postal areas of any city the zone lists (e.g. Mississauga → L4T…L5W).
      for (const raw of [...z.postcodePrefixes, ...z.cities.flatMap(prefixesForCity), ...prefixesForCity(z.name)]) {
        const p = normalizePostcode(raw);
        // Longest prefix wins; on a tie (two towns sharing a postal area, e.g. Bradford / West Gwillimbury L3Z) the
        // zone that names the address's city wins.
        const namesCity = !!address.city && (normCity(z.name) === normCity(address.city) || z.cities.some((c) => normCity(c) === normCity(address.city)));
        if (p && pc.startsWith(p) && (!best || p.length > best.len || (p.length === best.len && namesCity && !best.namesCity))) best = { zone: z, len: p.length, namesCity };
      }
    }
    if (best) return { zone: best.zone, reason: `postal code ${pc.slice(0, 3)} ${pc.slice(3)}`.trim() + ` matches ${best.zone.name}` };
  }
  const city = normCity(address.city);
  if (city) {
    const z = active.find((x) => x.cities.some((c) => normCity(c) === city));
    if (z) return { zone: z, reason: `city matches ${z.name}` };
  }
  return null;
}

export interface DriverCandidate {
  id: number;
  name: string;
  isPrimary: boolean;
  activeDeliveries: number;
}

/** Primary driver of the zone first, then the least busy driver, then by name (stable). */
export function pickDriver(candidates: DriverCandidate[]): DriverCandidate | null {
  const sorted = [...candidates].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.activeDeliveries - b.activeDeliveries || a.name.localeCompare(b.name));
  return sorted[0] ?? null;
}

const ACTIVE: ('ASSIGNED' | 'PICKED_UP' | 'OUT_FOR_DELIVERY')[] = ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];

export async function loadZones(tx: Tx): Promise<ZoneDef[]> {
  const rows = await tx.deliveryZone.findMany({ orderBy: { id: 'asc' } });
  return rows.map((z) => ({ id: z.id, name: z.name, isActive: z.isActive, postcodePrefixes: toStringArray(z.postcodePrefixes), cities: toStringArray(z.cities) }));
}

/**
 * Computes and stores the zone + suggested driver for a delivery job from the order's delivery address.
 * Only a suggestion: nothing is assigned and no driver is notified until staff confirm.
 */
export async function refreshSuggestion(tx: Tx, jobId: number) {
  const job = await tx.deliveryJob.findUniqueOrThrow({ where: { id: jobId }, include: { order: { select: { deliveryAddress: true, customerRefId: true, customerPhone: true, customerEmail: true } } } });
  const addr = (job.order.deliveryAddress ?? {}) as Record<string, string>;
  const match = matchZone(await loadZones(tx), { postcode: addr.postcode, city: addr.city });
  let suggested: DriverCandidate | null = null;
  let reason = 'No delivery zone matches this address';
  const blocked = (await loadBlockList(tx)).match(job.order);
  if (blocked) {
    reason = 'Customer is blocked: no driver suggested';
  } else if (match) {
    const links = await tx.driverZone.findMany({ where: { zoneId: match.zone.id, driver: { employmentStatus: 'ACTIVE' } }, include: { driver: { select: { id: true, name: true } } } });
    const busy = links.length
      ? await tx.deliveryJob.groupBy({ by: ['driverId'], where: { driverId: { in: links.map((l) => l.driverId) }, status: { in: ACTIVE } }, _count: { _all: true } })
      : [];
    suggested = pickDriver(links.map((l) => ({ id: l.driver.id, name: l.driver.name, isPrimary: l.isPrimary, activeDeliveries: busy.find((b) => b.driverId === l.driverId)?._count._all ?? 0 })));
    reason = suggested ? `${match.reason}; ${suggested.isPrimary ? 'primary driver' : 'least busy driver'} (${suggested.activeDeliveries} active)` : `${match.reason}; no active driver in this zone`;
  }
  return tx.deliveryJob.update({
    where: { id: jobId },
    data: { zoneId: match?.zone.id ?? null, suggestedDriverId: suggested?.id ?? null, suggestionReason: reason.slice(0, 255) },
    include: { zone: { select: { id: true, name: true } }, suggestedDriver: { select: { id: true, name: true } } },
  });
}

/** Re-checks zone and suggested driver for every delivery still waiting for a driver (e.g. after an update). */
export async function refreshAllWaiting(prisma: { deliveryJob: Prisma.TransactionClient['deliveryJob']; $transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T> }) {
  const jobs = await prisma.deliveryJob.findMany({ where: { status: 'READY', driverId: null }, select: { id: true }, take: 200 });
  for (const j of jobs) await prisma.$transaction((tx) => refreshSuggestion(tx, j.id));
  return jobs.length;
}
