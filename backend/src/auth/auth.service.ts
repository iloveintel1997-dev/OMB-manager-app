import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { env } from '../config/env';
import { AccessTokenClaims } from '../common/auth-context';
import { PermissionCode } from '../common/permissions';

const ARGON2_OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const; // OWASP minimum for argon2id
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: { id: number; email: string; displayName: string; roles: string[]; permissions: PermissionCode[]; driverId: number | null; mustChangePassword: boolean };
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
  deviceName?: string | null;
}

/** Support log for refused sign-ins (no passwords, emails masked). Shown in hPanel runtime logs. */
function authLog(line: string) {
  // eslint-disable-next-line no-console
  console.warn(`[auth] ${line}`);
}
function refreshRefused(reason: string) {
  authLog(`session refresh refused: ${reason}`);
  return new UnauthorizedException(reason);
}
function maskId(id: string) {
  const [name, domain] = id.split('@');
  return domain ? `${name.slice(0, 2)}***@${domain}` : `${id.slice(0, 2)}***`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  /** Signs in with an email or a username. */
  async login(email: string, password: string, client: ClientInfo): Promise<TokenPair> {
    const id = email.trim().toLowerCase();
    const user = id.includes('@') ? await this.prisma.user.findUnique({ where: { email: id } }) : await this.prisma.user.findUnique({ where: { username: id } });
    // Constant-ish work even when the user does not exist.
    if (!user) {
      await hashPassword(password);
      authLog(`sign-in refused: no account "${maskId(id)}"`);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.status !== 'ACTIVE') {
      authLog(`sign-in refused: account #${user.id} is disabled`);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenException('Account temporarily locked. Try again later.');
    }
    const ok = await verify(user.passwordHash, password);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        },
      });
      authLog(`sign-in refused: wrong password for account #${user.id} (attempt ${failed})`);
      await this.audit.record({ actorUserId: user.id, action: 'auth.login_failed', entityType: 'user', entityId: user.id, ipAddress: client.ip });
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await this.audit.record({ actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, ipAddress: client.ip });
    return this.issueTokens(user.id, randomUUID(), client);
  }

  /**
   * Refresh-token rotation with reuse detection: a refresh token can be used once.
   * Presenting an already-used token revokes the whole family (likely theft).
   */
  async refresh(refreshToken: string, client: ClientInfo): Promise<TokenPair> {
    const tokenHash = sha256Hex(refreshToken);
    const session = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: tokenHash } });
    if (!session) throw refreshRefused('Invalid refresh token');

    if (session.usedAt || session.revokedAt) {
      await this.prisma.userSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'reuse_detected' },
      });
      await this.audit.record({ actorUserId: session.userId, action: 'auth.refresh_reuse_detected', entityType: 'user_session', entityId: session.familyId, ipAddress: client.ip });
      throw refreshRefused('Refresh token already used');
    }
    if (session.expiresAt < new Date()) throw refreshRefused('Refresh token expired');

    // Atomic claim: only one concurrent refresh can mark this row as used.
    const claimed = await this.prisma.userSession.updateMany({
      where: { id: session.id, usedAt: null, revokedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw refreshRefused('Refresh token already used');

    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || user.status !== 'ACTIVE') throw refreshRefused('Account disabled');
    return this.issueTokens(user.id, session.familyId, client);
  }

  async logout(refreshToken: string): Promise<void> {
    const s = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: sha256Hex(refreshToken) } });
    if (!s) return;
    await this.prisma.userSession.updateMany({
      where: { familyId: s.familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'logout' },
    });
  }

  async revokeAllForUser(userId: number, reason: string): Promise<void> {
    await this.prisma.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
  }

  async changePassword(userId: number, current: string, next: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verify(user.passwordHash, current))) throw new UnauthorizedException('Invalid credentials');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
    await this.revokeAllForUser(userId, 'password_changed');
    await this.audit.record({ actorUserId: userId, action: 'auth.password_changed', entityType: 'user', entityId: userId });
  }

  async loadAuthorization(userId: number) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } }, driver: true },
    });
    const roles = user.roles.map((r) => r.role.code);
    const permissions = [...new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code)))] as PermissionCode[];
    return { user, roles, permissions, driverId: user.driver?.id ?? null };
  }

  private async issueTokens(userId: number, familyId: string, client: ClientInfo): Promise<TokenPair> {
    const e = env();
    const { user, roles, permissions, driverId } = await this.loadAuthorization(userId);
    const claims: AccessTokenClaims = { sub: user.id, email: user.email, roles, perms: permissions, drv: driverId };
    const accessToken = await this.jwt.signAsync(claims, { expiresIn: e.JWT_ACCESS_TTL_SECONDS, algorithm: 'HS256' });

    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + e.REFRESH_TOKEN_TTL_DAYS * 86400_000);
    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        familyId,
        refreshTokenHash: sha256Hex(refreshToken),
        expiresAt,
        ipAddress: client.ip ?? null,
        userAgent: client.userAgent?.slice(0, 255) ?? null,
        deviceName: client.deviceName?.slice(0, 120) ?? null,
      },
    });
    return {
      accessToken,
      accessTokenExpiresIn: e.JWT_ACCESS_TTL_SECONDS,
      refreshToken,
      refreshTokenExpiresAt: expiresAt.toISOString(),
      user: { id: user.id, email: user.email, displayName: user.displayName, roles, permissions, driverId, mustChangePassword: user.mustChangePassword },
    };
  }
}
