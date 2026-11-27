import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AppConfig } from '../../../common/config/app-config';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type {
  AuthenticatedUser,
  JwtPayload,
} from '../../../common/types/auth.types';
import { SESSION_EXPIRED } from '../session.service';

/**
 * ตรวจ access token ทุก request แล้วอ่านผู้ใช้จาก DB (1 query):
 * session ต้องยังเปิดอยู่ (มี refresh token ที่ยังไม่ revoke / หมดอายุ) และบัญชีต้อง ACTIVE
 * → logout / ระงับ / ลบ / เปลี่ยนรหัสผ่าน มีผลทันที และ role ใช้ค่าล่าสุดใน DB ไม่ใช่ค่าใน token
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('auth.jwtSecret', { infer: true }),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: Partial<JwtPayload>): Promise<AuthenticatedUser> {
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      throw new UnauthorizedException(SESSION_EXPIRED);
    }

    const session = await this.prisma.refreshToken.findFirst({
      where: {
        session_id: payload.sid,
        user_id: payload.sub,
        revoked_at: null,
        expires_at: { gt: new Date() },
      },
      select: {
        user: {
          select: {
            id: true,
            email: true,
            first_name: true,
            last_name: true,
            role: true,
            status: true,
            deleted_at: true,
          },
        },
      },
    });

    const user = session?.user;
    if (!user || user.status !== 'ACTIVE' || user.deleted_at) {
      throw new UnauthorizedException(SESSION_EXPIRED);
    }

    return {
      id: user.id,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role: user.role,
      session_id: payload.sid,
    };
  }
}
