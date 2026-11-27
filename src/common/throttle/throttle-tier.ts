import { SetMetadata } from '@nestjs/common';

export const THROTTLE_TIER_KEY = 'throttle:tier';

/**
 * ระดับ rate limit ของเส้นที่ต่างจากค่าปกติ (ค่าปกติ: THROTTLE_LIMIT ต่อ IP / THROTTLE_USER_LIMIT ต่อผู้ใช้ ต่อนาที)
 * - sensitive: เส้นที่ส่งอีเมล / ตรวจ token ทางอีเมล ใช้ THROTTLE_SENSITIVE_PER_HOUR ต่อชั่วโมง
 * - heavy: เส้นที่กิน CPU / DB มาก (export ไฟล์, รายงาน) คงที่ 20 ครั้งต่อนาที
 * นับแยกต่อเส้น ต่อคนเรียก (login แล้วนับต่อผู้ใช้ ยังไม่ login นับต่อ IP)
 */
export type ThrottleTierName = 'sensitive' | 'heavy';

export const HEAVY_LIMIT_PER_MINUTE = 20;

/** @example `@ThrottleTier('sensitive')` */
export const ThrottleTier = (tier: ThrottleTierName) =>
  SetMetadata(THROTTLE_TIER_KEY, tier);

/** ข้อความ 429: บอกเวลาที่ต้องรอเป็นนาที (ปัดขึ้น อย่างน้อย 1) ตรงกับ header Retry-After (วินาที) */
export function throttleMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `ส่งคำขอบ่อยเกินไป กรุณารอ ${minutes} นาทีแล้วลองใหม่`;
}
