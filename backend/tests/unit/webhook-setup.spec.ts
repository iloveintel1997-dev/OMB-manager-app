import { SyncQueueService, WEBHOOK_TOPICS } from '../../src/synchronization/sync-queue.service';
import { resetEnvCache } from '../../src/config/env';

function make(existing: { topic: string; delivery_url: string; status: string }[], lastCheck?: string) {
  const created: { topic: string; secret: string; delivery_url: string }[] = [];
  const settings: Record<string, unknown> = lastCheck ? { 'woo.webhooks.lastCheck': { at: lastCheck, site: process.env.WOO_BASE_URL ?? '' } } : {};
  const prisma = {
    systemSetting: {
      findUnique: async ({ where }: { where: { key: string } }) => (settings[where.key] ? { value: settings[where.key] } : null),
      upsert: async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => { settings[where.key] = create.value; },
    },
  };
  const woo = {
    configured: true,
    listWebhooks: async () => existing.map((w, i) => ({ id: i + 1, name: 'x', ...w })),
    createWebhook: async (w: { topic: string; secret: string; delivery_url: string }) => { created.push(w); return { id: 99, name: 'n', status: 'active', ...w }; },
  };
  const svc = new SyncQueueService(prisma as never, woo as never, {} as never, {} as never, {} as never, {} as never);
  return { svc, created, settings };
}

describe('ensureWebhooks', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.WOO_MANAGE_WEBHOOKS = 'true';
    process.env.WOO_WEBHOOK_SECRET = 'test-webhook-secret-123456';
    process.env.PUBLIC_API_URL = 'https://api.example.test';
    resetEnvCache();
  });
  afterAll(() => { process.env = saved; resetEnvCache(); });

  it('creates only the missing topics with the configured secret and URL', async () => {
    const url = 'https://api.example.test/webhooks/woocommerce';
    const { svc, created } = make([{ topic: 'order.created', delivery_url: url, status: 'active' }, { topic: 'order.updated', delivery_url: 'https://other/x', status: 'active' }]);
    const r = await svc.ensureWebhooks(new Date());
    expect(created.map((c) => c.topic)).toEqual(WEBHOOK_TOPICS.filter((t) => t !== 'order.created'));
    expect(created.every((c) => c.secret === 'test-webhook-secret-123456' && c.delivery_url === url)).toBe(true);
    expect(r).toMatch(/^created /);
  });

  it('does nothing within an hour of the last check, or when disabled', async () => {
    const recent = make([], new Date().toISOString());
    expect(await recent.svc.ensureWebhooks(new Date())).toBeNull();
    expect(recent.created).toHaveLength(0);
    process.env.WOO_MANAGE_WEBHOOKS = 'false';
    resetEnvCache();
    const off = make([]);
    expect(await off.svc.ensureWebhooks(new Date())).toBeNull();
  });
});
