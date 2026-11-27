import { setupSwagger } from '../src/app.setup';
import { API, createTestApp } from './test-app';

describe('App (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(() => ctx.app.close());

  it('serves liveness and readiness outside the API prefix', async () => {
    await ctx.http().get('/health').expect(200);

    const ready = await ctx.http().get('/health/ready').expect(200);
    expect(ready.body.data).toEqual({ status: 'ok', db: 'ok', redis: 'ok' });
  });

  it('wraps success responses and echoes the request id', async () => {
    const res = await ctx
      .http()
      .get('/health')
      .set('X-Request-Id', 'trace-123')
      .expect(200);

    expect(res.headers['x-request-id']).toBe('trace-123');
    expect(res.body).toEqual({
      success: true,
      statusCode: 200,
      data: { status: 'ok' },
      timestamp: expect.stringMatching(/\+07:00$/),
      requestId: 'trace-123',
    });
  });

  it('requires a token on every route by default', async () => {
    const res = await ctx.http().get(`${API}/auth/me`).expect(401);

    expect(res.body).toMatchObject({
      success: false,
      statusCode: 401,
      message: ['กรุณาเข้าสู่ระบบ'],
    });
  });

  it('returns field errors for invalid input', async () => {
    const res = await ctx
      .http()
      .post(`${API}/auth/login`)
      .send({ email: 'not-an-email', password: '' })
      .expect(400);

    expect(res.body.message).toEqual(
      expect.arrayContaining([
        { field: 'email', error: 'รูปแบบอีเมลไม่ถูกต้อง' },
        { field: 'password', error: 'กรุณากรอกรหัสผ่าน' },
      ]),
    );
  });

  it('answers unknown routes with the error envelope', async () => {
    const res = await ctx.http().get(`${API}/nope`).expect(404);
    expect(res.body.success).toBe(false);
  });

  it('builds the Swagger document for every controller', () => {
    const doc = setupSwagger(ctx.app, 'E2E App');

    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/health',
        `${API}/auth/login`,
        `${API}/users`,
        `${API}/users/{id}`,
      ]),
    );
  });
});
