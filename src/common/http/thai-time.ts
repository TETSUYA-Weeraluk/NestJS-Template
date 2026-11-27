const THAI_OFFSET_MS = 7 * 60 * 60 * 1000;

/** ISO 8601 ตามเวลาไทย เช่น "2026-10-28T08:00:04.446+07:00" (เวลาเดียวกับ toISOString() แค่แสดงเป็น +07:00) */
export function toThaiIso(date: Date) {
  return new Date(date.getTime() + THAI_OFFSET_MS)
    .toISOString()
    .replace('Z', '+07:00');
}

/**
 * json replacer ของ Express: Date ทุกตัวใน response เป็นเวลาไทย (+07:00) แทน UTC (Z)
 * JSON.stringify เรียก Date.toJSON() ก่อนส่งให้ replacer จึงต้องดูค่าเดิมจาก this[key]
 */
export function thaiDateReplacer(
  this: Record<string, unknown>,
  key: string,
  value: unknown,
) {
  const raw = this[key];
  return raw instanceof Date && !Number.isNaN(raw.getTime())
    ? toThaiIso(raw)
    : value;
}
