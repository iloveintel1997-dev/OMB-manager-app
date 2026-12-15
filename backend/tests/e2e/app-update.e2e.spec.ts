import { mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auth, createHarness, Harness } from './harness';

describe('Android in-app update (e2e)', () => {
  let h: Harness;
  const dir = mkdtempSync(join(tmpdir(), 'omb-rel-'));
  const apk = Buffer.from('PK fake apk bytes');
  beforeAll(async () => {
    process.env.APP_RELEASES_DIR = dir;
    h = await createHarness();
  });
  afterAll(async () => { delete process.env.APP_RELEASES_DIR; await h.close(); });

  it('reports nothing before a release is published', async () => {
    expect((await h.http().get('/app/latest').set(auth(h.tokens.driver)).expect(200)).body).toEqual({ available: false });
  });

  it('signed-in users see the latest version and download the APK; anonymous users cannot', async () => {
    writeFileSync(join(dir, 'omb-5.apk'), apk);
    const sha256 = createHash('sha256').update(apk).digest('hex');
    writeFileSync(join(dir, 'latest.json'), JSON.stringify({ versionCode: 5, versionName: '0.5.0', file: 'omb-5.apk', sha256, size: apk.length, notes: 'Zones in driver form' }));
    await h.http().get('/app/latest').expect(200); // version info is public
    await h.http().get('/app/download').expect(401);
    const l = (await h.http().get('/app/latest').set(auth(h.tokens.driver)).expect(200)).body;
    expect(l).toMatchObject({ available: true, versionCode: 5, versionName: '0.5.0', sha256, downloadPath: 'app/download' });
    expect(l.file).toBeUndefined();
    const d = await h.http().get('/app/download').set(auth(h.tokens.warehouse)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(d.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(Buffer.compare(d.body as Buffer, apk)).toBe(0);
  });
});
