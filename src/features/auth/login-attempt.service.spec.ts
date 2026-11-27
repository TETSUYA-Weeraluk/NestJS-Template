import { BadRequestException, HttpStatus } from '@nestjs/common';
import { testConfig } from '../../common/config/testing/test-config';
import type { RedisService } from '../../common/redis/redis.service';
import { FakeRedis } from '../../common/redis/testing/fake-redis';
import {
  INVALID_CREDENTIALS,
  LOGIN_LOCKED_MESSAGE,
  LoginAttemptService,
  loginFailureError,
} from './login-attempt.service';

const EMAIL = 'user@example.com';
const IP = '10.0.0.1';

function setup() {
  const redis = new FakeRedis();
  const service = new LoginAttemptService(
    { client: redis } as unknown as RedisService,
    testConfig({ LOGIN_LOCK_IP_MAX: '20' }),
  );
  return { service, redis };
}

describe('LoginAttemptService', () => {
  it('locks the IP + account pair on the 5th wrong password', async () => {
    const { service } = setup();
    const results = [];
    for (let i = 0; i < 5; i++)
      results.push(await service.recordFailure(EMAIL, IP));

    expect(results.map((r) => r.remaining)).toEqual([4, 3, 2, 1, 0]);
    expect(results.map((r) => r.pairLocked)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    await expect(service.assertNotLocked(EMAIL, IP)).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
    // IP อื่น (เพื่อนร่วมงาน) ยัง login บัญชีนี้ได้
    await expect(
      service.assertNotLocked(EMAIL, '10.0.0.2'),
    ).resolves.toBeUndefined();
  });

  it('locks the account after 10 failures from different IPs', async () => {
    const { service } = setup();
    for (let i = 0; i < 10; i++)
      await service.recordFailure(EMAIL, `10.0.1.${i}`);

    await expect(
      service.assertNotLocked(EMAIL, '10.0.9.9'),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  });

  it('locks an IP that sprays many accounts (LOGIN_LOCK_IP_MAX)', async () => {
    const { service } = setup();
    for (let i = 0; i < 20; i++)
      await service.recordFailure(`u${i}@example.com`, IP);

    await expect(
      service.assertNotLocked('new@example.com', IP),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  });

  it('clears the account counters after a successful login', async () => {
    const { service } = setup();
    for (let i = 0; i < 4; i++) await service.recordFailure(EMAIL, IP);

    await service.reset(EMAIL, IP);

    await expect(service.recordFailure(EMAIL, IP)).resolves.toMatchObject({
      remaining: 4,
    });
  });

  it('sends at most one lock notice per window', async () => {
    const { service } = setup();

    await expect(service.claimLockNotice(EMAIL)).resolves.toBe(true);
    await expect(service.claimLockNotice(EMAIL)).resolves.toBe(false);
  });
});

describe('loginFailureError', () => {
  it('says how many tries are left from the 3rd failure', () => {
    expect(loginFailureError(4).message).toBe(INVALID_CREDENTIALS);
    expect(loginFailureError(3).message).toBe(INVALID_CREDENTIALS);
    expect(loginFailureError(2)).toBeInstanceOf(BadRequestException);
    expect(loginFailureError(2).message).toContain('ใส่ผิดได้อีก 2 ครั้ง');
    expect(loginFailureError(0).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(loginFailureError(0).message).toBe(LOGIN_LOCKED_MESSAGE);
  });
});
