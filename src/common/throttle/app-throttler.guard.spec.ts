import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { testConfig } from '../config/testing/test-config';
import { AppThrottlerGuard, limitByCaller } from './app-throttler.guard';
import { ThrottleTier } from './throttle-tier';

@Controller()
class DemoController {
  @Get('normal')
  normal() {
    return 'ok';
  }

  @ThrottleTier('sensitive')
  @Get('sensitive')
  sensitive() {
    return 'ok';
  }
}

describe('AppThrottlerGuard', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      // storage ในหน่วยความจำ (ของจริงใช้ Redis) · ปกติ 3 ครั้ง/นาที, sensitive 1 ครั้ง/ชั่วโมง
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [{ ttl: 60_000, limit: limitByCaller(3, 10) }],
        }),
      ],
      controllers: [DemoController],
      providers: [
        {
          provide: ConfigService,
          useValue: testConfig({ THROTTLE_SENSITIVE_PER_HOUR: '1' }),
        },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('uses the normal limit per route', async () => {
    for (let i = 0; i < 3; i++) {
      await request(app.getHttpServer()).get('/normal').expect(200);
    }
    await request(app.getHttpServer()).get('/normal').expect(429);
  });

  it('uses the tier limit on @ThrottleTier routes', async () => {
    const first = await request(app.getHttpServer())
      .get('/sensitive')
      .expect(200);
    // tier sensitive นับเป็นชั่วโมง
    expect(Number(first.headers['x-ratelimit-reset'])).toBeGreaterThan(60);

    await request(app.getHttpServer()).get('/sensitive').expect(429);
  });
});

describe('limitByCaller', () => {
  const contextFor = (user?: { id: string }) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

  it('counts logged-in callers with the per-user limit', () => {
    const limit = limitByCaller(300, 120);

    expect(limit(contextFor({ id: 'u1' }))).toBe(120);
    expect(limit(contextFor())).toBe(300);
  });
});
