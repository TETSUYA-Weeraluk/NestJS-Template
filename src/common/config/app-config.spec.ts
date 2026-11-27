import { DEV_MAILPIT, loadAppConfig } from './app-config';
import { TEST_ENV } from './testing/test-config';

const PROD_ENV = {
  ...TEST_ENV,
  NODE_ENV: 'production',
  JWT_SECRET: 'x'.repeat(32),
  CORS_ORIGIN: 'https://app.example.com',
};

describe('loadAppConfig', () => {
  it('applies defaults when optional ENV is missing', () => {
    const config = loadAppConfig({ ...TEST_ENV });

    expect(config.app).toMatchObject({
      port: 3000,
      apiPrefix: 'api/v1',
      trustProxy: false,
      swaggerEnabled: true,
      logFormat: 'text',
    });
    expect(config.auth.accessTokenTtlSeconds).toBe(3600);
    expect(config.auth.refreshTokenTtlMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(config.throttle).toEqual({
      enabled: true,
      limit: 300,
      userLimit: 120,
      sensitivePerHour: 60,
      loginLockIpMax: 100,
    });
  });

  it('treats blank values in .env as unset', () => {
    const config = loadAppConfig({
      ...TEST_ENV,
      PORT: '',
      THROTTLE_ENABLED: ' ',
      MAIL_HOST: '',
    });

    expect(config.app.port).toBe(3000);
    expect(config.throttle.enabled).toBe(true);
    expect(config.mail.host).toBeUndefined();
  });

  it('parses flags, numbers, lists and trims the API prefix', () => {
    const config = loadAppConfig({
      ...TEST_ENV,
      PORT: '8080',
      API_PREFIX: '/api/v2/',
      THROTTLE_ENABLED: 'false',
      TRUST_PROXY: '1',
      CORS_ORIGIN: 'https://a.example.com, https://b.example.com',
    });

    expect(config.app.port).toBe(8080);
    expect(config.app.apiPrefix).toBe('api/v2');
    expect(config.throttle.enabled).toBe(false);
    expect(config.app.trustProxy).toBe(1);
    expect(config.app.corsOrigins).toEqual([
      'https://a.example.com',
      'https://b.example.com',
    ]);
  });

  it('reports every invalid variable at once', () => {
    let message = '';
    try {
      loadAppConfig({
        NODE_ENV: 'test',
        PORT: 'abc',
        JWT_EXPIRES_IN: '1 week',
      });
    } catch (error) {
      message = (error as Error).message;
    }

    for (const key of [
      'DATABASE_URL',
      'REDIS_URL',
      'JWT_SECRET',
      'PORT',
      'JWT_EXPIRES_IN',
    ]) {
      expect(message).toContain(key);
    }
  });

  it('sends mail to Mailpit in development when MAIL_HOST is not set', () => {
    const config = loadAppConfig({ ...TEST_ENV, NODE_ENV: 'development' });

    expect(config.mail).toMatchObject({
      host: DEV_MAILPIT.host,
      port: DEV_MAILPIT.port,
      secure: false,
    });
  });

  it('uses TLS only on port 465 unless MAIL_SECURE says otherwise', () => {
    const mail = (env: Record<string, string>) =>
      loadAppConfig({
        ...TEST_ENV,
        MAIL_HOST: 'smtp.example.com',
        MAIL_FROM: 'App <noreply@example.com>',
        FRONTEND_URL: 'https://app.example.com/',
        ...env,
      });

    expect(mail({ MAIL_PORT: '465' }).mail.secure).toBe(true);
    expect(mail({ MAIL_PORT: '587' }).mail.secure).toBe(false);
    expect(mail({ MAIL_PORT: '587', MAIL_SECURE: 'true' }).mail.secure).toBe(
      true,
    );
    // slash ท้าย URL หน้าบ้านถูกตัด (ลิงก์ในอีเมลไม่มี //)
    expect(mail({}).frontend.url).toBe('https://app.example.com');
  });

  it('requires MAIL_FROM and FRONTEND_URL once MAIL_HOST is set', () => {
    expect(() =>
      loadAppConfig({ ...TEST_ENV, MAIL_HOST: 'smtp.example.com' }),
    ).toThrow(/MAIL_FROM[\s\S]*FRONTEND_URL/);
  });

  describe('production', () => {
    it('accepts a strong secret and explicit CORS origins', () => {
      const config = loadAppConfig(PROD_ENV);

      expect(config.app.isProduction).toBe(true);
      expect(config.app.swaggerEnabled).toBe(false);
      expect(config.app.logFormat).toBe('json');
    });

    it('rejects short or example JWT secrets', () => {
      expect(() =>
        loadAppConfig({ ...PROD_ENV, JWT_SECRET: 'short-secret' }),
      ).toThrow(/JWT_SECRET/);
      expect(() =>
        loadAppConfig({
          ...PROD_ENV,
          JWT_SECRET: 'dev-only-secret-change-me-0123456789',
        }),
      ).toThrow(/JWT_SECRET/);
    });

    it('requires CORS_ORIGIN', () => {
      expect(() => loadAppConfig({ ...PROD_ENV, CORS_ORIGIN: '' })).toThrow(
        /CORS_ORIGIN/,
      );
    });
  });
});
