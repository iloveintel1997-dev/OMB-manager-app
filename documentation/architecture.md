# Architecture – Omybuds Business Manager

## Overview

```
┌──────────────┐  HTTPS/JSON (JWT)   ┌───────────────────────────┐   127.0.0.1:3306   ┌──────────────────────┐
│ Android app  │ ──────────────────▶ │ api.omybuds.com           │ ─────────────────▶ │ MySQL (MariaDB 12)   │
│ Kotlin/Compose│ ◀── FCM push ────── │ NestJS 12 · Node 24 LTS   │                    │ u219576370_omybusiness│
└──────────────┘                     │ Hostinger Node.js web app │                    └──────────────────────┘
                                     └─────┬─────────▲───────────┘
            REST v3 (Basic auth, HTTPS)    │         │ Webhooks (HMAC-SHA256)
                                           ▼         │
                                     ┌───────────────┴───────────┐
                                     │ omybuds.com (WordPress 7.1│
                                     │ WooCommerce 11.3, HPOS)   │
                                     └───────────────────────────┘
       Hostinger cron (every minute) ──POST /internal/cron/tick──▶ bounded queue processing (≤45 s)
```

- The Android app talks **only** to the backend. No database or WooCommerce credentials ship in the app.
- The backend is a single, stateless NestJS process. There is no permanent worker, no Redis, no WebSocket.
- Asynchronous work uses a **MySQL durable queue** (`webhook_events`, `synchronization_jobs`) drained by a
  Hostinger cron call every minute. Each tick has a time budget and batch size, then exits.

## Modules (backend/src)

| Module | Responsibility |
|---|---|
| `auth` | Login, Argon2id passwords, 15-min JWT access tokens, rotating refresh tokens with reuse detection, lockout |
| `users` | Staff accounts, role assignment, role→permission editing (admin) |
| `common/permissions` | Permission catalogue and default least-privilege role mapping |
| `audit` | Append-only audit log written in the same DB transaction as the change |
| `woocommerce` | REST client (writes gated by `WOO_WRITE_ENABLED`), payload schemas, signature check, order normaliser |
| `synchronization` | Webhook receiver, durable queue, cron endpoints, order/product sync, reconciliation, sync dashboard |
| `orders` | Order list/search/detail, internal notes, status-change requests, customer CRM |
| `deliveries` | Delivery jobs, assignment/reassignment, driver mode, workflow state machine, GPS breadcrumbs, driver admin & compensation |
| `inventory` | Stock ledger, adjustments with approval and idempotency, reconciliation, product cost history |
| `suppliers` | Suppliers, purchase orders, receiving, supplier payments |
| `expenses` | Expenses (void instead of delete), categories, receipt uploads |
| `financials` | Payment reconciliation (cash actually received), typed settings |
| `reports` | Dashboard, financial report, CSV and PDF export |
| `notifications` | FCM HTTP v1 sender (no SDK), per-user preferences, device tokens, notification log |

## Source-of-truth rules

| Data | Owner | Business Manager behaviour |
|---|---|---|
| Product catalogue, descriptions, prices, images | WooCommerce | Read-only cache (`products_cache`, `product_variations_cache`) |
| Orders: status, totals, line items, payment method, refunds | WooCommerce | Read-only cache; status changes are *requested* through a queued job and verified by re-reading |
| Customer core records | WooCommerce | Minimal reference record (`customer_reference_records`, email stored only as SHA-256 hash) |
| Stock status (instock/outofstock) on the website | WooCommerce | Pushed only from an approved adjustment, verified by read-back |
| Stock quantities | **Business Manager ledger** while WooCommerce `manage_stock` is off (audit finding R1). Switchable to `WOO_MANAGED` | Append-only `inventory_movements`, unique `(type, reference)` |
| Purchase costs, cost history, COGS snapshots | Business Manager | Append-only; order snapshots frozen at completion |
| Delivery jobs, driver assignments, internal notes | Business Manager | Never written to WooCommerce (except optional private notes) |
| Expenses, suppliers, purchase orders, payments received | Business Manager | — |

## Synchronization design

1. **Webhook** → verify `X-WC-Webhook-Signature` (HMAC-SHA256 of raw body) → validate topic → store in
   `webhook_events` with a dedupe key `sha256(topic|id|date_modified_gmt)` → respond 200 immediately.
2. **Cron tick** claims rows with `SELECT … FOR UPDATE SKIP LOCKED`, processes them, and records results.
   Orders are **re-fetched from the REST API** before being applied (`WOO_REFETCH_ON_WEBHOOK=true`), so a webhook
   body is never trusted as the final state.
3. **Apply** is a single DB transaction: stale versions (older `date_modified`) and identical payload hashes are
   skipped; status history, delivery job, payment reconciliation, stock movements, profit snapshot and customer
   statistics are updated together.
4. **Retries**: exponential backoff (1, 2, 4 … min, max 6 h), 8 attempts, then `DEAD` + admin notification.
   Permanent errors (invalid payload, 4xx) go straight to `DEAD`. Manual retry from the sync dashboard.
5. **Reconciliation**: every 10 minutes an incremental `orders?modified_after=<checkpoint>` pull (max 10 pages),
   products every 6 hours (max 5 pages). This catches missed or auto-disabled webhooks.
6. **Write-back** (status, private notes, stock status) goes through `synchronization_jobs` with dedupe keys
   derived from the client `Idempotency-Key`, and is verified by reading the resource back.

### Stock rules (LEDGER mode)
- Committed statuses (`processing`, `on-hold`, `completed`) post `SALE` movements for physical lines only
  (mix-and-match containers excluded). The net already posted per order line is compared with the target, so
  replays post nothing and quantity edits post only the difference.
- Released statuses (`cancelled`, `refunded`, `failed`) **never restock automatically**: a `PENDING`
  stock adjustment is created for warehouse review.
- Manual adjustments: validated, recorded, approved (warehouse requests need a manager), posted to the ledger with
  row lock, optional stock-status push, all audited, `Idempotency-Key` required.

## Resource budget on Hostinger Business (shared by 7 sites)
- Single Node process, measured RSS ≈ 170 MB at idle (local run), DB pool 4 connections.
- Cron tick ≤ 45 s, batch 25. Reconciliation bounded by page limits. Logs go to DB summary rows, not files.
