# Omybuds Business Manager

Internal business management system for Omybuds: Android app (staff + driver mode) and a NestJS REST API
that integrates with the existing WooCommerce store at omybuds.com. Runs on the existing Hostinger Business plan
(no VPS): Node.js web app + MySQL + cron.

| Folder | Content | Status |
|---|---|---|
| `backend/` | NestJS 12 API, Prisma 7 schema & migrations, tests | Implemented, 51 tests passing locally, **not deployed** |
| `android/` | Kotlin / Jetpack Compose app | Not started |
| `documentation/` | Audit reports, architecture, API, deployment, security, dev log | In progress |
| `deployment/` | Hostinger cron configuration | Draft |

## Backend quick start (local)
```bash
cd backend
cp .env.example .env            # set DATABASE_URL to a local MySQL/MariaDB, secrets ≥ 32 chars
npm ci
npx prisma migrate deploy && npx prisma generate
SEED_ADMIN_EMAIL=admin@example.com SEED_ADMIN_PASSWORD='a-long-password' npm run seed
npm run build && npm start      # http://localhost:3000/health
npm test                        # requires Node ≥ 24.9 and a MySQL test database
```
Never commit `.env`, keystores or Firebase service accounts.
