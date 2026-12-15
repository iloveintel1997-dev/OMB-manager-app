import { PrismaService } from '../prisma/prisma.service';
import { googleSheetId } from '../inventory/driver-sheet-sync';

/**
 * The drivers' Google Sheets Paul sent (2026-12-16), linked once to the matching driver by name so the owner does not
 * have to paste them. A sheet is linked only when a driver matches, that driver's stock has no sheet yet, and the
 * sheet is not linked anywhere else; sheets whose driver does not exist yet are tried again at the next start.
 * Anything linked here can be changed or unlinked in the app (Drivers → driver → Inventory → Google Sheet).
 */
const SHEETS: { title: string; url: string; names: string[] }[] = [
  { title: 'UNCLE', url: 'https://docs.google.com/spreadsheets/d/1U0rLm_4yip_4x3Br6hqB4lHN5chVgCof33W0O0FQ10A/edit', names: ['van le', 'vanle', 'uncle', 'van'] },
  { title: 'Barrie Inventory', url: 'https://docs.google.com/spreadsheets/d/1Dhrp_8Ns6925Xb2UtIn5LFZIb32s3AJsxJQRpRkVQqQ/edit', names: ['linh', 'sam', 'barrie'] },
  { title: 'JOSH', url: 'https://docs.google.com/spreadsheets/d/1_kg1SFRx7mFkXZ__ddJ4xeipDjpe1M4Uva1KUNLrftI/edit', names: ['josh'] },
  { title: 'East Personal', url: 'https://docs.google.com/spreadsheets/d/1FDu1gpugin2I_Na6xR9SG-5XJ0ioaED_W3IcOOTLFOQ/edit', names: ['duy', 'hoa', 'east'] },
  { title: 'Lance Personal', url: 'https://docs.google.com/spreadsheets/d/14b59FvEFnVE8n8mGZokY-QfwHVN6vV7TjzUy1f46gZs/edit', names: ['lance', 'karma'] },
];
const KEY = 'driverSheets.bootstrap.v1';

const words = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const nameMatches = (driverName: string, key: string) => ` ${words(driverName)} `.includes(` ${key} `);

export async function linkDriverSheetsOnce(prisma: PrismaService): Promise<string[]> {
  const setting = await prisma.systemSetting.findUnique({ where: { key: KEY } });
  const done = new Set<string>(((setting?.value as { done?: string[] } | null)?.done) ?? []);
  if (SHEETS.every((s) => done.has(s.title))) return [];
  const drivers = await prisma.driver.findMany({ where: { employmentStatus: { not: 'TERMINATED' } }, select: { id: true, name: true, stockHolderId: true, sheetUrl: true }, orderBy: { id: 'asc' } });
  const linkedIds = new Set(drivers.map((d) => (d.sheetUrl ? googleSheetId(d.sheetUrl) : null)).filter(Boolean));
  const log: string[] = [];
  for (const s of SHEETS) {
    if (done.has(s.title)) continue;
    const id = googleSheetId(s.url);
    if (linkedIds.has(id)) {
      done.add(s.title);
      continue;
    }
    // First name key that matches wins (e.g. "van le" before a lone "van").
    let match: (typeof drivers)[number] | undefined;
    for (const k of s.names) {
      match = drivers.find((d) => nameMatches(d.name, k));
      if (match) break;
    }
    if (!match) {
      log.push(`[sheets] ${s.title}: no driver with a matching name yet`);
      continue;
    }
    const holderId = match.stockHolderId ?? match.id;
    const holder = drivers.find((d) => d.id === holderId);
    if (holder?.sheetUrl) {
      log.push(`[sheets] ${s.title}: ${holder.name} already has a sheet, skipped`);
      done.add(s.title);
      continue;
    }
    await prisma.driver.update({ where: { id: holderId }, data: { sheetUrl: s.url, sheetHash: null, sheetError: null } });
    if (holder) holder.sheetUrl = s.url;
    linkedIds.add(id);
    done.add(s.title);
    await prisma.auditLog.create({ data: { action: 'driver.sheet.link', entityType: 'driver', entityId: String(holderId), after: { url: s.url, by: 'startup', sheet: s.title } } });
    log.push(`[sheets] ${s.title} linked to driver #${holderId} ${holder?.name ?? match.name}`);
  }
  const value = { done: [...done], at: new Date().toISOString() };
  await prisma.systemSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return log;
}
