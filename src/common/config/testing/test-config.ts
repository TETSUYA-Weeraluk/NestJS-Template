import { ConfigService } from '@nestjs/config';
import { type AppConfig, loadAppConfig } from '../app-config';

/** ENV ขั้นต่ำที่ผ่าน validation (ใช้ใน unit test) */
export const TEST_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/app_test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'test-secret-0123456789',
} as const;

/** ConfigService จริงจาก ENV ทดสอบ: `new SomeService(testConfig({ THROTTLE_LIMIT: '5' }))` */
export function testConfig(env: Record<string, string> = {}) {
  return new ConfigService<AppConfig, true>(
    loadAppConfig({ ...TEST_ENV, ...env }),
  );
}
