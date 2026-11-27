const UNIT_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
} as const;

/** รูปแบบที่รับ: ตัวเลข + หน่วย s / m / h / d เช่น 45s, 30m, 12h, 7d */
export const DURATION_PATTERN = /^(\d+)\s*([smhd])$/i;

/** แปลง '7d', '12h', '30m', '45s' เป็น milliseconds */
export function parseDurationMs(value: string): number {
  const match = DURATION_PATTERN.exec(value.trim());
  if (!match) {
    throw new Error(
      `Invalid duration "${value}" (expected e.g. 45s, 30m, 12h, 7d)`,
    );
  }
  const unit = match[2].toLowerCase() as keyof typeof UNIT_MS;
  return Number(match[1]) * UNIT_MS[unit];
}
