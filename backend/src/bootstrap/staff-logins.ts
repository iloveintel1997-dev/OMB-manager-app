import { PrismaService } from '../prisma/prisma.service';

/**
 * 0.3.6 first release of "Delete driver" turned off the login of any user linked to the deleted driver, even an
 * administrator. Turn those staff logins back on (once), and print a short status of staff logins for support.
 */
export async function repairStaffLogins(prisma: PrismaService): Promise<string[]> {
  const out: string[] = [];
  const staff = await prisma.user.findMany({
    where: { roles: { some: { role: { code: { in: ['ADMINISTRATOR', 'MANAGER', 'WAREHOUSE'] } } } } },
    select: { id: true, username: true, status: true, updatedAt: true, lockedUntil: true, failedLoginCount: true, roles: { select: { role: { select: { code: true } } } } },
  });
  const deletions = await prisma.auditLog.findMany({ where: { action: { in: ['driver.archive', 'driver.delete'] } }, select: { before: true, createdAt: true } });
  for (const u of staff) {
    const byDelete = deletions.some((a) => {
      const b = (a.before ?? {}) as { userId?: number };
      return b.userId === u.id;
    });
    // Before this fix the audit row did not name the user: a staff login turned off in the same moment as a
    // driver deletion was turned off by it.
    const sameMoment = deletions.some((a) => Math.abs(a.createdAt.getTime() - u.updatedAt.getTime()) < 10_000);
    if (u.status === 'DISABLED' && (byDelete || sameMoment)) {
      await prisma.user.update({ where: { id: u.id }, data: { status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null } });
      out.push(`re-enabled staff login #${u.id} (${u.username ?? 'no username'}) turned off by a driver deletion`);
    }
    const locked = u.lockedUntil && u.lockedUntil > new Date() ? ` locked until ${u.lockedUntil.toISOString()}` : '';
    out.push(`staff login #${u.id} ${u.username ?? '-'} ${u.status} roles=${u.roles.map((r) => r.role.code).join('+')} failed=${u.failedLoginCount}${locked}`);
  }
  return out;
}
