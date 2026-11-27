import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis } from 'ioredis';

export type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

const MINUTE = 60_000;

/** เกิน limit ครั้งที่ 1, 2, 3, ... บล็อกนานเท่านี้ (ครั้งที่ 6 ขึ้นไป = 60 นาที) */
export const BLOCK_STEPS_MS = [1, 3, 5, 10, 30, 60].map((m) => m * MINUTE);

/** ไม่เกิน limit อีกเลยนานเท่านี้หลังหมดเวลาบล็อก = ลืมประวัติ กลับไปเริ่มที่ 1 นาที */
export const STRIKE_FORGET_MS = 60 * MINUTE;

/**
 * นับครั้ง + บล็อกแบบเพิ่มขั้นใน Redis (atomic ด้วย Lua ใช้ร่วมทุก instance)
 * - ยังถูกบล็อก: ตอบเวลาบล็อกที่เหลือ (ไม่นับครั้ง)
 * - เกิน limit: นับเป็น strike แล้วบล็อกตาม BLOCK_STEPS_MS และล้างตัวนับ
 *   (หมดเวลาบล็อกแล้วได้โควตาเต็มรอบใหม่)
 * KEYS: hits, blocked, strikes · ARGV: ttl, limit, forgetMs, ...steps
 */
const SCRIPT = `
local blockLeft = redis.call('PTTL', KEYS[2])
if blockLeft > 0 then
  return { 0, 0, 1, blockLeft }
end
local hits = redis.call('INCR', KEYS[1])
local ttlLeft = redis.call('PTTL', KEYS[1])
if ttlLeft <= 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttlLeft = tonumber(ARGV[1])
end
if hits > tonumber(ARGV[2]) then
  local strikes = redis.call('INCR', KEYS[3])
  local steps = #ARGV - 3
  local block = tonumber(ARGV[3 + math.min(strikes, steps)])
  redis.call('SET', KEYS[2], 1, 'PX', block)
  redis.call('PEXPIRE', KEYS[3], block + tonumber(ARGV[3]))
  redis.call('DEL', KEYS[1])
  return { hits, ttlLeft, 1, block }
end
return { hits, ttlLeft, 0, 0 }
`;

/**
 * storage ของ rate limit: เกิน limit บล็อก 1 นาที ถ้าเกินซ้ำเพิ่มเป็น 3 / 5 / 10 / 30 / 60 นาที
 * ไม่ใช้ blockDuration ของ @Throttle
 */
export class ProgressiveThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: Pick<Redis, 'eval'>) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    _blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    // {...} = hash tag: 3 key อยู่ slot เดียวกันใน Redis Cluster
    const prefix = `throttle:{${key}:${throttlerName}}`;
    const [totalHits, timeToExpire, isBlocked, timeToBlockExpire] =
      (await this.redis.eval(
        SCRIPT,
        3,
        `${prefix}:hits`,
        `${prefix}:blocked`,
        `${prefix}:strikes`,
        ttl,
        limit,
        STRIKE_FORGET_MS,
        ...BLOCK_STEPS_MS,
      )) as [number, number, number, number];
    return {
      totalHits,
      // ThrottlerGuard ใช้เป็นวินาที (header X-RateLimit-Reset / Retry-After)
      timeToExpire: Math.ceil(timeToExpire / 1000),
      isBlocked: isBlocked === 1,
      timeToBlockExpire: Math.ceil(timeToBlockExpire / 1000),
    };
  }
}
