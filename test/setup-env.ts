import { testDatabaseUrl } from './test-database';

// ตั้งก่อน import AppModule (ConfigModule ตรวจ ENV ตอน import) · ไม่อ่าน .env ของเครื่อง dev
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'e2e-secret-0123456789',
  APP_NAME: 'E2E App',
  FRONTEND_URL: 'https://app.example.com',
  // e2e ใช้ Redis ปลอม (ไม่มี Lua) · worker / cron ไม่รันเบื้องหลังระหว่าง test
  THROTTLE_ENABLED: 'false',
  MAIL_WORKER_ENABLED: 'false',
  JOBS_ENABLED: 'false',
  SWAGGER_ENABLED: 'false',
});
