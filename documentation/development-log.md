# Development log

## 2026-12-14
- Phase 1 audit (read-only) of Hostinger hPanel, DNS and omybuds.com WP/WooCommerce. Reports in `documentation/audit/`.
  Key findings: 7 sites share the Business plan; IOPS peaks hit the 512 limit; WooCommerce does not track stock
  quantities (`manage_stock=false` everywhere); theme is Hello Elementor; taxes off; e-Transfer + COD only; no webhooks.
- Phase 2/3 backend:
  - Stack verified: Node 24 LTS (Hostinger supports 18–24), NestJS 12.6 (ESM package, loaded from CJS build via
    `require(esm)`), Prisma 7.10.1 stable with `@prisma/adapter-mariadb` (no native query engine), TypeScript 5.9
    (TS 7 not yet supported by ts-jest/decorator metadata), MariaDB 10.11 locally (12.3 on Hostinger).
  - 58-table schema + initial migration (`prisma/migrations/…_init`).
  - Modules: auth, users/roles, audit, WooCommerce client/schemas/signature, webhook receiver, MySQL queue + cron
    tick, order/product sync, reconciliation, orders, customers, deliveries/drivers, inventory ledger, costs,
    suppliers/POs, expenses, payment reconciliation, settings, reports (JSON/CSV/PDF), notifications (FCM v1).
  - Tests: 51 passing (15 unit, 36 e2e against real MariaDB and a fake WooCommerce REST server).
  - Decisions: inventory LEDGER mode by default (pending Paul's choice A/B); write-back to WooCommerce disabled by
    default (`WOO_WRITE_ENABLED=false`); drivers must confirm 19+ ID before DELIVERED; cancelled orders never auto-restock.

## 2026-12-15
- Paul chose inventory option A (app keeps quantities in a ledger, website stays status-only).
- Android app built (Kotlin + Compose, single module):
  - Login with Keystore-encrypted token storage (AES-256-GCM key in Android Keystore, DataStore on disk),
    synchronized refresh-token rotation, auto sign-out on refresh rejection.
  - Role-based navigation from server permissions; driver-only accounts get Driver Mode.
  - Dashboard (date presets, KPI cards, daily revenue chart), orders list/detail (status change, notes, driver
    assignment), deliveries board + drivers, inventory (filters, adjustments with approval), financial report with
    CSV/PDF share, customers/expenses/suppliers/users lists, sync status, account (password change, sign-out).
  - Driver Mode: Room cache for offline viewing, durable offline queue of status changes with UUID operationId,
    WorkManager flush with backoff, 19+ ID and cash-collection confirmation before DELIVERED.
  - FCM optional (configured from local.properties), private lock-screen notifications.
- Toolchain notes: AndroidX 2026.12 libraries require compileSdk 37 (`release(37) { minorApiLevel = 2 }`); Firebase
  pulls fragment 1.1.0, pinned fragment-ktx 1.9.1 for ActivityResult lint.
- Tests: 15 Android tests pass; debug APK (73 MB, unminified) and release APK (4 MB, R8) build.
- Paul's request (2026-12-15): delivery zones + driver suggestion on new orders, admin notification, driver
  notification on assignment, profit/cost/stock for the owner on delivery, admin management of drivers and zones.
  - Backend: `delivery_zones`, `driver_zones`, suggestion columns on `delivery_jobs` (additive migration
    `20261215005848_delivery_zones`); zone matcher; `/delivery-zones` API; settlement endpoints; profit frozen at
    DELIVERED (recomputed once at WooCommerce completion if the order was edited). 59 backend tests pass.
  - Android: one-tap "Assign to suggested driver", Drivers (add/activate) and Zones management tabs, delivery result
    card, "Delivered orders & profit" list. 17 Android tests pass.
