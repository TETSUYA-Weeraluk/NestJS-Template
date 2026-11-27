import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { dateTimeSchema } from '../../../common/dto/date-time.schema';
import {
  paginatedSchema,
  paginationQuerySchema,
} from '../../../common/pagination/pagination.schema';

/** อีเมล = ชื่อผู้ใช้: เก็บเป็นตัวพิมพ์เล็กไม่มีช่องว่าง (ค้นหา / login ใช้ค่าเดียวกัน) */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('รูปแบบอีเมลไม่ถูกต้อง').max(254));

export const UserRoleSchema = z.enum(['ADMIN', 'USER']);
export const UserStatusSchema = z.enum([
  'PENDING_VERIFICATION',
  'ACTIVE',
  'SUSPENDED',
]);

const nameSchema = z.string().trim().min(1, 'กรุณากรอกชื่อ').max(100);

export const UserResponseSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  first_name: z.string(),
  last_name: z.string(),
  role: UserRoleSchema,
  status: UserStatusSchema,
  last_login_at: dateTimeSchema.nullable(),
  created_at: dateTimeSchema,
  updated_at: dateTimeSchema,
});
/** response DTO ใช้ codec: true เสมอ (Date → ISO เวลาไทย ดู dateTimeSchema) */
export class UserResponseDto extends createZodDto(UserResponseSchema, {
  codec: true,
}) {}
export type UserResponse = z.infer<typeof UserResponseSchema>;

export const PaginatedUsersSchema = paginatedSchema(UserResponseSchema);
export class PaginatedUsersDto extends createZodDto(PaginatedUsersSchema, {
  codec: true,
}) {}

export const UsersQuerySchema = paginationQuerySchema([
  'created_at',
  'email',
  'first_name',
  'last_name',
  'last_login_at',
]).extend({
  role: UserRoleSchema.optional(),
  status: UserStatusSchema.optional(),
});
export class UsersQueryDto extends createZodDto(UsersQuerySchema) {}
export type UsersQuery = z.infer<typeof UsersQuerySchema>;

/** Admin สร้างบัญชี: ไม่รับรหัสผ่าน ผู้ใช้ตั้งเองจากลิงก์ในอีเมล */
export const CreateUserSchema = z.object({
  email: emailSchema,
  first_name: nameSchema,
  last_name: nameSchema,
  role: UserRoleSchema.default('USER'),
});
export class CreateUserDto extends createZodDto(CreateUserSchema) {}

export const UpdateUserSchema = z
  .object({
    first_name: nameSchema,
    last_name: nameSchema,
    role: UserRoleSchema,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'ไม่มีข้อมูลที่ต้องการแก้ไข');
export class UpdateUserDto extends createZodDto(UpdateUserSchema) {}
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;
