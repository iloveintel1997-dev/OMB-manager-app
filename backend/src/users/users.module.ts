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

const createUserSchema = z.object({
  email: z.email().max(191),
  displayName: z.string().min(1).max(120),
  phone: z.string().max(40).optional(),
  temporaryPassword: passwordPolicy,
  roles: z.array(z.enum(ROLE_CODES)).min(1),
});
const updateUserSchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  phone: z.string().max(40).nullable().optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roles: z.array(z.enum(ROLE_CODES)).min(1).optional(),
});
const rolePermsSchema = z.object({ permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) });

const publicUser = { id: true, email: true, displayName: true, phone: true, status: true, lastLoginAt: true, createdAt: true, roles: { select: { role: { select: { code: true } } } } } as const;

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
    const email = body.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new BadRequestException('Email already in use');
    const roles = await this.prisma.role.findMany({ where: { code: { in: body.roles } } });
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email,
          displayName: body.displayName,
          phone: body.phone,
          passwordHash: await hashPassword(body.temporaryPassword),
          mustChangePassword: true,
          roles: { create: roles.map((r) => ({ roleId: r.id, grantedBy: actor.id })) },
        },
        select: publicUser,
      });
      await this.audit.record({ actorUserId: actor.id, action: 'user.create', entityType: 'user', entityId: u.id, after: { email, roles: body.roles } }, tx);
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
    const after = await this.prisma.$transaction(async (tx) => {
      if (body.roles) {
        const roles = await tx.role.findMany({ where: { code: { in: body.roles } } });
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, grantedBy: actor.id })) });
      }
      const u = await tx.user.update({ where: { id }, data: { displayName: body.displayName, phone: body.phone, status: body.status }, select: publicUser });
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
