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
