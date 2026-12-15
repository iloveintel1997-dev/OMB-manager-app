import { generateKeyPairSync } from 'node:crypto';
import { auth, createHarness, Harness } from './harness';

describe('Push notification test button (e2e)', () => {
  let h: Harness;
  const realFetch = global.fetch;
  const calls: string[] = [];
  beforeAll(async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    // As pasted into hPanel: one line, the key's newlines as \n escapes.
    h = await createHarness({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', project_id: 'omb-test', client_email: 'push@omb-test.iam.gserviceaccount.com', private_key: pem }) });
    global.fetch = (async (url: string | URL) => {
      calls.push(String(url));
      if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
  });
  afterAll(async () => { global.fetch = realFetch; delete process.env.FCM_SERVICE_ACCOUNT_JSON; await h.close(); });

  it('sends to the caller’s registered device using the project from the pasted JSON', async () => {
    await h.http().post('/notifications/device-tokens').set(auth(h.tokens.manager)).send({ token: 'device-token-abcdefghijklmnop' }).expect(204);
    const r = (await h.http().post('/notifications/test').set(auth(h.tokens.manager)).expect(200)).body;
    expect(r).toEqual({ configured: true, devices: 1, sent: 1, errors: [] });
    expect(calls.some((u) => u === 'https://fcm.googleapis.com/v1/projects/omb-test/messages:send')).toBe(true);
  });
});
