/**
 * Redis ปลอมในหน่วยความจำสำหรับ unit test (รองรับเฉพาะคำสั่งที่แอปใช้)
 * ใช้: `const redis = new FakeRedis(); new SomeService({ client: redis } as unknown as RedisService)`
 */
export class FakeRedis {
  private readonly store = new Map<
    string,
    { value: string; expiresAt?: number }
  >();

  now = () => Date.now();

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.live(key)?.value ?? null);
  }

  set(key: string, value: string, ...args: (string | number)[]) {
    const upper = args.map((arg) => String(arg).toUpperCase());
    if (upper.includes('NX') && this.live(key)) return Promise.resolve(null);

    const exIndex = upper.indexOf('EX');
    const pxIndex = upper.indexOf('PX');
    const ttlMs =
      exIndex >= 0
        ? Number(args[exIndex + 1]) * 1000
        : pxIndex >= 0
          ? Number(args[pxIndex + 1])
          : undefined;
    this.store.set(key, {
      value,
      expiresAt: ttlMs === undefined ? undefined : this.now() + ttlMs,
    });
    return Promise.resolve('OK');
  }

  incr(key: string): Promise<number> {
    const entry = this.live(key);
    const next = Number(entry?.value ?? 0) + 1;
    this.store.set(key, { value: String(next), expiresAt: entry?.expiresAt });
    return Promise.resolve(next);
  }

  expire(key: string, seconds: number): Promise<number> {
    const entry = this.live(key);
    if (!entry) return Promise.resolve(0);
    entry.expiresAt = this.now() + seconds * 1000;
    return Promise.resolve(1);
  }

  del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.store.delete(key)) removed += 1;
    }
    return Promise.resolve(removed);
  }

  ping(): Promise<string> {
    return Promise.resolve('PONG');
  }

  flushall(): Promise<'OK'> {
    this.store.clear();
    return Promise.resolve('OK');
  }

  /** test เลื่อนเวลาเองได้: `redis.now = () => fixed` */
  private live(key: string) {
    const entry = this.store.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }
}
