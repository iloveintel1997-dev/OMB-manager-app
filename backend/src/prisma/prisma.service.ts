import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';
import { env } from '../config/env';

/** Parses mysql://user:pass@host:port/db into the mariadb driver config. */
export function mariadbConfigFromUrl(url: string, connectionLimit: number) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit,
    // Keep idle connections low on shared hosting.
    idleTimeout: 60,
    timezone: 'Z',
    // Match the tables (utf8mb4_unicode_ci) so text comparisons never mix collations.
    charset: 'utf8mb4',
    collation: 'UTF8MB4_UNICODE_CI',
  };
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    const e = env();
    super({ adapter: new PrismaMariaDb(mariadbConfigFromUrl(e.DATABASE_URL, e.DB_POOL_MAX)) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
