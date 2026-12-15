# Hostinger cron jobs (hPanel › api.omybuds.com › Advanced › Cron Jobs › Custom)

Times are UTC. Each command is < 255 characters and contains no `%`.
Preferred: choose **Node.js** in Create a New Cron Job and enter `dist/scripts/cron-tick.js` (every minute) and
`dist/scripts/cron-tick.js daily` (daily). hPanel runs it with `--env-file` pointing at the app's environment, so
CRON_SECRET is read from there and never appears in the cron command or in screenshots.

Fallback (Custom): replace SECRET with the CRON_SECRET value.

| Schedule | Command |
|---|---|
| Every minute `* * * * *` | `curl -fsS -m 55 -X POST -H "X-Cron-Secret: SECRET" https://api.omybuds.com/internal/cron/tick > /dev/null` |
| Daily 08:30 UTC `30 8 * * *` | `curl -fsS -m 110 -X POST -H "X-Cron-Secret: SECRET" https://api.omybuds.com/internal/cron/daily > /dev/null` |

Why HTTP instead of a node script: the tick runs inside the already-running app (same env vars,
connection pool and logs), finishes within SYNC_TICK_BUDGET_MS (45 s) and returns, so nothing
long-running is left on the shared server. Overlapping ticks are safe (rows are claimed with
SELECT … FOR UPDATE SKIP LOCKED).
