import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './config/env';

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
}

if (require.main === module) {
  bootstrap().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}
