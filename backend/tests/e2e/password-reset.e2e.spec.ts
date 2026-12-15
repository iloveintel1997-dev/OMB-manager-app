import { createHarness, Harness, PASSWORD } from './harness';
import { resetPasswordFromEnv } from '../../src/bootstrap/seed';

describe('Forgotten password reset from hosting variables (e2e)', () => {
  let h: Harness;
  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { delete process.env.ADMIN_RESET_EMAIL; delete process.env.ADMIN_RESET_PASSWORD; await h.close(); });

  it('unlocks the account, sets the new password once and forces a change at sign-in', async () => {
    for (let i = 0; i < 5; i++) await h.http().post('/auth/login').send({ email: 'admin@test.local', password: 'wrong-password-123' }).expect(401);
    await h.http().post('/auth/login').send({ email: 'admin@test.local', password: PASSWORD }).expect(403); // locked
    process.env.ADMIN_RESET_EMAIL = 'Admin@test.local';
    process.env.ADMIN_RESET_PASSWORD = 'brand-new-password-42';
    await resetPasswordFromEnv(h.prisma as never);
    await h.http().post('/auth/login').send({ email: 'admin@test.local', password: PASSWORD }).expect(401);
    await h.http().post('/auth/login').send({ email: 'admin@test.local', password: 'brand-new-password-42' }).expect(200);
    expect((await h.prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } })).mustChangePassword).toBe(true);
    // A restart with the same variables does not reset again (the person's own new password survives).
    await h.prisma.user.update({ where: { email: 'admin@test.local' }, data: { mustChangePassword: false } });
    await resetPasswordFromEnv(h.prisma as never);
    expect((await h.prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.local' } })).mustChangePassword).toBe(false);
  });
});
