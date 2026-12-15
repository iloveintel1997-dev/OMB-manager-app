import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { hashPassword } from '../../src/auth/auth.service';
import { computeWooSignature } from '../../src/woocommerce/woo-signature';
import { seed } from '../../prisma/seed';
import { PrismaClient } from '../../src/generated/prisma/client';
import { resetEnvCache } from '../../src/config/env';

export interface Harness {
  app: NestExpressApplication;
  prisma: PrismaService;
  http: () => ReturnType<typeof request>;
  tokens: Record<'admin' | 'manager' | 'warehouse' | 'driver' | 'driver2', string>;
  driverIds: { driver: number; driver2: number };
  close: () => Promise<void>;
}

export const PASSWORD = 'correct-horse-battery-staple';

export async function resetDatabase(prisma: PrismaService) {
  const tables = await prisma.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'`;
  // Session variables are per connection: run everything on one pooled connection.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables) await tx.$executeRawUnsafe(`DELETE FROM \`${t}\``);
    await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
  }, { timeout: 30000 });
}

export async function createHarness(envOverrides: Record<string, string> = {}): Promise<Harness> {
  Object.assign(process.env, envOverrides);
  resetEnvCache();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: ['error'] });
  await app.init();
  const prisma = app.get(PrismaService);
  try {
    await resetDatabase(prisma);
    await seed(prisma as unknown as PrismaClient);
  } catch (err) {
    await app.close();
    throw err;
  }

  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.code, r.id]));
  const hash = await hashPassword(PASSWORD);
  const mk = (email: string, role: string) => prisma.user.create({ data: { email, displayName: email.split('@')[0], passwordHash: hash, roles: { create: { roleId: roles[role] } } } });
  await mk('admin@test.local', 'ADMINISTRATOR');
  await mk('manager@test.local', 'MANAGER');
  await mk('warehouse@test.local', 'WAREHOUSE');
  const d1u = await mk('driver@test.local', 'DRIVER');
  const d2u = await mk('driver2@test.local', 'DRIVER');
  const d1 = await prisma.driver.create({ data: { name: 'Driver One', userId: d1u.id } });
  const d2 = await prisma.driver.create({ data: { name: 'Driver Two', userId: d2u.id } });

  const http = () => request(app.getHttpServer());
  const login = async (email: string) => (await http().post('/auth/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken as string;
  const tokens = {
    admin: await login('admin@test.local'),
    manager: await login('manager@test.local'),
    warehouse: await login('warehouse@test.local'),
    driver: await login('driver@test.local'),
    driver2: await login('driver2@test.local'),
  };
  return { app, prisma, http, tokens, driverIds: { driver: d1.id, driver2: d2.id }, close: () => app.close() };
}

export function signedWebhook(h: Harness, topic: string, payload: unknown, secret = process.env.WOO_WEBHOOK_SECRET!) {
  const raw = Buffer.from(JSON.stringify(payload));
  return h
    .http()
    .post('/webhooks/woocommerce')
    .set('Content-Type', 'application/json')
    .set('X-WC-Webhook-Topic', topic)
    .set('X-WC-Webhook-Signature', computeWooSignature(raw, secret))
    .set('X-WC-Webhook-Delivery-ID', String(Math.random()).slice(2, 12))
    .send(raw.toString('utf8'));
}

export async function tick(h: Harness) {
  return (await h.http().post('/internal/cron/tick').set('X-Cron-Secret', process.env.CRON_SECRET!).expect(200)).body;
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** A stock item the owner has already counted (stock is only deducted from counted items). */
export async function countedItem(h: Harness, wcProductId: number, wcVariationId: number, onHand = 0) {
  const item = await h.prisma.inventoryItem.upsert({
    where: { wcProductId_wcVariationId: { wcProductId, wcVariationId } },
    create: { wcProductId, wcVariationId, label: `Item ${wcProductId}/${wcVariationId}`, onHand },
    update: { onHand },
  });
  await h.prisma.inventoryMovement.create({ data: { inventoryItemId: item.id, type: 'OPENING_BALANCE', quantityDelta: onHand, balanceAfter: onHand, reference: `test-count:${item.id}:${Date.now()}`, createdAt: new Date('2026-01-01') } });
  return item;
}
