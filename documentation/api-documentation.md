# API documentation (v0.1)

Base URL: `https://api.omybuds.com` (planned). JSON over HTTPS. Authenticate with `Authorization: Bearer <accessToken>`.
Errors: `{ statusCode, message, issues? }`. Mutations that must not run twice require an `Idempotency-Key` header (8–80 chars, e.g. a UUID).

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | /auth/login | `{email, password, deviceName?}` → access + refresh token, user, permissions. 10 req/min/IP |
| POST | /auth/refresh | `{refreshToken}` → new pair. Old token becomes invalid; reuse revokes the session family |
| POST | /auth/logout | `{refreshToken}` |
| GET | /auth/me | Current user, roles, permissions, driverId |
| POST | /auth/change-password | `{currentPassword, newPassword(≥12)}` – revokes all sessions |

## Users & roles (users.manage)
GET/POST /users · PATCH /users/:id (`displayName, phone, status, roles`) · GET /roles · PATCH /roles/:code/permissions

## Orders & customers
| Method | Path | Permission |
|---|---|---|
| GET | /orders?status&q&from&to&page&pageSize | orders.read |
| GET | /orders/:id (profit only with financials.view) | orders.read |
| POST | /orders/:id/notes `{body, pushToWoo}` | orders.note |
| POST | /orders/:id/status `{status: processing/on-hold/completed/cancelled, reason?}` + Idempotency-Key → 202 `{jobId}` | orders.update_status |
| POST | /orders/:id/payment `{receivedAmount, receivedAt?, method?, note?, status?}` | payments.record |
| GET | /customers?q&segment=new/returning/inactive | customers.read |
| GET | /customers/:id (AOV, frequency, address history, orders) | customers.read |
| POST | /customers/:id/notes | customers.note |

## Deliveries & drivers
| Method | Path | Permission |
|---|---|---|
| GET | /deliveries?status&driverId | drivers.read |
| POST | /deliveries/:id/assign `{driverId, reason?}` | deliveries.assign |
| POST | /deliveries/assign-bulk `{driverId, deliveryJobIds[]}` | deliveries.assign |
| POST | /deliveries/:id/status (same body as driver) | deliveries.assign |
| GET | /deliveries/:id/events | drivers.read |
| GET | /driver/deliveries?scope=active/history | deliveries.own |
| GET | /driver/deliveries/:id | deliveries.own |
| POST | /driver/deliveries/:id/status `{toStatus, operationId, occurredAt?, note?, idVerified?, failureReason?, expectedVersion?}` | deliveries.own |
| POST | /driver/deliveries/:id/locations `{points:[{lat,lng,accuracyM?,recordedAt}]}` (only while PICKED_UP/OUT_FOR_DELIVERY) | deliveries.own |
| GET/POST/PATCH | /drivers, /drivers/:id | drivers.read / drivers.manage |
| GET | /drivers/:id/history | drivers.read |
| GET/POST | /drivers/:id/compensation | financials.view / financials.manage |

| GET/POST | /delivery-zones · PATCH /delivery-zones/:id `{name?, postcodePrefixes?, cities?, isActive?}` | drivers.read / drivers.manage |
| PUT | /delivery-zones/:id/drivers `{drivers:[{driverId, isPrimary}]}` (max one primary) | drivers.manage |
| GET | /delivery-zones/match?postcode&city (preview) | drivers.read |
| POST | /deliveries/:id/suggestion (recompute zone + suggested driver; assigns nothing) | deliveries.assign |
| GET | /deliveries/:id/settlement (revenue, COGS, gross profit, driver pay, contribution, stock left) | financials.view |
| GET | /deliveries/settlements?from&to | financials.view |

Zone matching: longest postal-code prefix wins (Canadian FSA such as `V8W`, or longer), else exact city. The suggested driver is the zone's primary driver, otherwise the active driver with the fewest active deliveries. On a new order, admins/managers get "New order #N · zone · suggested: name". On DELIVERED the order's profit is frozen (recomputed once if WooCommerce later completes an edited order) and administrators get "Order #N delivered · profit and stock updated". Push titles never contain customer data or amounts.

Workflow: READY → ASSIGNED → PICKED_UP → OUT_FOR_DELIVERY → DELIVERED | FAILED → (READY | RETURNED). DELIVERED requires `idVerified=true`. FAILED requires `failureReason`.

## Inventory, costs, suppliers
| Method | Path | Permission |
|---|---|---|
| GET | /inventory/items?q&filter=low/out/all (cost & value only with inventory.costs_view) | inventory.read |
| GET | /inventory/items/:id/movements | inventory.read |
| POST | /inventory/items/:id/threshold | inventory.approve |
| POST | /inventory/adjustments + Idempotency-Key `{wcProductId, wcVariationId, quantityDelta, reason, note?, pushStockStatusToWoo?}` | inventory.adjust |
| GET | /inventory/adjustments?status | inventory.read |
| POST | /inventory/adjustments/:id/approve · /reject | inventory.approve |
| POST | /inventory/reconciliation | inventory.approve |
| GET/POST | /inventory/costs (append-only) | inventory.costs_view / product_costs.manage |
| GET/POST/PATCH | /suppliers | suppliers.read / suppliers.manage |
| GET/POST | /purchase-orders | suppliers.read / suppliers.manage |
| POST | /purchase-orders/:id/receive + Idempotency-Key `{lines:[{itemId, quantity}], updateProductCost}` | inventory.receive |
| POST | /suppliers/:id/payments | financials.manage |

## Expenses
GET /expenses/categories · GET /expenses?from&to&categoryCode · POST /expenses · POST /expenses/:id/void `{reason}` · POST /expenses/:id/receipt `{contentType, dataBase64}` (≤1 MB, magic-byte check)

## Reports & dashboard
| Method | Path | Permission |
|---|---|---|
| GET | /dashboard?from&to&tzOffsetMinutes | dashboard.view (money needs financials.view) |
| GET | /reports/financial?from&to | reports.view + financials.view |
| GET | /reports/financial.csv · /reports/financial.pdf | reports.export + financials.view |

## Sync & ops
| Method | Path | Auth |
|---|---|---|
| POST | /webhooks/woocommerce | HMAC signature |
| POST | /internal/cron/tick · /internal/cron/daily | `X-Cron-Secret` |
| GET | /sync/status · /sync/failed | sync.view |
| POST | /sync/webhook-events/:id/retry · /sync/jobs/:id/retry · /sync/reconcile/orders | sync.manage |
| GET | /audit-logs | audit.view |
| GET/PUT | /settings, /settings/:group/:key | settings.manage |
| POST/DELETE | /notifications/device-tokens | any user |
| GET/PUT | /notifications/preferences | any user |
| GET | /health | public |
