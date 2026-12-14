# Security guide

| Requirement | Implementation | Verified by |
|---|---|---|
| HTTPS everywhere | Hostinger TLS on api.omybuds.com; WooCommerce client refuses non-https base URLs outside tests | code (`woo-client.ts`) |
| Password hashing | Argon2id (19 MiB, t=2, p=1 – OWASP minimum) via `@node-rs/argon2` | e2e login tests |
| Access tokens | HS256 JWT, 15 min, algorithm pinned on verify | e2e forged-token test |
| Refresh tokens | 48 random bytes, stored as SHA-256 only, single use, rotation, family revoked on reuse, 30-day expiry | e2e rotation test |
| Lockout & rate limiting | 5 failures → 15 min lock; login 10/min/IP; global 120 req/min/IP | e2e lockout + 429 observed |
| RBAC | Permission guard on every route; least-privilege defaults; drivers limited to own deliveries via `driverId` check in queries | e2e authorization tests |
| Session invalidation | Role/status change and password change revoke all refresh tokens | e2e test |
| Input validation | zod schemas on every body/query; unknown fields stripped | e2e 400 tests |
| SQL injection | Prisma parameterised queries; raw SQL only via tagged templates | code review |
| Webhook verification | HMAC-SHA256 over raw body, constant-time compare, topic allow-list, 2 MB limit, dedupe | unit + e2e |
| Webhook data trust | Orders re-fetched from REST API before applying | e2e (forged body ignored) |
| Cron endpoint | `X-Cron-Secret`, constant-time compare | e2e |
| Audit logging | Same-transaction audit rows for logins, user/role changes, status requests, assignments, adjustments, costs, payments, exports, settings | e2e |
| Secrets | Env vars in hPanel only; `.gitignore` blocks `.env`, keystores, service accounts; `.env.example` placeholders | repo check |
| File uploads | JSON base64 ≤ 1 MB, magic-byte type check, random names, stored outside web root, mode 600 | code |
| Lock-screen privacy | Push titles never contain names, addresses or amounts; Android notification visibility PRIVATE | code |
| Data minimisation | Customer email stored as SHA-256 for grouping; order cache keeps only delivery-necessary PII; drivers see first name, phone, address, items, COD amount only | e2e driver view test |
| Retention | GPS breadcrumbs purged after `GPS_RETENTION_DAYS` (30); processed webhooks after 30 days; sync logs after 14 days | daily cron |
| Helmet | Standard security headers | code |
| CSV injection | Cells beginning with `= + - @` are neutralised | unit test |

## Known gaps (to address before production)
- `npm audit`: 3 high findings in the Prisma **CLI** dependency `effect` (ReDoS, dev/migration tool only, not in the
  request path). Track Prisma 7.x updates.
- No MFA for administrators yet.
- Encrypted Android local storage is part of the Android milestone (not started).
- FCM sender is implemented but not tested against real Firebase (needs a Firebase project).
