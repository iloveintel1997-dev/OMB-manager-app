import { auth, createHarness, Harness, PASSWORD } from './harness';

describe('Authentication & authorization (e2e)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => h.close());

  it('rejects requests without a token and with a forged token', async () => {
    await h.http().get('/orders').expect(401);
    await h.http().get('/orders').set(auth('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.invalid')).expect(401);
  });

  it('returns profile with roles and permissions', async () => {
    const r = await h.http().get('/auth/me').set(auth(h.tokens.manager)).expect(200);
    expect(r.body.roles).toEqual(['MANAGER']);
    expect(r.body.permissions).toContain('orders.read');
    expect(r.body.permissions).not.toContain('users.manage');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const login = await h.http().post('/auth/login').send({ email: 'manager@test.local', password: PASSWORD }).expect(200);
    const first = login.body.refreshToken;
    const second = (await h.http().post('/auth/refresh').send({ refreshToken: first }).expect(200)).body.refreshToken;
    expect(second).not.toEqual(first);
    // Re-using the first token = theft signal → whole family revoked
    await h.http().post('/auth/refresh').send({ refreshToken: first }).expect(401);
    await h.http().post('/auth/refresh').send({ refreshToken: second }).expect(401);
  });

  it('locks the account after repeated failures', async () => {
    for (let i = 0; i < 5; i++) await h.http().post('/auth/login').send({ email: 'warehouse@test.local', password: 'wrong-password-x' }).expect(401);
    await h.http().post('/auth/login').send({ email: 'warehouse@test.local', password: PASSWORD }).expect(403);
    const logs = await h.prisma.auditLog.count({ where: { action: 'auth.login_failed' } });
    expect(logs).toBeGreaterThanOrEqual(5);
  });

  it('enforces least privilege per role', async () => {
    await h.http().get('/orders').set(auth(h.tokens.driver)).expect(403);
    await h.http().get('/reports/financial?from=2026-12-01&to=2026-12-31').set(auth(h.tokens.driver)).expect(403);
    await h.http().get('/reports/financial?from=2026-12-01&to=2026-12-31').set(auth(h.tokens.warehouse)).expect(403);
    await h.http().get('/users').set(auth(h.tokens.manager)).expect(403);
    await h.http().get('/users').set(auth(h.tokens.admin)).expect(200);
    await h.http().get('/inventory/costs').set(auth(h.tokens.warehouse)).expect(403);
    await h.http().get('/driver/deliveries').set(auth(h.tokens.driver)).expect(200);
  });

  it('validates input', async () => {
    await h.http().post('/auth/login').send({ email: 'not-an-email', password: 'x' }).expect(400);
    await h.http().post('/expenses').set(auth(h.tokens.manager)).send({ amount: '-5' }).expect(400);
  });

  it('admin creates a user; role change revokes sessions', async () => {
    const r = await h.http().post('/users').set(auth(h.tokens.admin)).send({ email: 'new.staff@test.local', displayName: 'New Staff', temporaryPassword: 'temporary-password-1', roles: ['WAREHOUSE'] }).expect(201);
    expect(r.body.roles).toEqual(['WAREHOUSE']);
    const login = await h.http().post('/auth/login').send({ email: 'new.staff@test.local', password: 'temporary-password-1' }).expect(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    await h.http().patch(`/users/${r.body.id}`).set(auth(h.tokens.admin)).send({ roles: ['MANAGER'] }).expect(200);
    await h.http().post('/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(401);
    expect(await h.prisma.auditLog.count({ where: { action: 'user.update' } })).toBe(1);
  });
});
