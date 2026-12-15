# Administrator and manager manual

## Accounts and roles
- Roles: **Administrator** (everything), **Manager** (operations + money), **Warehouse** (inventory), **Driver**
  (own deliveries only). Permissions per role can be edited by an Administrator (`PATCH /roles/:code/permissions`).
- The first Administrator is created by the server seed from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
  (set them only for the first run, then remove them from `.env`). It must change its password at first sign-in.
- Changing a user's roles signs that user out everywhere. Disabling a user blocks sign-in immediately.
- Accounts lock for 15 minutes after repeated wrong passwords.

## Daily use (app)
- **Dashboard**: choose Today / Yesterday / 7 days / This month / Last month / This year. Money figures are shown
  only to roles with `financials.view`. Tax is excluded from revenue and profit. A "missing cost" warning means
  some sold products have no cost recorded, so profit is overstated until costs are added.
- **Orders**: search by number, name, phone or email. Open an order to see items (mix-and-match bundles are shown
  with their contents), totals, payment status, delivery history and notes.
  - *Change status* sends the change to the website through the sync queue. Until website writes are enabled by
    Paul, the change is queued and not applied on the website.
  - *Cancel* never puts stock back automatically: it creates a restock review in Inventory.
  - Notes are internal; tick "also add on website" only for notes staff should see in WooCommerce (private note).
- **Drivers tab**
  - *Deliveries*: board by status. Each new delivery shows its **zone** and a **suggested driver**; tap
    "Assign to …" to accept, or "Choose driver" to pick someone else. The driver gets a notification.
  - *Drivers*: add a driver (creates their sign-in with a temporary password you hand over in person; they must
    change it at first sign-in), activate or deactivate, see their zones and delivery counts.
  - *Zones*: create delivery zones from postal-code prefixes (e.g. `V8W, V8V`; a longer prefix like `V8W1` wins
    over `V8W`) or city names, tick the drivers who cover each zone and mark one ★ primary (suggested first;
    otherwise the least busy driver is suggested). "Test a postal code" shows which zone an address falls into.
    Saving a zone re-checks deliveries still waiting for a driver. Suggestions never assign anyone by themselves.
- **When a delivery is completed** the order's revenue, cost of goods and profit are frozen, and administrators get
  a notification. Open the order (or *More → Delivered orders & profit*) to see the delivery result: product revenue,
  delivery fee, cost of goods, driver pay recorded for that job, contribution, and stock left for each item.
  Add product costs in Inventory, otherwise profit shows a "missing cost" warning.
- **Inventory** (LEDGER mode, decision of 2026-12-15): the app keeps quantities. Every sale, receipt, adjustment and
  return is a ledger movement. The website still shows only in stock / out of stock. When an item reaches 0 the app
  warns "Website still shows in stock" and staff mark it out of stock on the website.
  - Adjustments by users without approval rights wait for a manager. Stock can never go below 0.
- **More → Financial report**: same ranges, with CSV and PDF export through the Android share sheet.
- **More → Website sync status**: last cron run, last processed webhook, failed and dead items. If "Last cron run"
  is older than a few minutes, check the Hostinger cron job.

## What the app does not do
- It never charges customers or creates orders.
- It never changes stock on the website by itself while `WOO_WRITE_ENABLED=false`.
- Drivers never see costs, profit, customer history or other drivers' jobs.

## Server administration
See `deployment-guide.md` (install and update), `security-guide.md` (secrets, key rotation) and
`backup-maintenance.md` (backups, restore, routine checks).
