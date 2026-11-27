import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import { FakeRedis } from '../src/common/redis/testing/fake-redis';
import { hashPassword } from '../src/features/auth/password';

export const API = '/api/v1';

/**
 * แอปจริงทั้งก้อน (AppModule + configureApp เหมือน main.ts) ต่อ Postgres จริง
 * แทน Redis ด้วย FakeRedis (e2e ต้องการแค่ Postgres)
 */
export async function createTestApp() {
  const redis = new FakeRedis();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RedisService)
    .useValue({ client: redis, onApplicationShutdown: () => undefined })
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  if (process.env.TEST_LOGS !== 'true') Logger.overrideLogger(false);
  await app.init();

  const prisma = app.get(PrismaService);
  return { app, prisma, redis, http: () => request(app.getHttpServer()) };
}

/** ล้างข้อมูลทุกตารางใน DB ทดสอบ (`_test` เท่านั้น ดู test-database.ts) และ Redis ปลอม */
export async function resetState(ctx: {
  prisma: PrismaService;
  redis: FakeRedis;
}) {
  await ctx.prisma.$executeRawUnsafe(
    'TRUNCATE audit_logs, email_outbox, password_tokens, refresh_tokens, users CASCADE',
  );
  await ctx.redis.flushall();
}

export async function createActiveUser(
  prisma: PrismaService,
  data: { email: string; password: string; role?: 'ADMIN' | 'USER' },
) {
  return prisma.user.create({
    data: {
      email: data.email,
      email_key: data.email,
      first_name: 'Test',
      last_name: data.role === 'ADMIN' ? 'Admin' : 'User',
      role: data.role ?? 'USER',
      status: 'ACTIVE',
      password_hash: await hashPassword(data.password),
    },
  });
}

/** token จากลิงก์ในอีเมลล่าสุดที่ส่งถึง `to` (ส่งไม่ออกใน test: อยู่ในคิว email_outbox) */
export async function tokenFromLatestEmail(prisma: PrismaService, to: string) {
  const mail = await prisma.emailOutbox.findFirstOrThrow({
    where: { to },
    orderBy: { created_at: 'desc' },
  });
  const match = /[?&]token=([^\s&"]+)/.exec(mail.text);
  if (!match) throw new Error(`No token link in email "${mail.subject}"`);
  return decodeURIComponent(match[1]);
}
