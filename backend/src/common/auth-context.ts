import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PermissionCode } from './permissions';

export interface AuthUser {
  id: number;
  email: string;
  roles: string[];
  permissions: PermissionCode[];
  driverId: number | null;
}

export interface AccessTokenClaims {
  sub: number;
  email: string;
  roles: string[];
  perms: PermissionCode[];
  drv: number | null;
}

export type AuthedRequest = Request & { user?: AuthUser; requestId?: string };

const IS_PUBLIC = 'omb:isPublic';
const REQUIRED_PERMS = 'omb:requiredPerms';

/** Marks a route as not requiring a JWT (login, refresh, webhooks with their own auth, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Requires ALL listed permissions. */
export const RequirePermissions = (...perms: PermissionCode[]) => SetMetadata(REQUIRED_PERMS, perms);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.user) throw new UnauthorizedException();
  return req.user;
});

/** Global guard: validates the bearer access token, then checks route permissions. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Missing bearer token');

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    req.user = {
      id: claims.sub,
      email: claims.email,
      roles: claims.roles,
      permissions: claims.perms,
      driverId: claims.drv,
    };

    const required = this.reflector.getAllAndOverride<PermissionCode[]>(REQUIRED_PERMS, targets) ?? [];
    const missing = required.filter((p) => !claims.perms.includes(p));
    if (missing.length) throw new ForbiddenException('Insufficient permissions');
    return true;
  }
}

export function hasPermission(user: AuthUser, perm: PermissionCode): boolean {
  return user.permissions.includes(perm);
}
