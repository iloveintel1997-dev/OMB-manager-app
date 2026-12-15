import 'reflect-metadata';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { mariadbConfigFromUrl } from '../src/prisma/prisma.service';
import { seed } from '../src/bootstrap/seed';

export { seed };

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(mariadbConfigFromUrl(url, 2)) });
  seed(prisma)
    .then(() => console.log('Seed complete'))
    .finally(() => prisma.$disconnect());
}
