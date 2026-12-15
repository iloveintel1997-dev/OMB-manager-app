# Deployment guide – Hostinger Business

Status: **not deployed yet**. Steps marked 🔒 need Paul's explicit approval (production change).

## 0. Prerequisites
- Private GitHub repository containing this project (Hostinger deploys from GitHub).
- Approval for: creating `api.omybuds.com` (new DNS record), creating the MySQL database, creating the
  WooCommerce API key and webhooks on omybuds.com.

## 1. Database (hPanel › omybuds.com › Databases)
1. Create database `omybusiness` → full name `u219576370_omybusiness`, user `u219576370_omb_user`, strong password
   generated in hPanel (do not paste it in chat).
2. This is a new, separate database. The WordPress database is not touched.

## 2. Node.js web app 🔒 (creates DNS record api.omybuds.com)
1. hPanel › Websites › Add website › "Push your code, we host it" (Node.js) › GitHub › select the repo.
2. Domain: `api.omybuds.com` (subdomain of the existing domain; Hostinger adds the DNS record and SSL).
3. Build settings: Framework **NestJS** (or Other) · Root directory `backend` · Node **24.x** ·
   Install `npm ci` · Build `npm run build` (runs `prisma generate`, `prisma migrate deploy`, `tsc`; needs DATABASE_URL in the env vars) · Entry file `dist/main.js`. Use `npm run build:nodb` to compile without a database.
4. Environment variables: copy every key from `backend/.env.example`, fill real values in hPanel.
   Keep `WOO_WRITE_ENABLED=false` for the first release.
5. Deploy. Check build log, then `https://api.omybuds.com/health` → `{"status":"ok"}`.

## 3. Migrations and seed (automatic)
- `npm run build` runs `prisma migrate deploy` (additive migrations only; never `db push` on production).
- The server seeds roles, permissions and defaults after every start (idempotent).
- First administrator: in hPanel › Environment variables add `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`
  (at least 12 characters, typed by the owner), Redeploy, log in from the app and change the password,
  then delete both variables and Redeploy again.
- Hostinger starts `dist/main.js` through its own loader and requires `listen()` within 3 seconds, so
  `main.ts` must not use a `require.main === module` guard.

## 4. WooCommerce integration 🔒 (writes to omybuds.com configuration)
1. WP Admin › Users: create user `omb-integration` (role Shop Manager), strong password, no public posts.
2. WooCommerce › Settings › Advanced › REST API › Add key: user `omb-integration`, **Read** first
   (switch to Read/Write only when write-back is approved). Put key/secret into hPanel env vars.
3. Webhooks: either set `WOO_MANAGE_WEBHOOKS=true` (key must be Read/Write) and the next cron tick creates them,
   with `WOO_WEBHOOK_SECRET`, and shows the result under Website sync status; or add them by hand in
   WooCommerce › Settings › Advanced › Webhooks › Add (one per topic):
   `order.created`, `order.updated`, `order.deleted`, `product.created`, `product.updated`, `customer.updated`
   – Delivery URL `https://api.omybuds.com/webhooks/woocommerce`, Secret = `WOO_WEBHOOK_SECRET`, API version WP REST API v3.
4. Test first on the staging copy `honeydew-cat-294484.hostingersite.com` (point a second backend env or temporarily
   change `WOO_BASE_URL`), then on production.

## 5. Cron jobs
See `deployment/cron/hostinger-cron.md` (every minute tick + daily housekeeping).

## 6. Verification checklist after deploy
- `/health` OK, RSS < 256 MB.
- `/sync/status` shows `lastCronTickAt` within the last 2 minutes.
- Create no fake orders on production: wait for a real order or use staging. The order must appear in the app
  within ~1 minute; stock ledger shows one SALE movement per line.
- Hostinger Resources usage: compare CPU / memory / **IOPS** with the pre-deploy baseline in
  `documentation/audit/infrastructure-audit.md` for 7 days.

## 7. Rollback
- App: hPanel › Deployments › redeploy previous build (no data change).
- Integration: disable the webhooks in WooCommerce (one click each) and revoke the REST key. The website keeps working
  unchanged because it does not depend on the backend.
- Database: migrations are additive. Daily Hostinger backups + `mysqldump` before every migration:
  `mysqldump --single-transaction u219576370_omybusiness | gzip > ~/omb-private/backups/omb-$(date +\%F).sql.gz`
  (in a cron line, `%` must be escaped or put the command in a script file).

## 8. Backups & restore
- Hostinger daily backups include the new database.
- Restore: hPanel › Backups › Databases › select date, or `gunzip -c file.sql.gz | mysql u219576370_omybusiness`.

## In-app Android updates

The signed release APK and `latest.json` live in `backend/app-releases/` and ship with every backend deploy.
Signed-in users get `GET /app/latest` and `GET /app/download`; the app checks on launch (and from More →
Check for updates), verifies the SHA-256, then opens the Android installer (the person confirms once).

To publish: `cd android && scripts/publish-release.sh --bump "What changed"`, commit `backend/app-releases`,
push to main. Signing uses `android/keystore.properties` (untracked) and the release keystore, which is kept
outside Git. Losing that keystore means installed apps can no longer be updated in place: keep a backup.
