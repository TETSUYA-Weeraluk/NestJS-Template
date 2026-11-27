import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** response ที่มีแค่ข้อความแจ้งผล */
export const MessageResponseSchema = z.object({ message: z.string() });
export class MessageResponseDto extends createZodDto(MessageResponseSchema, {
  codec: true,
}) {}
