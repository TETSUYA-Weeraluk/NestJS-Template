import { z } from 'zod';
import { toThaiIso } from '../http/thai-time';

/**
 * Date ใน response schema: service คืน Date → ตอบเป็น ISO เวลาไทย "2026-10-28T08:00:04.446+07:00"
 * และ Swagger แสดงเป็น string (date-time) ซึ่ง z.date() ตรง ๆ ทำไม่ได้ (แปลงเป็น JSON Schema ไม่ได้)
 *
 * ใช้กับ DTO ที่สร้างด้วย `createZodDto(schema, { codec: true })` (ZodSerializerInterceptor เรียก schema.encode)
 */
export const dateTimeSchema = z.codec(
  z.iso.datetime({ offset: true }),
  z.date(),
  {
    decode: (value) => new Date(value),
    encode: (date) => toThaiIso(date),
  },
);
