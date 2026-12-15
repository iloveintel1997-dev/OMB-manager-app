import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthModule } from '../auth/auth.module';
import { AuthService, hashPassword } from '../auth/auth.service';
import { passwordPolicy } from '../auth/auth.module';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth-context';
import { ALL_PERMISSIONS, P, ROLE_CODES } from '../common/permissions';
import { idParam, paginationSchema, ZodPipe } from '../common/validation';

/** Sign-in name: 3-60 letters, digits, dot, dash or underscore (stored lowercase). */
const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,60}$/, 'Username: 3-60 letters, digits, . _ or -');
const createUserSchema = z.object({
  /** Optional when a username is given. */
  email: z.email().max(191).optional(),
  username: usernameSchema.optional(),
  displayName: z.string().min(1).max(120),
  phone: z.string().max(40).optional(),
  temporaryPassword: passwordPolicy,
  roles: z.array(z.enum(ROLE_CODES)).min(1),
}).refine((b) => b.email || b.username, 'Give an email or a username');
const updateUserSchema = z.object({
  username: usernameSchema.nullable().optional(),
  displayName: z.string().min(1).max(120).optional(),
  phone: z.string().max(40).nullable().optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roles: z.array(z.enum(ROLE_CODES)).min(1).optional(),
});
const rolePermsSchema = z.object({ permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) });

const publicUser = { id: true, email: true, username: true, displayName: true, phone: true, status: true, lastLoginAt: true, createdAt: true, roles: { select: { role: { select: { code: true } } } } } as const;

@Controller()
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  @Get('users')
  @RequirePermissions(P.USERS_MANAGE)
  async list(@Query(new ZodPipe(paginationSchema)) q: z.infer<typeof paginationSchema>) {
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ select: publicUser, orderBy: { id: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.user.count(),
    ]);
    return { items: items.map(flatten), total, page: q.page, pageSize: q.pageSize };
  }

  @Post('users')
  @RequirePermissions(P.USERS_MANAGE)
  async create(@CurrentUser() actor: AuthUser, @Body(new ZodPipe(createUserSchema)) body: z.infer<typeof createUserSchema>) {
    // Accounts without an email get an internal placeholder (the email column is the unique key).
    const email = (body.email ?? `${body.username}@no-email.omybuds.local`).toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new BadRequestException('Email already in use');
    if (body.username && (await this.prisma.user.findUnique({ where: { username: body.username } }))) throw new BadRequestException('Username already in use');
    const roles = await this.prisma.role.findMany({ where: { code: { in: body.roles } } });
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email,
          username: body.username ?? null,
          displayName: body.displayName,
          phone: body.phone,
          passwordHash: await hashPassword(body.temporaryPassword),
          mustChangePassword: true,
          roles: { create: roles.map((r) => ({ roleId: r.id, grantedBy: actor.id })) },
        },
        select: publicUser,
      });
      await this.audit.record({ actorUserId: actor.id, action: 'user.create', entityType: 'user', entityId: u.id, after: { email, username: body.username, roles: body.roles } }, tx);
      return u;
    });
    return flatten(user);
  }

  @Patch('users/:id')
  @RequirePermissions(P.USERS_MANAGE)
  async update(@CurrentUser() actor: AuthUser, @Param('id', new ZodPipe(idParam)) id: number, @Body(new ZodPipe(updateUserSchema)) body: z.infer<typeof updateUserSchema>) {
    const before = await this.prisma.user.findUnique({ where: { id }, select: publicUser });
    if (!before) throw new NotFoundException();
    if (id === actor.id && (body.status === 'DISABLED' || (body.roles && !body.roles.includes('ADMINISTRATOR') && actor.roles.includes('ADMINISTRATOR')))) {
      throw new BadRequestException('You cannot disable or demote your own account');
    }
    if (body.username && (await this.prisma.user.findFirst({ where: { username: body.username, id: { not: id } } }))) throw new BadRequestException('Username already in use');
    const after = await this.prisma.$transaction(async (tx) => {
      if (body.roles) {
        const roles = await tx.role.findMany({ where: { code: { in: body.roles } } });
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, grantedBy: actor.id })) });
      }
      const u = await tx.user.update({ where: { id }, data: { displayName: body.displayName, phone: body.phone, status: body.status, username: body.username }, select: publicUser });
      await this.audit.record({ actorUserId: actor.id, action: 'user.update', entityType: 'user', entityId: id, before: flatten(before), after: flatten(u) }, tx);
      return u;
    });
    // Permission or status change: force re-login so new access tokens carry new claims.
    if (body.roles || body.status === 'DISABLED') await this.auth.revokeAllForUser(id, 'authorization_changed');
    return flatten(after);
  }

  @Get('roles')
  @RequirePermissions(P.USERS_MANAGE)
  async roles() {
    const roles = await this.prisma.role.findMany({ include: { permissions: { include: { permission: true } } }, orderBy: { id: 'asc' } });
    return { items: roles.map((r) => ({ code: r.code, name: r.name, permissions: r.permissions.map((p) => p.permission.code) })), allPermissions: ALL_PERMISSIONS };
  }

  @Patch('roles/:code/permissions')
  @RequirePermissions(P.USERS_MANAGE)
  async setRolePermissions(@CurrentUser() actor: AuthUser, @Param('code') code: string, @Body(new ZodPipe(rolePermsSchema)) body: z.infer<typeof rolePermsSchema>) {
    const role = await this.prisma.role.findUnique({ where: { code }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw new NotFoundException();
    if (role.code === 'ADMINISTRATOR') throw new BadRequestException('Administrator permissions are fixed');
    const perms = await this.prisma.permission.findMany({ where: { code: { in: body.permissions } } });
    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      await this.audit.record({ actorUserId: actor.id, action: 'role.permissions.update', entityType: 'role', entityId: role.code, before: role.permissions.map((p) => p.permission.code), after: body.permissions }, tx);
    });
    return { code, permissions: body.permissions };
  }
}

function flatten<T extends { roles: { role: { code: string } }[] }>(u: T) {
  return { ...u, roles: u.roles.map((r) => r.role.code) };
}

@Module({ imports: [AuthModule], controllers: [UsersController] })
export class UsersModule {}
