import { Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from './progressive-throttler.storage';

export const STORAGE_TIMEOUT_MS = 500;

/**
 * ครอบ storage ของ rate limit: Redis ล่ม / ช้าเกิน 500ms = ให้ผ่าน (fail open)
 * ไม่อย่างนั้น Redis ล่มครั้งเดียว ทุก API ใช้ไม่ได้ทั้งระบบ (แลกกับช่วงนั้นไม่มี rate limit)
 */
export class FailOpenThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(FailOpenThrottlerStorage.name);

  constructor(private readonly inner: ThrottlerStorage) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.inner.increment(key, ttl, limit, blockDuration, throttlerName),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('rate limit storage timeout')),
            STORAGE_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      this.logger.warn(
        `Rate limit skipped (fail open): ${(error as Error).message}`,
      );
      return {
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
