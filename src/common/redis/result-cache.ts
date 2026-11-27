/** คำสั่ง Redis ที่ ResultCache ใช้ (ioredis client ใช้ได้ตรง ๆ) */
export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    mode: 'EX',
    seconds: number,
  ): Promise<unknown>;
}

/** อ่าน cache นานกว่านี้ = ถือว่า Redis ใช้ไม่ได้ แล้วคำนวณสด (ไม่ให้ Redis ช้าลากทั้ง request) */
export const RESULT_CACHE_READ_TIMEOUT_MS = 300;

/** ผลที่ build คืนมา: cacheable = false ไม่เก็บใน Redis (เช่น service ภายนอกล่ม ได้ผลไม่ครบ) */
export type CacheBuild<T> = { value: T; cacheable: boolean };

/**
 * cache ผลที่คำนวณแพงใน Redis (ใช้ร่วมทุก instance) + รวมคำขอที่มาพร้อมกันใน instance เดียวให้คำนวณครั้งเดียว
 * - เจอใน Redis: คืนค่าที่เก็บไว้ (ผ่าน JSON: ใช้กับค่าที่ไม่มี Date / Decimal เท่านั้น)
 * - ไม่เจอ: คนแรกคำนวณ คนที่มาระหว่างนั้นรอผลเดียวกัน แล้วเก็บ ttlSeconds ถ้า cacheable
 * - Redis ล่ม / ช้า: คำนวณสด (ยังรวมคำขอพร้อมกันอยู่)
 *
 * ใช้: `private readonly cache = new ResultCache(redis.client)` แล้ว `cache.get(key, 60, build)`
 */
export class ResultCache {
  private readonly building = new Map<string, Promise<unknown>>();

  constructor(private readonly redis: CacheStore) {}

  async get<T>(
    key: string,
    ttlSeconds: number,
    build: () => Promise<CacheBuild<T>>,
  ): Promise<T> {
    const hit = await this.read(key);
    if (hit !== null) {
      try {
        return JSON.parse(hit) as T;
      } catch {
        // ค่าเสีย: คำนวณใหม่แล้วเขียนทับ
      }
    }

    const pending = this.building.get(key);
    if (pending !== undefined) return pending as Promise<T>;

    const task = build()
      .then(async ({ value, cacheable }) => {
        if (cacheable) {
          // then(): client ที่ throw แบบ sync (ไม่ใช่ reject) ก็ไม่ทำให้ request พัง
          await Promise.resolve()
            .then(() =>
              this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds),
            )
            .catch(() => undefined);
        }
        return value;
      })
      .finally(() => this.building.delete(key));
    this.building.set(key, task);
    return task;
  }

  private async read(key: string): Promise<string | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.redis.get(key),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), RESULT_CACHE_READ_TIMEOUT_MS);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
