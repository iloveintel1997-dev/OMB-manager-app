# Known limitations (as of 2026-12-15)

Honest status of what is built, tested and deployed.

## Not deployed
- Nothing runs in production yet. No DNS record, database, WooCommerce API key, webhook or cron job has been
  created. These need Paul's approval and a GitHub repository (see deployment-guide.md).
- Website writes are off (`WOO_WRITE_ENABLED=false`) until tested on the staging copy and approved.

## Tested vs. not tested
- Backend: 59 automated tests pass against a real MariaDB and a fake WooCommerce server. Not yet run against the
  real omybuds.com API or the Hostinger Node environment.
- Android: 17 automated tests pass (token refresh, offline queue, permissions, formatting, login → role-based
  screens via Robolectric). Debug and minified release APKs build. **Not yet run on a physical phone or emulator**,
  so layout on small screens and real push delivery are unverified.

## Feature gaps
- Driver suggestion uses postal-code prefixes / city only (no map distance, no driver shift calendar). Drivers'
  availability schedule is not considered yet.
- Driver pay per delivery is only included if recorded (`/drivers/:id/compensation`); there is no automatic rate yet.
- GPS live tracking: the server accepts location points, but the app does not send them yet (setting
  `gps_tracking_enabled` is false). Needs background-location permission review before enabling.
- Proof-of-delivery photos: not implemented in the app.
- Admin screens for creating users/drivers, suppliers, purchase orders, receiving stock, product costs, expenses
  entry and receipt upload exist in the API but the app shows them read-only (or not at all). Use the API or add
  screens in a next iteration. Customers, expenses, suppliers and users are simple lists.
- Inventory approve/reject and the restock review queue are API-only for now.
- Payment recording (`POST /orders/:id/payment`) is API-only in the app.
- The app UI is English only.
- Single Gradle module (packages instead of the multi-module layout in the spec) to keep builds simple.
- WooCommerce stays status-only (decision A). Stock quantities on the website are not updated.
- No websockets on Hostinger: screens refresh on open / pull, push notifications cover urgent events.
- Points and Rewards discounts are read as negative fees; other plugins that add fees may need mapping rules.
- `npm audit` reports 3 high findings in a Prisma CLI dependency (`effect`), development tooling only, not shipped
  in the runtime bundle.
