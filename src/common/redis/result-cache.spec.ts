import { ResultCache } from './result-cache';
import { FakeRedis } from './testing/fake-redis';

describe('ResultCache', () => {
  it('builds once, then serves from Redis', async () => {
    const cache = new ResultCache(new FakeRedis());
    const build = jest
      .fn()
      .mockResolvedValue({ value: { n: 1 }, cacheable: true });

    await expect(cache.get('k', 60, build)).resolves.toEqual({ n: 1 });
    await expect(cache.get('k', 60, build)).resolves.toEqual({ n: 1 });

    expect(build).toHaveBeenCalledTimes(1);
  });

  it('shares one build between concurrent callers', async () => {
    const cache = new ResultCache(new FakeRedis());
    let resolve!: (value: { value: number; cacheable: boolean }) => void;
    const build = jest.fn(
      () =>
        new Promise<{ value: number; cacheable: boolean }>(
          (r) => (resolve = r),
        ),
    );

    const first = cache.get('k', 60, build);
    const second = cache.get('k', 60, build);
    await new Promise(setImmediate);
    resolve({ value: 42, cacheable: true });

    await expect(Promise.all([first, second])).resolves.toEqual([42, 42]);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('does not store results marked not cacheable', async () => {
    const cache = new ResultCache(new FakeRedis());
    const build = jest
      .fn()
      .mockResolvedValue({ value: 'partial', cacheable: false });

    await cache.get('k', 60, build);
    await cache.get('k', 60, build);

    expect(build).toHaveBeenCalledTimes(2);
  });

  it('builds live when Redis is down', async () => {
    const redis = {
      get: jest.fn().mockRejectedValue(new Error('down')),
      set: jest.fn().mockRejectedValue(new Error('down')),
    };
    const cache = new ResultCache(redis);

    await expect(
      cache.get('k', 60, () =>
        Promise.resolve({ value: 'live', cacheable: true }),
      ),
    ).resolves.toBe('live');
  });
});
