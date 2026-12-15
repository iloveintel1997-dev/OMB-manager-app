/**
 * Idempotent seed: roles, permissions, expense categories, default settings and (optionally)
 * the first administrator. The admin password is never hard-coded: pass it via environment
 * variables for the single bootstrap run, then the user must change it at first login.
 *
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='…' npm run seed
 *
 * The server also runs it once after every start (see main.ts), so on Hostinger the first
 * administrator is created by setting SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in hPanel and
 * redeploying. Remove both variables after the first login.
 */
import 'reflect-metadata';
import { PrismaClient } from '../generated/prisma/client';
import { DEFAULT_ROLE_PERMISSIONS, ALL_PERMISSIONS, ROLE_CODES } from '../common/permissions';
import { createHash } from 'node:crypto';
import { hashPassword } from '../auth/auth.service';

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
      console.log("Created the first administrator account");
    }
  }
  await resetPasswordFromEnv(prisma);
  // The owner signs in with "admin" as well as the email: give the first administrator that username once.
  if (!(await prisma.user.findUnique({ where: { username: 'admin' } }))) {
    const first = await prisma.user.findFirst({ where: { username: null, status: 'ACTIVE', roles: { some: { role: { code: 'ADMINISTRATOR' } } } }, orderBy: { id: 'asc' } });
    if (first) {
      await prisma.user.update({ where: { id: first.id }, data: { username: 'admin' } });
      console.log('The first administrator can now also sign in with the username "admin"');
    }
  }
}

/**
 * Forgotten password, set from hPanel: ADMIN_RESET_EMAIL + ADMIN_RESET_PASSWORD (12+ characters).
 * Applied once per value (a fingerprint is stored, never the password), then the person must pick a
 * new password at sign-in. Unlocks the account and signs out all devices. Remove both variables afterwards.
 */
export async function resetPasswordFromEnv(prisma: PrismaClient) {
  const email = process.env.ADMIN_RESET_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_RESET_PASSWORD;
  if (!email || !password) return;
  if (password.length < 12) {
    console.error('Password reset skipped: ADMIN_RESET_PASSWORD must be at least 12 characters');
    return;
  }
  const fingerprint = createHash('sha256').update(`${email}\n${password}`).digest('hex');
  const key = 'auth.passwordReset.lastApplied';
  const last = await prisma.systemSetting.findUnique({ where: { key } });
  if ((last?.value as { fingerprint?: string } | null)?.fingerprint === fingerprint) {
    console.log('Password reset was already applied earlier: remove the ADMIN_RESET_* variables');
    return;
  }
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    console.error('Password reset skipped: no account with ADMIN_RESET_EMAIL');
    return;
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } }),
    prisma.userSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'password_reset' } }),
    prisma.systemSetting.upsert({ where: { key }, create: { key, value: { fingerprint, at: new Date().toISOString() } }, update: { value: { fingerprint, at: new Date().toISOString() } } }),
    prisma.auditLog.create({ data: { actorUserId: null, action: 'auth.password_reset_env', entityType: 'user', entityId: String(user.id) } }),
  ]);
  console.log('Password reset applied from ADMIN_RESET_* variables: remove them now');
}
