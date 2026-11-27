import type { UserRole } from '../../generated/prisma/enums';

/** claim ใน access token */
export interface JwtPayload {
  /** user id */
  sub: string;
  /** RefreshToken.session_id ของ login นี้: logout / revoke แล้ว token นี้ใช้ต่อไม่ได้ */
  sid: string;
  role: UserRole;
}

/** req.user หลังผ่าน JwtAuthGuard (JwtStrategy.validate) */
export interface AuthenticatedUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: UserRole;
  session_id: string;
}
