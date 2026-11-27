import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { AppConfig } from '../../common/config/app-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { JwtPayload } from '../../common/types/auth.types';
import type { Prisma } from '../../generated/prisma/client';
import type { UserRole } from '../../generated/prisma/enums';
import type { TokenPair } from './dto/auth.dto';

/** refresh พร้อมกันหลาย tab: token เก่าที่เพิ่ง rotate ไม่ถึง 10 วิ ยังไม่ถือว่าโดนขโมย */
export const REFRESH_REUSE_GRACE_MS = 10_000;

export const SESSION_EXPIRED = 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่';

type Db = Prisma.TransactionClient | PrismaService;

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * session ของการ login (1 session = refresh token ทุกตัวที่ rotate มาจาก login เดียวกัน)
 * - access token (JWT สั้น) มี claim `sid` = session_id
 * - refresh token สุ่ม 256 บิต เก็บเฉพาะ sha256 · ทุกครั้งที่ refresh ได้ token ใหม่ ตัวเก่าใช้ไม่ได้ (rotation)
 * - token ที่ rotate ไปแล้วถูกใช้ซ้ำ = น่าจะหลุด → ปิดทั้ง session
 * - JwtStrategy ตรวจว่า session ยังเปิดอยู่ทุก request: logout / revoke แล้ว access token ใช้ต่อไม่ได้ทันที
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService<AppConfig, true>,
  ) {
    const auth = config.get('auth', { infer: true });
    this.accessTtlSeconds = auth.accessTokenTtlSeconds;
    this.refreshTtlMs = auth.refreshTokenTtlMs;
  }

  /** login สำเร็จ: เปิด session ใหม่ */
  async start(user: { id: string; role: UserRole }): Promise<TokenPair> {
    const sessionId = randomUUID();
    const refreshToken = await this.createRefreshToken(
      this.prisma,
      user.id,
      sessionId,
    );
    return this.tokenPair(user, sessionId, refreshToken);
  }

  /** ต่ออายุ: refresh token เดิมใช้ไม่ได้อีก ได้คู่ใหม่ใน session เดิม */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { token_hash: hashToken(refreshToken) },
      select: {
        id: true,
        session_id: true,
        user_id: true,
        expires_at: true,
        revoked_at: true,
        user: {
          select: { id: true, role: true, status: true, deleted_at: true },
        },
      },
    });

    if (!stored || stored.expires_at <= new Date()) {
      throw new BadRequestException(SESSION_EXPIRED);
    }
    if (stored.revoked_at) {
      await this.handleReuse(stored);
      throw new BadRequestException(SESSION_EXPIRED);
    }
    if (stored.user.status !== 'ACTIVE' || stored.user.deleted_at) {
      throw new BadRequestException(SESSION_EXPIRED);
    }

    const next = await this.prisma.$transaction(async (tx) => {
      // revoked_at: null กัน refresh ซ้อนกัน 2 request แล้วได้ token ใหม่ทั้งคู่
      const { count } = await tx.refreshToken.updateMany({
        where: { id: stored.id, revoked_at: null },
        data: { revoked_at: new Date() },
      });
      if (count === 0) throw new BadRequestException(SESSION_EXPIRED);
      return this.createRefreshToken(tx, stored.user_id, stored.session_id);
    });

    return this.tokenPair(stored.user, stored.session_id, next);
  }

  /** logout: ปิด session นี้ (access token ของ session นี้ใช้ต่อไม่ได้ทันที) */
  async revokeSession(userId: string, sessionId: string, db: Db = this.prisma) {
    await db.refreshToken.updateMany({
      where: { user_id: userId, session_id: sessionId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  /** ปิดทุก session ของผู้ใช้ (เปลี่ยนรหัสผ่าน / ระงับ / ลบ) เรียกใน transaction เดียวกับการเปลี่ยนแปลงได้ */
  async revokeAllForUser(userId: string, db: Db = this.prisma) {
    await db.refreshToken.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  /**
   * token ที่ rotate ไปแล้วถูกเอากลับมาใช้ = อีกฝั่งได้ token ใหม่ไปแล้ว (น่าจะหลุด)
   * → ปิดทั้ง session ให้ทั้งเจ้าของและคนร้ายต้อง login ใหม่
   * ยกเว้นช่วง grace สั้น ๆ หลัง rotate (หลาย tab refresh พร้อมกัน) เพื่อไม่ให้ logout ผู้ใช้ปกติ
   */
  private async handleReuse(token: {
    user_id: string;
    session_id: string;
    revoked_at: Date | null;
  }) {
    const revokedAgoMs = Date.now() - (token.revoked_at?.getTime() ?? 0);
    if (revokedAgoMs < REFRESH_REUSE_GRACE_MS) return;

    const { count } = await this.prisma.refreshToken.updateMany({
      where: { session_id: token.session_id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (count > 0) {
      this.logger.warn(
        `Refresh token reuse detected: revoked session ${token.session_id} of user ${token.user_id}`,
      );
    }
  }

  private async createRefreshToken(db: Db, userId: string, sessionId: string) {
    const token = randomBytes(32).toString('base64url');
    await db.refreshToken.create({
      data: {
        token_hash: hashToken(token),
        user_id: userId,
        session_id: sessionId,
        expires_at: new Date(Date.now() + this.refreshTtlMs),
      },
      select: { id: true },
    });
    return token;
  }

  private async tokenPair(
    user: { id: string; role: UserRole },
    sessionId: string,
    refreshToken: string,
  ): Promise<TokenPair> {
    const payload: JwtPayload = {
      sub: user.id,
      sid: sessionId,
      role: user.role,
    };
    return {
      access_token: await this.jwt.signAsync(payload),
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: this.accessTtlSeconds,
    };
  }
}
