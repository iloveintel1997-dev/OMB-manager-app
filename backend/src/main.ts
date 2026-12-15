import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Hostinger writes the panel's environment variables to backend/.env at build time.
// Load it if present; variables already set in the process environment win.
for (const file of [join(__dirname, '..', '.env'), join(process.cwd(), '.env')]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './config/env';
import { PrismaService } from './prisma/prisma.service';
import { seed } from './bootstrap/seed';
import { handleWebsiteSwitch, resetStockOnce } from './bootstrap/website-switch';
import { repairStaffLogins } from './bootstrap/staff-logins';
import { linkDriverSheetsOnce } from './bootstrap/driver-sheet-links';
import { refreshAllWaiting } from './deliveries/zones';
import { ensureCityZones, websiteCities } from './deliveries/website-cities';
import { ProductSyncService } from './synchronization/product-sync.service';

export async function createApp(): Promise<NestExpressApplication> {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // required for WooCommerce webhook HMAC verification
    logger: e.NODE_ENV === 'production' ? ['error', 'warn', 'log'] : ['error', 'warn', 'log', 'debug'],
    bodyParser: true,
  });
  if (e.TRUST_PROXY) app.set('trust proxy', 1); // Hostinger terminates TLS in front of the Node app
  app.use(helmet());
  app.useBodyParser('json', { limit: '2mb' });
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const e = env();
  const app = await createApp();
  await app.listen(e.PORT);
  // eslint-disable-next-line no-console
  console.log(`OMB backend listening on ${e.PORT} (dist=${__dirname}, cwd=${process.cwd()})`);
  // Idempotent: roles, permissions, defaults and (if SEED_ADMIN_* are set) the first administrator.
  // Runs after listen() so the host's startup check is not delayed.
  try {
    await seed(app.get(PrismaService) as never);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Startup seed failed', err instanceof Error ? err.message : err);
  }
  // Zone rules can change between versions (e.g. built-in city postal areas): re-check waiting deliveries.
  try {
    // Every delivery city (website list + cities added in the app) has its own zone.
    await ensureCityZones(app.get(PrismaService), (await websiteCities(app.get(PrismaService))).regions);
    await refreshAllWaiting(app.get(PrismaService) as never);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Startup zone refresh failed', err instanceof Error ? err.message : err);
  }
  // Pointed at another website (e.g. staging copy → live shop): clear the old site's data once and re-import.
  try {
    const sw = await handleWebsiteSwitch(app.get(PrismaService));
    // eslint-disable-next-line no-console
    if (sw.switched) console.log(`Website switched from ${sw.from} to ${sw.to}: old website data cleared, fresh import queued`);
    if (await resetStockOnce(app.get(PrismaService))) console.log('Stock reset to 0 for the live start: the owner counts stock in the app');
    for (const line of await repairStaffLogins(app.get(PrismaService))) console.log(line);
    for (const line of await linkDriverSheetsOnce(app.get(PrismaService))) console.log(line);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Website switch check failed', err instanceof Error ? err.message : err);
  }
  // Weight products (1/4 oz, 1 oz, 7 g …) share one gram pool per product: create any that are missing.
  try {
    const r = await app.get(ProductSyncService).rebuildWeightPools();
    // eslint-disable-next-line no-console
    if (r.pools) console.log(`Weight stock pools checked: ${r.pools} products`);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Startup weight pool check failed', err instanceof Error ? err.message : err);
  }
}

// Hostinger starts the entry file through its own loader, so a `require.main === module`
// guard never fires there. Start unconditionally, except inside Jest.
if (!process.env.JEST_WORKER_ID) {
  bootstrap().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}
