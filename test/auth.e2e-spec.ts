import {
  API,
  createActiveUser,
  createTestApp,
  resetState,
  tokenFromLatestEmail,
} from './test-app';

const EMAIL = 'member@example.com';
const PASSWORD = 'Member#Pass1';

describe('Auth (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await resetState(ctx);
    await createActiveUser(ctx.prisma, { email: EMAIL, password: PASSWORD });
  });

  afterAll(() => ctx.app.close());

  const login = (email = EMAIL, password = PASSWORD) =>
    ctx.http().post(`${API}/auth/login`).send({ email, password });

  it('logs in (email is case-insensitive) and reads the current user', async () => {
    const res = await login('  Member@Example.com ').expect(200);

    expect(res.body.data).toMatchObject({
      token_type: 'Bearer',
      expires_in: 3600,
      user: { email: EMAIL, role: 'USER', status: 'ACTIVE' },
    });
    // response ผ่าน schema: ไม่มี field ที่ไม่ได้ประกาศ (เช่น password_hash)
    expect(res.body.data.user).not.toHaveProperty('password_hash');
    expect(res.body.data.user.last_login_at).toMatch(/\+07:00$/);

    const me = await ctx
      .http()
      .get(`${API}/auth/me`)
      .auth(res.body.data.access_token, { type: 'bearer' })
      .expect(200);
    expect(me.body.data.email).toBe(EMAIL);
  });

  it('counts wrong passwords and warns before locking', async () => {
    await login(EMAIL, 'Wrong#1').expect(400);
    await login(EMAIL, 'Wrong#2').expect(400);
    const third = await login(EMAIL, 'Wrong#3').expect(400);
    expect(third.body.message[0]).toContain('ใส่ผิดได้อีก 2 ครั้ง');

    await login(EMAIL, 'Wrong#4').expect(400);
    await login(EMAIL, 'Wrong#5').expect(429);
    // ล็อกแล้ว รหัสถูกก็เข้าไม่ได้จนครบ 15 นาที
    await login().expect(429);

    // แจ้งเจ้าของบัญชีทางอีเมล
    const notice = await ctx.prisma.emailOutbox.findFirst({
      where: { to: EMAIL },
    });
    expect(notice?.subject).toContain('ตรวจพบความพยายามเข้าสู่ระบบที่น่าสงสัย');
  });

  it('rotates refresh tokens and rejects the old one', async () => {
    const { body } = await login().expect(200);

    const refreshed = await ctx
      .http()
      .post(`${API}/auth/refresh`)
      .send({ refresh_token: body.data.refresh_token })
      .expect(200);
    expect(refreshed.body.data.refresh_token).not.toBe(body.data.refresh_token);

    await ctx
      .http()
      .post(`${API}/auth/refresh`)
      .send({ refresh_token: body.data.refresh_token })
      .expect(400);
  });

  it('logout ends the session: the access token stops working at once', async () => {
    const { body } = await login().expect(200);
    const token = body.data.access_token;

    await ctx
      .http()
      .post(`${API}/auth/logout`)
      .auth(token, { type: 'bearer' })
      .expect(200);

    await ctx
      .http()
      .get(`${API}/auth/me`)
      .auth(token, { type: 'bearer' })
      .expect(401);
  });

  it('change-password revokes every session', async () => {
    const { body } = await login().expect(200);
    const token = body.data.access_token;

    await ctx
      .http()
      .post(`${API}/auth/change-password`)
      .auth(token, { type: 'bearer' })
      .send({ current_password: PASSWORD, new_password: 'Changed#Pass2' })
      .expect(200);

    await ctx
      .http()
      .get(`${API}/auth/me`)
      .auth(token, { type: 'bearer' })
      .expect(401);
    await login(EMAIL, 'Changed#Pass2').expect(200);
  });

  it('resets a forgotten password through the emailed link', async () => {
    const { body } = await login().expect(200);
    const oldSession = body.data.access_token;

    const forgot = await ctx
      .http()
      .post(`${API}/auth/forgot-password`)
      .send({ email: EMAIL })
      .expect(200);
    // อีเมลที่ไม่มีบัญชีได้คำตอบเดียวกัน
    const unknown = await ctx
      .http()
      .post(`${API}/auth/forgot-password`)
      .send({ email: 'nobody@example.com' })
      .expect(200);
    expect(unknown.body.data).toEqual(forgot.body.data);

    const token = await tokenFromLatestEmail(ctx.prisma, EMAIL);
    const check = await ctx
      .http()
      .post(`${API}/auth/reset-password/check`)
      .send({ token })
      .expect(200);
    expect(check.body.data.email).toBe(EMAIL);

    await ctx
      .http()
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'Reset#Pass3' })
      .expect(200);

    // ลิงก์ใช้ได้ครั้งเดียว และ session เดิมถูกปิด
    await ctx
      .http()
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'Again#Pass4' })
      .expect(400);
    await ctx
      .http()
      .get(`${API}/auth/me`)
      .auth(oldSession, { type: 'bearer' })
      .expect(401);
    await login(EMAIL, 'Reset#Pass3').expect(200);
  });

  it('enforces the password policy', async () => {
    await ctx
      .http()
      .post(`${API}/auth/forgot-password`)
      .send({ email: EMAIL })
      .expect(200);
    const token = await tokenFromLatestEmail(ctx.prisma, EMAIL);

    const res = await ctx
      .http()
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'weakpass' })
      .expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining([
        { field: 'password', error: 'รหัสผ่านต้องมีทั้งตัวพิมพ์เล็กและตัวพิมพ์ใหญ่' },
      ]),
    );
  });
});
