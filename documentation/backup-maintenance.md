# Backup, restore and maintenance

## What to back up
| Data | Where | How |
|---|---|---|
| Business Manager database | Hostinger MySQL `u219576370_omb…` | Hostinger daily backups + weekly manual export (hPanel → Databases → phpMyAdmin → Export, or `mysqldump --single-transaction`) |
| Receipts uploaded to the API | `backend/storage/receipts/` on the Node app | Included in Hostinger file backups; download monthly |
| Backend `.env` | Hostinger Node app environment | Keep a copy in a password manager, never in git or chat |
| Android release keystore + passwords | Offline | Two copies (e.g. password manager + encrypted USB) |
| Firebase service account | Firebase console | Can be re-created; revoke the old key when you do |

The WordPress/WooCommerce site keeps its own backups; the app never stores the only copy of an order.
The app's cache tables (orders, products) can always be rebuilt from WooCommerce by the reconciliation job; the
inventory ledger, costs, expenses, suppliers, payments and driver data exist only in this database.

## Restore (database)
1. Put the API in maintenance: stop the Node app in hPanel.
2. Import the dump into an empty database (or the same one after a verified backup).
3. Run `npm run migrate:deploy` (only applies missing migrations; never `db push` or reset in production).
4. Start the app, open `/health`, then *More → Website sync status*; run `POST /sync/reconcile/orders` to catch up.

## Routine checks
- Daily: Sync status shows a recent cron run and no growing "dead" counts.
- Weekly: review failed deliveries, pending stock adjustments, items without cost.
- Monthly: download a DB export; check Hostinger resource usage (IOPS was already near the limit in the audit);
  rotate any credential that left the team.
- Updates: update dependencies in a branch, run backend + Android tests, deploy to a staging Node app first.

## Hosting limits to respect
Hostinger Business shares 2 CPU / 3 GB RAM / 512 IOPS across 7 sites. The cron tick has a time budget and the
queue processes small batches so the WordPress sites are not slowed down. If IOPS alarms continue after go-live,
first reduce reconciliation frequency, then consider moving low-traffic sites before upgrading the plan (upgrade
only with Paul's approval).
