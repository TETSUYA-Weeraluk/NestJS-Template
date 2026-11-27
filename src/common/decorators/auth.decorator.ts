import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import type { UserRole } from '../../generated/prisma/enums';

export const ROLES_KEY = 'auth:roles';

/**
 * จำกัด role ที่เรียกเส้นนี้ได้ (RolesGuard ตรวจ) ใส่ที่ controller หรือ handler ก็ได้
 * ไม่ใส่ = ผู้ใช้ที่ login แล้วทุก role
 *
 * @example `@Auth('ADMIN')`
 */
export function Auth(...roles: UserRole[]) {
  return applyDecorators(
    SetMetadata(ROLES_KEY, roles),
    ApiForbiddenResponse({ description: `ต้องเป็น ${roles.join(' / ')}` }),
  );
}
