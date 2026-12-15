import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { P } from '../common/permissions';
import { idParam, ZodPipe } from '../common/validation';
import { CITY_POSTCODE_PREFIXES } from './city-postcodes';
import { cityZone, ensureCityZones, extraCities, saveExtraCities, syncWebsiteCities, websiteCities } from './website-cities';
import { loadZones, matchZone, normalizePostcode, refreshSuggestion, toStringArray } from './zones';

const prefixes = z.array(z.string().trim().min(1).max(7)).max(200).transform((a) => [...new Set(a.map(normalizePostcode).filter(Boolean))]);
const cities = z.array(z.string().trim().min(1).max(80)).max(50).transform((a) => [...new Set(a)]);
const zoneCreate = z.object({ name: z.string().trim().min(1).max(80), postcodePrefixes: prefixes.default([]), cities: cities.default([]) }).refine((z) => z.postcodePrefixes.length || z.cities.length, 'Give at least one postal-code prefix or city');
const zoneUpdate = z.object({ name: z.string().trim().min(1).max(80).optional(), postcodePrefixes: prefixes.optional(), cities: cities.optional(), isActive: z.boolean().optional() });
const extraCity = z.object({ city: z.string().trim().min(2).max(60), region: z.string().trim().min(2).max(80) });
const zoneDrivers = z.object({ drivers: z.array(z.object({ driverId: z.number().int().positive(), isPrimary: z.boolean().default(false) })).max(50) }).refine((b) => b.drivers.filter((d) => d.isPrimary).length <= 1, 'Only one primary driver per zone');

@Controller('delivery-zones')
export class ZonesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(P.DRIVERS_READ)
  async list() {
    const rows = await this.prisma.deliveryZone.findMany({ orderBy: { name: 'asc' }, include: { drivers: { include: { driver: { select: { id: true, name: true, employmentStatus: true } } } } } });
    const waiting = await this.prisma.deliveryJob.groupBy({ by: ['zoneId'], where: { status: 'READY' }, _count: { _all: true } });
    return {
      items: rows.map((z) => ({
        id: z.id,
        name: z.name,
        isActive: z.isActive,
        postcodePrefixes: toStringArray(z.postcodePrefixes),
        cities: toStringArray(z.cities),
        drivers: z.drivers.map((d) => ({ id: d.driver.id, name: d.driver.name, isPrimary: d.isPrimary, employmentStatus: d.driver.employmentStatus })).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name)),
        readyDeliveries: waiting.find((w) => w.zoneId === z.id)?._count._all ?? 0,
      })),
      unmatchedReadyDeliveries: waiting.find((w) => w.zoneId === null)?._count._all ?? 0,
    };
  }

  /** Cities with built-in postal areas: naming one of these in a zone covers the whole city. */
  @Get('presets')
  @RequirePermissions(P.DRIVERS_READ)
  presets() {
    return { items: Object.entries(CITY_POSTCODE_PREFIXES).map(([city, postcodePrefixes]) => ({ city, postcodePrefixes })) };
  }

  /**
   * Delivery cities shown on the website (read from its Delivery page), by region, each with its zone, the drivers
   * who cover it and deliveries waiting there. Used by the Zones screen and the Add / Edit driver screen.
   */
  @Get('website-cities')
  @RequirePermissions(P.DRIVERS_READ)
  async websiteCities() {
    const src = await websiteCities(this.prisma);
    const zones = await this.prisma.deliveryZone.findMany({ include: { drivers: { include: { driver: { select: { id: true, name: true, employmentStatus: true } } } } } });
    const waiting = await this.prisma.deliveryJob.groupBy({ by: ['zoneId'], where: { status: 'READY' }, _count: { _all: true } });
    const cityZoneIds = new Set<number>();
    const regions = src.regions.map((r) => ({
      region: r.region,
      cities: r.cities.map((city) => {
        const z = cityZone(zones, city);
        if (z) cityZoneIds.add(z.id);
        return {
          city,
          extra: src.extra.includes(city),
          zoneId: z?.id ?? null,
          drivers: (z?.drivers ?? []).filter((d) => d.driver.employmentStatus === 'ACTIVE').map((d) => ({ id: d.driver.id, name: d.driver.name, isPrimary: d.isPrimary })).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name)),
          readyDeliveries: z ? (waiting.find((w) => w.zoneId === z.id)?._count._all ?? 0) : 0,
        };
      }),
    }));
    return {
      regions,
      source: src.source,
      fetchedAt: src.fetchedAt,
      otherZoneIds: zones.filter((z) => !cityZoneIds.has(z.id)).map((z) => z.id),
      unmatchedReadyDeliveries: waiting.find((w) => w.zoneId === null)?._count._all ?? 0,
    };
  }

  /** Re-reads the website's Delivery page now and creates a zone for any new city. */
  @Post('website-cities/sync')
  @RequirePermissions(P.DRIVERS_MANAGE)
  async syncCities(@CurrentUser() u: AuthUser) {
    const r = await syncWebsiteCities(this.prisma);
    await this.audit.record({ actorUserId: u.id, action: 'zones.website_sync', entityType: 'delivery_zone', after: { ok: r.ok, created: r.created } });
    await this.refreshWaiting();
    return { ok: r.ok, created: r.created, error: r.error ?? null, cities: r.regions.reduce((a, x) => a + x.cities.length, 0) };
  }

  /** Adds a delivery city that the website's Delivery page does not list; it gets its own zone at once. */
  @Post('website-cities/extra')
  @RequirePermissions(P.DRIVERS_MANAGE)
  async addExtraCity(@CurrentUser() u: AuthUser, @Body(new ZodPipe(extraCity)) b: z.infer<typeof extraCity>) {
    const list = await extraCities(this.prisma);
    const all = (await websiteCities(this.prisma)).regions.flatMap((r) => r.cities);
    if (all.some((c) => c.toLowerCase() === b.city.toLowerCase())) throw new BadRequestException(`${b.city} is already in the list`);
    await saveExtraCities(this.prisma, [...list, { city: b.city, region: b.region }]);
    await ensureCityZones(this.prisma, (await websiteCities(this.prisma)).regions);
    await this.audit.record({ actorUserId: u.id, action: 'zones.city_add', entityType: 'delivery_zone', after: b });
    await this.refreshWaiting();
    return { ok: true };
  }

  /** Removes a city added in the app. Its zone stays (under "Other zones") so drivers and orders keep it. */
  @Delete('website-cities/extra/:city')
  @HttpCode(200)
  @RequirePermissions(P.DRIVERS_MANAGE)
  async removeExtraCity(@CurrentUser() u: AuthUser, @Param('city') city: string) {
    const list = await extraCities(this.prisma);
    const next = list.filter((e) => e.city.toLowerCase() !== city.trim().toLowerCase());
    if (next.length === list.length) throw new NotFoundException();
    await saveExtraCities(this.prisma, next);
    await this.audit.record({ actorUserId: u.id, action: 'zones.city_remove', entityType: 'delivery_zone', before: { city } });
    return { ok: true };
  }

  /** Preview which zone an address would fall into (for testing zone setup). */
  @Get('match')
  @RequirePermissions(P.DRIVERS_READ)
  async match(@Query('postcode') postcode?: string, @Query('city') city?: string) {
    const m = matchZone(await loadZones(this.prisma), { postcode, city });
    return m ? { zoneId: m.zone.id, zone: m.zone.name, reason: m.reason } : { zoneId: null, zone: null, reason: 'No zone matches' };
  }

  @Post()
  @RequirePermissions(P.DRIVERS_MANAGE)
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(zoneCreate)) b: z.infer<typeof zoneCreate>) {
    if (await this.prisma.deliveryZone.findUnique({ where: { name: b.name } })) throw new BadRequestException('A zone with this name already exists');
    const zone = await this.prisma.deliveryZone.create({ data: { name: b.name, postcodePrefixes: b.postcodePrefixes, cities: b.cities } });
    await this.audit.record({ actorUserId: u.id, action: 'zone.create', entityType: 'delivery_zone', entityId: zone.id, after: b });
    await this.refreshWaiting();
    return zone;
  }

  @Patch(':id')
  @RequirePermissions(P.DRIVERS_MANAGE)
  async update(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(zoneUpdate)) b: z.infer<typeof zoneUpdate>) {
    const before = await this.prisma.deliveryZone.findUnique({ where: { id } });
    if (!before) throw new NotFoundException();
    const zone = await this.prisma.deliveryZone.update({ where: { id }, data: b });
    await this.audit.record({ actorUserId: u.id, action: 'zone.update', entityType: 'delivery_zone', entityId: id, before, after: zone });
    await this.refreshWaiting();
    return zone;
  }

  /** Replaces the drivers who cover a zone. One of them may be the primary (suggested first). */
  @Put(':id/drivers')
  @RequirePermissions(P.DRIVERS_MANAGE)
  @HttpCode(200)
  async setDrivers(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(zoneDrivers)) b: z.infer<typeof zoneDrivers>) {
    if (!(await this.prisma.deliveryZone.findUnique({ where: { id } }))) throw new NotFoundException();
    const ids = [...new Set(b.drivers.map((d) => d.driverId))];
    if ((await this.prisma.driver.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown driver');
    const before = await this.prisma.driverZone.findMany({ where: { zoneId: id } });
    await this.prisma.$transaction(async (tx) => {
      await tx.driverZone.deleteMany({ where: { zoneId: id } });
      if (b.drivers.length) await tx.driverZone.createMany({ data: b.drivers.map((d) => ({ zoneId: id, driverId: d.driverId, isPrimary: d.isPrimary })), skipDuplicates: true });
      await this.audit.record({ actorUserId: u.id, action: 'zone.drivers', entityType: 'delivery_zone', entityId: id, before, after: b.drivers }, tx);
    });
    await this.refreshWaiting();
    return this.list();
  }

  /** Re-suggest drivers for deliveries still waiting for assignment after a zone change. */
  private async refreshWaiting() {
    const jobs = await this.prisma.deliveryJob.findMany({ where: { status: 'READY', driverId: null }, select: { id: true }, take: 200 });
    for (const j of jobs) await this.prisma.$transaction((tx) => refreshSuggestion(tx, j.id));
  }
}
