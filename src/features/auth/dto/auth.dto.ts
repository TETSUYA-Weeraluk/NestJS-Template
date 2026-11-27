import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { emailSchema, UserResponseSchema } from '../../users/dto/user.dto';

const PASSWORD_SPECIAL_CHARS = /[!@#$%^&*(),.?":{}|<>_\-+=[\]\\/~`';]/;

/** กฎรหัสผ่านใหม่ (ตั้งครั้งแรก / เปลี่ยน / ลืมรหัสผ่าน) */
export const passwordSchema = z
  .string()
  .min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')
  .max(128, 'รหัสผ่านต้องไม่เกิน 128 ตัวอักษร')
  .refine((value) => /[a-z]/.test(value) && /[A-Z]/.test(value), {
    message: 'รหัสผ่านต้องมีทั้งตัวพิมพ์เล็กและตัวพิมพ์ใหญ่',
  })
  .refine((value) => /\d/.test(value), {
    message: 'รหัสผ่านต้องมีตัวเลขอย่างน้อย 1 ตัว',
  })
  .refine((value) => PASSWORD_SPECIAL_CHARS.test(value), {
    message: 'รหัสผ่านต้องมีอักขระพิเศษอย่างน้อย 1 ตัว',
  });

/** token สุ่มจากลิงก์ในอีเมล / refresh token (base64url 43 ตัว) */
const opaqueTokenSchema = z.string().trim().min(1).max(200);

export const LoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'กรุณากรอกรหัสผ่าน').max(128),
});
export class LoginDto extends createZodDto(LoginSchema) {}

export const RefreshSchema = z.object({ refresh_token: opaqueTokenSchema });
export class RefreshDto extends createZodDto(RefreshSchema) {}

export const ChangePasswordSchema = z.object({
  current_password: z.string().min(1, 'กรุณากรอกรหัสผ่านปัจจุบัน').max(128),
  new_password: passwordSchema,
});
export class ChangePasswordDto extends createZodDto(ChangePasswordSchema) {}

export const ForgotPasswordSchema = z.object({ email: emailSchema });
export class ForgotPasswordDto extends createZodDto(ForgotPasswordSchema) {}

export const PasswordTokenSchema = z.object({ token: opaqueTokenSchema });
export class PasswordTokenDto extends createZodDto(PasswordTokenSchema) {}

export const CompletePasswordSchema = z.object({
  token: opaqueTokenSchema,
  password: passwordSchema,
});
export class CompletePasswordDto extends createZodDto(CompletePasswordSchema) {}

export const TokenPairSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  token_type: z.literal('Bearer'),
  /** อายุ access token (วินาที) */
  expires_in: z.number().int(),
});
export class TokenPairDto extends createZodDto(TokenPairSchema, {
  codec: true,
}) {}
export type TokenPair = z.infer<typeof TokenPairSchema>;

export const LoginResponseSchema = TokenPairSchema.extend({
  user: UserResponseSchema,
});
export class LoginResponseDto extends createZodDto(LoginResponseSchema, {
  codec: true,
}) {}

/** เจ้าของลิงก์: หน้าบ้านแสดงก่อนให้กรอกรหัสผ่าน */
export const TokenOwnerSchema = z.object({
  email: z.email(),
  first_name: z.string(),
  last_name: z.string(),
});
export class TokenOwnerDto extends createZodDto(TokenOwnerSchema, {
  codec: true,
}) {}
