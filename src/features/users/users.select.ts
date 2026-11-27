import type { UserSelect } from '../../generated/prisma/models';

/** field ที่ตอบออก API (ตรงกับ UserResponseSchema) ห้ามใส่ password_hash */
export const userSelect = {
  id: true,
  email: true,
  first_name: true,
  last_name: true,
  role: true,
  status: true,
  last_login_at: true,
  created_at: true,
  updated_at: true,
} as const satisfies UserSelect;
