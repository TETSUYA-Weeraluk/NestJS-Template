import { parseDurationMs } from '../utils/duration';
import { type Env, parseEnv } from './env.schema';

/** development ไม่ตั้ง MAIL_HOST = ส่งเข้า Mailpit ใน docker compose (ดูอีเมลที่ http://localhost:8025) */
export const DEV_MAILPIT = { host: 'localhost', port: 1025 } as const;

const DEV_CORS_ORIGINS = ['http://localhost:3000', 'http://localhost:5173'];

/**
 * config ที่ service ใช้ (จัดกลุ่มจาก ENV ที่ตรวจแล้ว)
 * อ่านผ่าน `ConfigService<AppConfig, true>` เช่น `config.get('auth', { infer: true })`
 * ทุก key ระดับบนสุดเป็น object: ConfigModule จะไม่เขียนค่ากลับเข้า process.env
 */
export function toAppConfig(env: Env) {
  const isProduction = env.NODE_ENV === 'production';

  return {
    app: {
      name: env.APP_NAME,
      env: env.NODE_ENV,
      isProduction,
      port: env.PORT,
      apiPrefix: env.API_PREFIX,
      corsOrigins: parseCorsOrigins(env.CORS_ORIGIN, env.NODE_ENV),
      trustProxy: parseTrustProxy(env.TRUST_PROXY),
      swaggerEnabled: env.SWAGGER_ENABLED ?? !isProduction,
      logFormat: env.LOG_FORMAT ?? (isProduction ? 'json' : 'text'),
    },
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DB_POOL_MAX,
      poolTimeoutMs: env.DB_POOL_TIMEOUT_MS,
    },
    redis: {
      url: env.REDIS_URL,
    },
    auth: {
      jwtSecret: env.JWT_SECRET,
      accessTokenTtlSeconds: Math.floor(
        parseDurationMs(env.JWT_EXPIRES_IN) / 1000,
      ),
      refreshTokenTtlMs: parseDurationMs(env.JWT_REFRESH_EXPIRES_IN),
      setPasswordTokenTtlMs: parseDurationMs(env.SET_PASSWORD_TOKEN_TTL),
      resetPasswordTokenTtlMs: parseDurationMs(env.RESET_PASSWORD_TOKEN_TTL),
    },
    throttle: {
      enabled: env.THROTTLE_ENABLED,
      limit: env.THROTTLE_LIMIT,
      userLimit: env.THROTTLE_USER_LIMIT,
      sensitivePerHour: env.THROTTLE_SENSITIVE_PER_HOUR,
      loginLockIpMax: env.LOGIN_LOCK_IP_MAX,
    },
    jobs: {
      enabled: env.JOBS_ENABLED,
    },
    mail: mailConfig(env),
    frontend: {
      url: env.FRONTEND_URL?.replace(/\/+$/, ''),
      loginPath: env.FRONTEND_LOGIN_PATH,
      setPasswordPath: env.FRONTEND_SET_PASSWORD_PATH,
      resetPasswordPath: env.FRONTEND_RESET_PASSWORD_PATH,
    },
  };
}

export type AppConfig = ReturnType<typeof toAppConfig>;

/** ใช้เป็น `validate` ของ ConfigModule: ตรวจ ENV แล้วคืน config ที่จัดกลุ่มแล้ว */
export function loadAppConfig(raw: Record<string, unknown>): AppConfig {
  return toAppConfig(parseEnv(raw));
}

export function parseCorsOrigins(
  value: string | undefined,
  nodeEnv: Env['NODE_ENV'],
): string[] {
  if (value?.trim()) {
    return value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }
  return nodeEnv === 'production' ? [] : DEV_CORS_ORIGINS;
}

function parseTrustProxy(value: string | undefined): boolean | number {
  if (!value || value === 'false') return false;
  return value === 'true' ? true : Number(value);
}

/**
 * ไม่ตั้ง MAIL_HOST = ปิดการส่ง (ยกเว้น development: ส่งเข้า Mailpit ไม่สน MAIL_PORT / USER / PASSWORD)
 * ตั้ง MAIL_HOST เอง (เช่นทดสอบส่งเข้ากล่องจริงจากเครื่อง dev) = ใช้ค่าที่ตั้ง
 */
function mailConfig(env: Env) {
  const base = {
    from: env.MAIL_FROM ?? `${env.APP_NAME} <noreply@localhost>`,
    workerEnabled: env.MAIL_WORKER_ENABLED,
  };
  if (!env.MAIL_HOST && env.NODE_ENV === 'development') {
    return {
      ...base,
      host: DEV_MAILPIT.host as string | undefined,
      port: DEV_MAILPIT.port as number,
      secure: false,
      user: undefined as string | undefined,
      password: undefined as string | undefined,
    };
  }
  return {
    ...base,
    host: env.MAIL_HOST,
    port: env.MAIL_PORT,
    secure: env.MAIL_SECURE ?? env.MAIL_PORT === 465,
    user: env.MAIL_USER,
    password: env.MAIL_PASSWORD,
  };
}
