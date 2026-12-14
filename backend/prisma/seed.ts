/**
 * Idempotent seed: roles, permissions, expense categories, default settings and (optionally)
 * the first administrator. The admin password is never hard-coded: pass it via environment
 * variables for the single bootstrap run, then the user must change it at first login.
 *
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='…' npm run seed
 */
import 'reflect-metadata';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { mariadbConfigFromUrl } from '../src/prisma/prisma.service';
import { DEFAULT_ROLE_PERMISSIONS, ALL_PERMISSIONS, ROLE_CODES } from '../src/common/permissions';
import { hashPassword } from '../src/auth/auth.service';

const ROLE_NAMES: Record<string, string> = { ADMINISTRATOR: 'Administrator', MANAGER: 'Manager', WAREHOUSE: 'Warehouse', DRIVER: 'Driver' };
const EXPENSE_CATEGORIES: [string, string, boolean][] = [
  ['PRODUCT_COST', 'Product acquisition (tracked via COGS)', true],
  ['DRIVER', 'Driver compensation (manual)', true],
  ['FUEL', 'Fuel', true],
  ['PACKAGING', 'Packaging', true],
  ['ADVERTISING', 'Advertising', true],
  ['MARKETING', 'Marketing', true],
  ['HOSTING', 'Hosting', true],
  ['SOFTWARE', 'Software', true],
  ['STAFF', 'Staff', true],
  ['OTHER', 'Other operating', true],
  ['NON_OPERATING', 'Non-operating / additional', false],
];

export async function seed(prisma: PrismaClient) {
  for (const code of ALL_PERMISSIONS) await prisma.permission.upsert({ where: { code }, create: { code }, update: {} });
  const perms = await prisma.permission.findMany();
  for (const code of ROLE_CODES) {
    const role = await prisma.role.upsert({ where: { code }, create: { code, name: ROLE_NAMES[code], isSystem: true }, update: {} });
    const existing = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existing === 0 || code === 'ADMINISTRATOR') {
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      await prisma.rolePermission.createMany({ data: perms.filter((p) => (DEFAULT_ROLE_PERMISSIONS[code] as string[]).includes(p.code)).map((p) => ({ roleId: role.id, permissionId: p.id })) });
    }
  }
  for (const [code, name, isOperating] of EXPENSE_CATEGORIES) await prisma.expenseCategory.upsert({ where: { code }, create: { code, name, isOperating }, update: {} });
  for (const code of ['NEW', 'RETURNING', 'INACTIVE_90D']) await prisma.customerSegment.upsert({ where: { code }, create: { code, name: code }, update: {} });
  await prisma.businessSetting.upsert({ where: { key: 'inventory.mode' }, create: { key: 'inventory.mode', value: 'LEDGER' }, update: {} });
  await prisma.businessSetting.upsert({ where: { key: 'timezone' }, create: { key: 'timezone', value: 'America/Toronto' }, update: {} });
  await prisma.deliverySetting.upsert({ where: { key: 'push_completed_on_delivered' }, create: { key: 'push_completed_on_delivered', value: false }, update: {} });
  await prisma.deliverySetting.upsert({ where: { key: 'gps_tracking_enabled' }, create: { key: 'gps_tracking_enabled', value: false }, update: {} });

  const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
    const admin = await prisma.role.findUniqueOrThrow({ where: { code: 'ADMINISTRATOR' } });
    const exists = await prisma.user.findUnique({ where: { email } });
    if (!exists) {
      await prisma.user.create({ data: { email, displayName: 'Administrator', passwordHash: await hashPassword(password), mustChangePassword: true, roles: { create: { roleId: admin.id } } } });
      console.log(`Created administrator ${email}`);
    }
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(mariadbConfigFromUrl(url, 2)) });
  seed(prisma)
    .then(() => console.log('Seed complete'))
    .finally(() => prisma.$disconnect());
}
