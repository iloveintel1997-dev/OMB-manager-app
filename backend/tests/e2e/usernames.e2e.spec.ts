import { auth, createHarness, Harness } from './harness';

/** Owners sign in with a username (e.g. "admin", "cat") as well as an email. */
describe('Sign-in with username (e2e)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => h.close());

  it('admin creates a full administrator with only a username; they sign in with it', async () => {
    const pw = 'Temp-password-123';
    const created = (await h.http().post('/users').set(auth(h.tokens.admin)).send({ username: 'Cat', displayName: 'Cat', temporaryPassword: pw, roles: ['ADMINISTRATOR'] }).expect(201)).body;
    expect(created.username).toBe('cat');
    await h.http().post('/users').set(auth(h.tokens.admin)).send({ username: 'cat', displayName: 'Other', temporaryPassword: pw, roles: ['MANAGER'] }).expect(400);
    await h.http().post('/users').set(auth(h.tokens.manager)).send({ username: 'hana', displayName: 'Hana', temporaryPassword: pw, roles: ['ADMINISTRATOR'] }).expect(403);
    const login = (await h.http().post('/auth/login').send({ email: 'CAT', password: pw }).expect(200)).body;
    expect(login.accessToken).toBeTruthy();
    await h.http().post('/auth/login').send({ email: 'cat', password: 'wrong-password-x' }).expect(401);
    // Username can be changed later; email sign-in keeps working for those who have one.
    await h.http().patch(`/users/${created.id}`).set(auth(h.tokens.admin)).send({ username: 'cat.owner' }).expect(200);
    await h.http().post('/auth/login').send({ email: 'cat.owner', password: pw }).expect(200);
  });
});
