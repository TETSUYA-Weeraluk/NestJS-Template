import type { ThrottlerStorage } from '@nestjs/throttler';
import {
  FailOpenThrottlerStorage,
  STORAGE_TIMEOUT_MS,
} from './fail-open-throttler.storage';
import {
  BLOCK_STEPS_MS,
  ProgressiveThrottlerStorage,
} from './progressive-throttler.storage';

describe('ProgressiveThrottlerStorage', () => {
  it('runs the Lua script with route-scoped keys and converts ms to seconds', async () => {
    const redis = { eval: jest.fn().mockResolvedValue([4, 1500, 1, 60_000]) };
    const storage = new ProgressiveThrottlerStorage(redis);

    const record = await storage.increment(
      'route:caller',
      60_000,
      3,
      0,
      'default',
    );

    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      3,
      'throttle:{route:caller:default}:hits',
      'throttle:{route:caller:default}:blocked',
      'throttle:{route:caller:default}:strikes',
      60_000,
      3,
      expect.any(Number),
      ...BLOCK_STEPS_MS,
    );
    expect(record).toEqual({
      totalHits: 4,
      timeToExpire: 2,
      isBlocked: true,
      timeToBlockExpire: 60,
    });
  });
});

describe('FailOpenThrottlerStorage', () => {
  const open = {
    totalHits: 0,
    timeToExpire: 0,
    isBlocked: false,
    timeToBlockExpire: 0,
  };

  it('lets the request through when Redis fails', async () => {
    const inner: ThrottlerStorage = {
      increment: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    };

    await expect(
      new FailOpenThrottlerStorage(inner).increment('k', 1, 1, 0, 'default'),
    ).resolves.toEqual(open);
  });

  it('lets the request through when Redis is too slow', async () => {
    jest.useFakeTimers();
    const inner: ThrottlerStorage = {
      increment: () => new Promise(() => undefined),
    };

    const pending = new FailOpenThrottlerStorage(inner).increment(
      'k',
      1,
      1,
      0,
      'default',
    );
    jest.advanceTimersByTime(STORAGE_TIMEOUT_MS);

    await expect(pending).resolves.toEqual(open);
    jest.useRealTimers();
  });
});
