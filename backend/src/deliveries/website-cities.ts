import { Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { env } from '../config/env';
import { WEBSITE_CITIES } from './city-postcodes';
import { toStringArray } from './zones';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'systemSetting' | 'deliveryZone'>;
export interface CityRegion {
  region: string;
  cities: string[];
}

const SETTING = 'website.deliveryCities';
const norm = (v: string) => v.trim().toLowerCase();
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Reads the "Where We Deliver" block of the website's Delivery page: each <h3> is a region and the <li> items after
 * it are its cities, up to the next <h2>. Returns null when the block is missing or looks wrong.
 */
export function parseDeliveryCities(html: string): CityRegion[] | null {
  const start = html.search(/<h2[^>]*>[^<]*Where We Deliver/i);
  if (start < 0) return null;
  const afterHeading = html.indexOf('</h2>', start);
  const end = html.indexOf('<h2', afterHeading);
  const block = html.slice(afterHeading, end < 0 ? undefined : end);
  const regions: CityRegion[] = [];
  for (const m of block.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>|<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    if (m[1] != null) {
      const name = text(m[1]);
      if (name) regions.push({ region: name.slice(0, 80), cities: [] });
    } else if (m[2] != null && regions.length) {
      const city = text(m[2]);
      if (city && city.length <= 60 && !regions.at(-1)!.cities.some((c) => norm(c) === norm(city))) regions.at(-1)!.cities.push(city);
    }
  }
  const total = regions.reduce((a, r) => a + r.cities.length, 0);
  return total >= 3 && total <= 200 ? regions.filter((r) => r.cities.length) : null;
}

export interface ExtraCity {
  city: string;
  region: string;
}
const EXTRA_SETTING = 'delivery.extraCities';
/** Cities the owner delivers to that the website's Delivery page does not list (asked for on 2026-12-15). */
const DEFAULT_EXTRA: ExtraCity[] = [
  { city: 'Markham', region: 'York Region' },
  { city: 'West Gwillimbury', region: 'Simcoe County' },
  { city: 'Milton', region: 'Greater Toronto Area' },
];

/** Cities added in the app on top of the website's list. */
export async function extraCities(db: Db): Promise<ExtraCity[]> {
  const s = await db.systemSetting.findUnique({ where: { key: EXTRA_SETTING } });
  const v = s?.value as { cities?: ExtraCity[] } | null;
  return Array.isArray(v?.cities) ? v!.cities : DEFAULT_EXTRA;
}

export async function saveExtraCities(db: Db, cities: ExtraCity[]) {
  const value = { cities } as never;
  await db.systemSetting.upsert({ where: { key: EXTRA_SETTING }, create: { key: EXTRA_SETTING, value }, update: { value } });
}

/** Adds the extra cities into their regions (a new region is added at the end), skipping cities already listed. */
export function mergeExtraCities(regions: CityRegion[], extra: ExtraCity[]): { regions: CityRegion[]; added: string[] } {
  const out = regions.map((r) => ({ region: r.region, cities: [...r.cities] }));
  const added: string[] = [];
  for (const e of extra) {
    if (out.some((r) => r.cities.some((c) => norm(c) === norm(e.city)))) continue;
    let r = out.find((x) => norm(x.region) === norm(e.region));
    if (!r) out.push((r = { region: e.region, cities: [] }));
    r.cities.push(e.city);
    added.push(e.city);
  }
  return { regions: out, added };
}

/** The delivery cities: the website's Delivery page as last read (or the built-in copy), plus cities added in the app. */
export async function websiteCities(db: Db): Promise<{ regions: CityRegion[]; fetchedAt: string | null; source: 'website' | 'built-in'; extra: string[] }> {
  const s = await db.systemSetting.findUnique({ where: { key: SETTING } });
  const v = s?.value as { regions?: CityRegion[]; fetchedAt?: string } | null;
  const base = v?.regions?.length ? v.regions : WEBSITE_CITIES;
  const merged = mergeExtraCities(base, await extraCities(db));
  return { regions: merged.regions, fetchedAt: v?.fetchedAt ?? null, source: v?.regions?.length ? 'website' : 'built-in', extra: merged.added };
}

/** Zone that stands for a city: one named after it, else a zone listing only that city. */
export function cityZone<Z extends { name: string; cities: unknown }>(zones: Z[], city: string): Z | undefined {
  return zones.find((z) => norm(z.name) === norm(city)) ?? zones.find((z) => toStringArray(z.cities).length === 1 && toStringArray(z.cities).some((c) => norm(c) === norm(city)));
}

/** Makes sure every website city has its own active zone (named after the city, matching the city name). */
export async function ensureCityZones(db: Db, regions: CityRegion[]): Promise<{ created: string[] }> {
  const zones = await db.deliveryZone.findMany();
  const created: string[] = [];
  for (const city of regions.flatMap((r) => r.cities)) {
    const z = cityZone(zones, city);
    if (z) {
      const cities = toStringArray(z.cities);
      const fix = { ...(z.name !== city ? { name: city } : {}), ...(!cities.some((c) => norm(c) === norm(city)) ? { cities: [...cities, city] } : {}), ...(!z.isActive ? { isActive: true } : {}) };
      if (Object.keys(fix).length) await db.deliveryZone.update({ where: { id: z.id }, data: fix });
      continue;
    }
    zones.push(await db.deliveryZone.create({ data: { name: city.slice(0, 120), cities: [city], postcodePrefixes: [] } }));
    created.push(city);
  }
  return { created };
}

/**
 * Re-reads the Delivery page (one cached page request, at most daily from the cron) and updates the city list and
 * zones. Keeps the previous list if the page cannot be read.
 */
export async function syncWebsiteCities(db: Db): Promise<{ ok: boolean; regions: CityRegion[]; created: string[]; error?: string }> {
  const base = env().WOO_BASE_URL;
  let regions: CityRegion[] | null = null;
  let error: string | undefined;
  if (base) {
    try {
      const url = new URL(env().WEBSITE_DELIVERY_PAGE, base).toString();
      const res = await fetch(url, { headers: { 'User-Agent': 'OmybudsManager/1.0' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      regions = parseDeliveryCities(await res.text());
      if (!regions) error = 'Delivery page has no "Where We Deliver" list';
    } catch (e) {
      error = (e as Error).message.slice(0, 200);
    }
  }
  if (regions) await db.systemSetting.upsert({ where: { key: SETTING }, create: { key: SETTING, value: { regions, fetchedAt: new Date().toISOString() } as never }, update: { value: { regions, fetchedAt: new Date().toISOString() } as never } });
  else new Logger('WebsiteCities').warn(`Could not read delivery cities: ${error ?? 'no website'}`);
  const list = (await websiteCities(db)).regions;
  const { created } = await ensureCityZones(db, list);
  return { ok: !!regions, regions: list, created, error };
}
