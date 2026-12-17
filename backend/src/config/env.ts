import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith('mysql://'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(20).default(4),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  /** Shared secret for the Hostinger cron → /internal/cron/* endpoints. */
  CRON_SECRET: z.string().min(32),

  WOO_BASE_URL: z.string().url().optional(),
  WOO_CONSUMER_KEY: z.string().optional(),
  WOO_CONSUMER_SECRET: z.string().optional(),
  WOO_WEBHOOK_SECRET: z.string().min(16).optional(),
  WOO_TIMEOUT_MS: z.coerce.number().int().default(20000),
  /** When true, order webhooks are re-fetched from the WooCommerce API before being applied. */
  WOO_REFETCH_ON_WEBHOOK: bool.default(true),
  /** Master switch for any write to WooCommerce. Off until approved and tested on staging. */
  WOO_WRITE_ENABLED: bool.default(false),
  /**
   * When true, the cron tick makes sure the WooCommerce webhooks pointing at PUBLIC_API_URL exist
   * (created with WOO_WEBHOOK_SECRET). Needs a Read/Write key; it is the only write allowed while
   * WOO_WRITE_ENABLED=false.
   */
  WOO_MANAGE_WEBHOOKS: bool.default(false),
  PUBLIC_API_URL: z.string().url().default('https://api.omybuds.com'),

  /** Safety-net pulls from WooCommerce (webhooks deliver changes at once). Larger = less load on the website. */
  RECONCILE_ORDERS_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  RECONCILE_PRODUCTS_HOURS: z.coerce.number().int().min(1).max(48).default(6),
  IMPORT_CUSTOMERS_HOURS: z.coerce.number().int().min(1).max(168).default(24),

  /** Website page that lists the delivery cities ("Where We Deliver"), read once a day for the Zones screen. */
  WEBSITE_DELIVERY_PAGE: z.string().default('/delivery/'),

  SYNC_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(25),
  SYNC_TICK_BUDGET_MS: z.coerce.number().int().min(5000).max(100000).default(45000),

  FCM_PROJECT_ID: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON_PATH: z.string().optional(),
  /** The service-account JSON itself (pasted into hPanel), as an alternative to a file path. */
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),

  /** Outgoing email (nightly driver stock report). Password typed into hPanel by the owner only. */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  REPORT_EMAIL_TO: z.string().default('omybuds999@gmail.com'),
  /** Toronto time of the nightly driver stock report. */
  DRIVER_REPORT_TIME: z.string().regex(/^\d{1,2}:\d{2}$/).default('22:00'),
  /** Toronto time when admins are reminded to finish the day's open orders (before the daily report). */
  ORDERS_REMINDER_TIME: z.string().regex(/^\d{1,2}:\d{2}$/).default('21:15'),

  UPLOAD_DIR: z.string().default('./storage/uploads'),
  GPS_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  TRUST_PROXY: bool.default(true),
  LOGIN_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(10),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  return parsed.data;
}

export function env(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}

/** Test helper: forget the cached env so a test can change process.env. */
export function resetEnvCache(): void {
  cached = undefined;
}
