#!/usr/bin/env node
/**
 * Hostinger "Node.js" cron entry. hPanel runs it as
 *   node --env-file=<app .env> <app dir>/scripts/cron-tick.cjs [tick|daily]
 * so CRON_SECRET comes from the app's environment and never appears in the cron command.
 */
'use strict';
const kind = process.argv[2] === 'daily' ? 'daily' : 'tick';
const secret = process.env.CRON_SECRET;
const base = (process.env.PUBLIC_API_URL || 'https://api.omybuds.com').replace(/\/+$/, '');
if (!secret) {
  console.error('cron: CRON_SECRET is not set in the app environment');
  process.exit(1);
}
const timeout = kind === 'daily' ? 110_000 : 55_000;
fetch(`${base}/internal/cron/${kind}`, { method: 'POST', headers: { 'X-Cron-Secret': secret }, signal: AbortSignal.timeout(timeout) })
  .then(async (r) => {
    const body = (await r.text()).slice(0, 300);
    console.log(`cron ${kind}: HTTP ${r.status} ${body}`);
    if (!r.ok) process.exit(1);
  })
  .catch((e) => {
    console.error(`cron ${kind} failed: ${e.message}`);
    process.exit(1);
  });
