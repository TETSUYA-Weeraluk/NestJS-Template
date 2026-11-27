import {
  API,
  createActiveUser,
  createTestApp,
  resetState,
  tokenFromLatestEmail,
} from './test-app';

const ADMIN = { email: 'admin@example.com', password: 'Admin#Pass123' };

describe('Users (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let adminToken: string;
  let adminId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await resetState(ctx);
    adminId = (await createActiveUser(ctx.prisma, { ...ADMIN, role: 'ADMIN' }))
      .id;
    const res = await ctx
      .http()
      .post(`${API}/auth/login`)
      .send(ADMIN)
      .expect(200);
    adminToken = res.body.data.access_token;
  });

  afterAll(() => ctx.app.close());

  const asAdmin = {
    get: (path: string) =>
      ctx.http().get(`${API}${path}`).auth(adminToken, { type: 'bearer' }),
    post: (path: string, body?: object) =>
      ctx
        .http()
        .post(`${API}${path}`)
        .auth(adminToken, { type: 'bearer' })
        .send(body),
    patch: (path: string, body: object) =>
      ctx
        .http()
        .patch(`${API}${path}`)
        .auth(adminToken, { type: 'bearer' })
        .send(body),
    delete: (path: string) =>
      ctx.http().delete(`${API}${path}`).auth(adminToken, { type: 'bearer' }),
  };

  const invite = (email: string, role: 'ADMIN' | 'USER' = 'USER') =>
    asAdmin.post('/users', {
      email,
      first_name: 'New',
      last_name: 'Member',
      role,
    });

  it('invites a user who sets a password from the email and can log in', async () => {
    const created = await invite('New.Member@Example.com').expect(201);
    expect(created.body.data).toMatchObject({
      email: 'new.member@example.com',
      status: 'PENDING_VERIFICATION',
    });

    const token = await tokenFromLatestEmail(
      ctx.prisma,
      'new.member@example.com',
    );
    await ctx
      .http()
      .post(`${API}/auth/set-password`)
      .send({ token, password: 'Member#Pass1' })
      .expect(200);

    await ctx
      .http()
      .post(`${API}/auth/login`)
      .send({ email: 'new.member@example.com', password: 'Member#Pass1' })
      .expect(200);

    const audit = await ctx.prisma.auditLog.findFirst({
      where: { entity_id: created.body.data.id, action: 'CREATE' },
    });
    expect(audit?.actor_id).toBe(adminId);
  });

  it('rejects duplicate emails', async () => {
    await invite('dup@example.com').expect(201);
    await invite('DUP@example.com').expect(409);
  });

  it('lets only admins manage users', async () => {
    await createActiveUser(ctx.prisma, {
      email: 'plain@example.com',
      password: 'Plain#Pass1',
    });
    const res = await ctx
      .http()
      .post(`${API}/auth/login`)
      .send({ email: 'plain@example.com', password: 'Plain#Pass1' })
      .expect(200);

    await ctx
      .http()
      .get(`${API}/users`)
      .auth(res.body.data.access_token, { type: 'bearer' })
      .expect(403);
  });

  it('paginates, filters and sorts the list', async () => {
    for (const name of ['a', 'b', 'c'])
      await invite(`${name}@example.com`).expect(201);

    const res = await asAdmin
      .get(
        '/users?limit=2&page=1&sort=email&order=asc&status=PENDING_VERIFICATION',
      )
      .expect(200);

    expect(res.body.meta).toEqual({
      page: 1,
      limit: 2,
      count: 3,
      totalPages: 2,
    });
    expect(res.body.data.map((u: { email: string }) => u.email)).toEqual([
      'a@example.com',
      'b@example.com',
    ]);
  });

  it('rejects unknown sort columns and malformed ids', async () => {
    await asAdmin.get('/users?sort=password_hash').expect(400);
    await asAdmin.get('/users/not-a-uuid').expect(400);
  });

  it('suspending a user ends their sessions immediately', async () => {
    const user = await createActiveUser(ctx.prisma, {
      email: 'member@example.com',
      password: 'Member#Pass1',
    });
    const login = await ctx
      .http()
      .post(`${API}/auth/login`)
      .send({ email: 'member@example.com', password: 'Member#Pass1' })
      .expect(200);

    await asAdmin.post(`/users/${user.id}/suspend`).expect(200);

    await ctx
      .http()
      .get(`${API}/auth/me`)
      .auth(login.body.data.access_token, { type: 'bearer' })
      .expect(401);
    await asAdmin.post(`/users/${user.id}/activate`).expect(200);
  });

  it('never leaves the system without an active admin', async () => {
    await asAdmin.post(`/users/${adminId}/suspend`).expect(403);
    await asAdmin.delete(`/users/${adminId}`).expect(403);
    await asAdmin.patch(`/users/${adminId}`, { role: 'USER' }).expect(403);
  });

  it('soft-deletes and frees the email for a new account', async () => {
    const created = await invite('again@example.com').expect(201);

    await asAdmin.delete(`/users/${created.body.data.id}`).expect(200);
    await asAdmin.get(`/users/${created.body.data.id}`).expect(404);

    const recreated = await invite('again@example.com').expect(201);
    expect(recreated.body.data.id).not.toBe(created.body.data.id);
  });
});
