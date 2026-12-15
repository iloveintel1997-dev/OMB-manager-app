# Database schema

The authoritative definition is `backend/prisma/schema.prisma`; the SQL is in `backend/prisma/migrations/`.
Database: `u219576370_omybusiness` (separate from the WordPress database). 58 tables, InnoDB, utf8mb4.

| Area | Tables |
|---|---|
| Users & permissions | users, roles, permissions, role_permissions, user_roles, user_sessions, audit_logs, idempotency_keys |
| Drivers | drivers, driver_profiles, driver_vehicles, driver_availability, driver_assignments, driver_delivery_history, driver_compensation |
| Orders | orders_cache, order_items_cache, order_status_history, order_notes, delivery_jobs, delivery_events, delivery_locations |
| Customers | customer_reference_records, customer_notes, customer_segments, customer_segment_members |
| Products & inventory | products_cache, product_variations_cache, product_cost_history, inventory_items, inventory_movements, stock_adjustments, stock_reconciliation_logs |
| Financials | financial_transactions, expense_categories, expenses, driver_payments, purchase_costs, order_profit_snapshots, payment_reconciliation, financial_periods |
| Suppliers | suppliers, purchase_orders, purchase_order_items, supplier_payments |
| Synchronization | webhook_events, synchronization_jobs, synchronization_logs, synchronization_failures, synchronization_checkpoints |
| Notifications | notification_preferences, device_tokens, notification_logs |
| Configuration | system_settings, business_settings, delivery_settings, financial_settings |

Integrity rules enforced by the schema:
- WooCommerce IDs are unique external keys (`wc_order_id`, `wc_line_item_id`, `wc_product_id`, `wc_variation_id`).
- `inventory_movements (type, reference)` unique → a business event can never move stock twice.
- `webhook_events.dedupe_key`, `synchronization_jobs.dedupe_key`, `delivery_events.operation_id`,
  `stock_adjustments.idempotency_key`, `financial_transactions.reference` unique → idempotency.
- `product_cost_history` is append-only; `order_profit_snapshots` freeze the cost basis per order.
- Business records are never hard-deleted by the API (expenses are voided, orders marked `trash`).

Migrations: `prisma migrate deploy` (forward-only, additive). Rollback = restore the pre-migration dump
(see deployment-guide.md); destructive changes require approval and a new migration.

## Delivery zones (2026-12-15)
- `delivery_zones` (name unique, `postcode_prefixes` JSON, `cities` JSON, `is_active`)
- `driver_zones` (driver_id + zone_id PK, `is_primary`)
- `delivery_jobs.zone_id`, `suggested_driver_id`, `suggestion_reason`: suggestion only; `driver_id` is set by staff.
