import { z } from 'zod';
import { DURATION_PATTERN } from '../utils/duration';

/** ค่าตัวอย่างที่ห้ามใช้บน production (ค่าใน .env.example ต้องอยู่ในนี้ด้วย) */
export const INSECURE_SECRETS = new Set([
  'change-me',
  'change-me-in-production',
  'dev-only-secret-change-me-0123456789',
]);

/** ค่าว่างใน .env (`KEY=`) = ไม่ตั้ง ใช้ค่าเริ่มต้นแทน */
const unset = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema,
  );

const positiveInt = (fallback: number) =>
  unset(z.coerce.number().int().positive().default(fallback));

const flag = (fallback: boolean) => unset(z.stringbool().default(fallback));

const duration = (fallback: string) =>
  unset(
    z
      .string()
      .trim()
      .regex(DURATION_PATTERN, 'must look like 45s, 30m, 12h or 7d')
      .default(fallback),
  );

const frontendPath = (fallback: string) =>
  unset(z.string().startsWith('/', 'must start with /').default(fallback));

/**
 * ENV ทั้งหมดของแอป: ประกาศครั้งเดียวที่นี่ (ชนิด + ค่าเริ่มต้น + กฎ production)
 * แล้ว app-config.ts จัดเป็นกลุ่มให้ service ใช้ผ่าน ConfigService<AppConfig, true>
 */
export const envSchema = z
  .object({
    NODE_ENV: unset(
      z.enum(['development', 'test', 'production']).default('development'),
    ),
    /** ชื่อระบบ: Swagger, อีเมล, ชื่อ connection ของ Redis */
    APP_NAME: unset(z.string().default('NestJS Template')),
    PORT: positiveInt(3000),
    API_PREFIX: unset(
      z
        .string()
        .trim()
        .transform((value) => value.replace(/^\/+|\/+$/g, ''))
        .default('api/v1'),
    ),
    /** origin ที่อนุญาต คั่นด้วย comma · ไม่ตั้ง = localhost (dev / test), production ต้องตั้ง */
    CORS_ORIGIN: unset(z.string().optional()),
    /** จำนวน reverse proxy ข้างหน้า (เช่น Nginx 1 ตัว = 1) ไม่ตั้ง = ต่อตรง ใช้ IP ที่ต่อเข้ามา */
    TRUST_PROXY: unset(
      z
        .string()
        .regex(/^(\d+|true|false)$/, 'must be a hop count or true/false')
        .optional(),
    ),
    /** ไม่ตั้ง = เปิดเฉพาะที่ไม่ใช่ production */
    SWAGGER_ENABLED: unset(z.stringbool().optional()),
    /** ไม่ตั้ง = json บน production (ให้ระบบเก็บ log อ่านได้), text ที่อื่น */
    LOG_FORMAT: unset(z.enum(['text', 'json']).optional()),

    DATABASE_URL: z
      .string({ error: 'DATABASE_URL is required' })
      .regex(
        /^postgres(ql)?:\/\//,
        'must be a postgresql:// connection string',
      ),
    /** connection สูงสุดต่อ instance (รวมทุก instance ต้องไม่เกิน max_connections ของ Postgres) */
    DB_POOL_MAX: positiveInt(20),
    /** รอ connection ว่างนานเท่านี้แล้ว error (ไม่ให้ request ค้างเงียบ) */
    DB_POOL_TIMEOUT_MS: positiveInt(5000),

    REDIS_URL: z
      .string({ error: 'REDIS_URL is required' })
      .regex(/^rediss?:\/\//, 'must be a redis:// or rediss:// URL'),

    JWT_SECRET: z.string({ error: 'JWT_SECRET is required' }).min(1),
    /** อายุ access token */
    JWT_EXPIRES_IN: duration('1h'),
    /** อายุ refresh token (ต่ออายุทุกครั้งที่ refresh) */
    JWT_REFRESH_EXPIRES_IN: duration('7d'),
    /** อายุลิงก์ตั้งรหัสผ่านครั้งแรก (Admin สร้างบัญชีให้) */
    SET_PASSWORD_TOKEN_TTL: duration('24h'),
    /** อายุลิงก์ลืมรหัสผ่าน */
    RESET_PASSWORD_TOKEN_TTL: duration('1h'),

    /** false = ปิด rate limit ทุกเส้น (ล็อกใส่รหัสผิดต่อบัญชียังทำงาน) */
    THROTTLE_ENABLED: flag(true),
    /** เส้นที่ยังไม่ login: ครั้งต่อ IP ต่อนาที ต่อเส้น */
    THROTTLE_LIMIT: positiveInt(300),
    /** เส้นที่ login แล้ว: ครั้งต่อผู้ใช้ต่อนาที ต่อเส้น */
    THROTTLE_USER_LIMIT: positiveInt(120),
    /** เส้นอ่อนไหว (ลืม / ตั้งรหัสผ่าน): ครั้งต่อ IP ต่อชั่วโมง ต่อเส้น */
    THROTTLE_SENSITIVE_PER_HOUR: positiveInt(60),
    /** ใส่รหัสผิดรวมทุกบัญชีจาก IP เดียวใน 15 นาที */
    LOGIN_LOCK_IP_MAX: positiveInt(100),

    /** cron ของแอป (เช่นล้าง refresh token หมดอายุ) ปิดได้ถ้าแยก worker ไปรันต่างหาก */
    JOBS_ENABLED: flag(true),

    /** SMTP: ไม่ตั้ง = ไม่ส่งอีเมล (development ไม่ตั้ง = ส่งเข้า Mailpit localhost:1025) */
    MAIL_HOST: unset(z.string().optional()),
    MAIL_PORT: positiveInt(587),
    /** true = TLS ตั้งแต่ต่อ (พอร์ต 465) ไม่ตั้ง = true เฉพาะพอร์ต 465 (587 ใช้ STARTTLS) */
    MAIL_SECURE: unset(z.stringbool().optional()),
    MAIL_USER: unset(z.string().optional()),
    MAIL_PASSWORD: unset(z.string().optional()),
    /** ผู้ส่ง เช่น "ชื่อระบบ <noreply@example.com>" */
    MAIL_FROM: unset(z.string().optional()),
    /** worker ส่งอีเมลจากคิว ปิดได้ถ้าแยก worker ไปรันต่างหาก */
    MAIL_WORKER_ENABLED: flag(true),

    /** URL หน้าบ้าน ใช้ทำลิงก์ในอีเมล */
    FRONTEND_URL: unset(z.url().optional()),
    FRONTEND_LOGIN_PATH: frontendPath('/login'),
    FRONTEND_SET_PASSWORD_PATH: frontendPath('/set-password'),
    FRONTEND_RESET_PASSWORD_PATH: frontendPath('/reset-password'),
  })
  .superRefine((env, ctx) => {
    const issue = (path: keyof typeof env, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    if (env.NODE_ENV === 'production') {
      if (env.JWT_SECRET.length < 32 || INSECURE_SECRETS.has(env.JWT_SECRET)) {
        issue(
          'JWT_SECRET',
          'must be at least 32 random characters (not an example value) in production',
        );
      }
      if (!env.CORS_ORIGIN?.trim()) {
        issue(
          'CORS_ORIGIN',
          'is required in production (comma-separated origins)',
        );
      }
    } else if (env.JWT_SECRET.length < 16) {
      issue('JWT_SECRET', 'must be at least 16 characters');
    }

    if (env.MAIL_HOST) {
      if (!env.MAIL_FROM)
        issue('MAIL_FROM', 'is required when MAIL_HOST is set');
      if (!env.FRONTEND_URL) {
        issue(
          'FRONTEND_URL',
          'is required when MAIL_HOST is set (email links)',
        );
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** ตรวจ ENV: ผิดแล้วแอป start ไม่ขึ้น พร้อมบอกทุกตัวที่ผิดในครั้งเดียว */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
      )
      .join('\n');
    throw new Error(`Environment validation failed:\n${details}`);
  }
  return result.data;
}
