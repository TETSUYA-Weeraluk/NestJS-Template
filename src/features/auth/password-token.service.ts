import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import type { AppConfig } from '../../common/config/app-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import type { Prisma } from '../../generated/prisma/client';
import { PasswordTokenPurpose } from '../../generated/prisma/enums';
import { AuthMailService } from './auth-mail.service';
import { LoginAttemptService } from './login-attempt.service';
import { hashPassword } from './password';
import { hashToken, SessionService } from './session.service';

/** ขอลิงก์ลืมรหัสผ่านซ้ำได้ทุก 60 วิ ต่ออีเมล (กันใช้ระบบยิงอีเมลใส่คนอื่น) */
export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;

export const FORGOT_PASSWORD_RESPONSE =
  'หากอีเมลนี้มีบัญชีในระบบ จะได้รับลิงก์สำหรับเปลี่ยนรหัสผ่านทางอีเมล';

const INVALID_LINK: Record<PasswordTokenPurpose, string> = {
  SET_PASSWORD: 'ลิงก์ไม่ถูกต้องหรือหมดอายุ กรุณาติดต่อผู้ดูแลระบบเพื่อส่งลิงก์ใหม่',
  RESET_PASSWORD: 'ลิงก์ไม่ถูกต้องหรือหมดอายุ กรุณาขอเปลี่ยนรหัสผ่านใหม่',
};

/** สถานะผู้ใช้ที่ใช้ลิงก์แต่ละแบบได้ */
const REQUIRED_STATUS = {
  SET_PASSWORD: 'PENDING_VERIFICATION',
  RESET_PASSWORD: 'ACTIVE',
} as const satisfies Record<PasswordTokenPurpose, string>;

type TokenUser = {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
};

/**
 * ลิงก์ตั้ง / เปลี่ยนรหัสผ่านทางอีเมล (เก็บเฉพาะ sha256 ของ token ใช้ได้ครั้งเดียว)
 * - SET_PASSWORD: Admin สร้างบัญชีให้ (PENDING_VERIFICATION) ตั้งรหัสผ่าน = ยืนยันอีเมลแล้ว → ACTIVE
 * - RESET_PASSWORD: ลืมรหัสผ่าน (ACTIVE) เปลี่ยนแล้วปิดทุก session
 * issue() เรียกใน transaction เดียวกับข้อมูลที่ทำให้ต้องส่ง: commit แล้วอีเมลไม่หาย
 */
@Injectable()
export class PasswordTokenService {
  private readonly logger = new Logger(PasswordTokenService.name);
  private readonly ttlMs: Record<PasswordTokenPurpose, number>;

  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly sessions: SessionService,
    private readonly authMail: AuthMailService,
    private readonly loginAttempts: LoginAttemptService,
  ) {
    const auth = config.get('auth', { infer: true });
    this.ttlMs = {
      SET_PASSWORD: auth.setPasswordTokenTtlMs,
      RESET_PASSWORD: auth.resetPasswordTokenTtlMs,
    };
  }

  /** ออกลิงก์ใหม่ (ลิงก์เดิมที่ยังไม่ใช้ของ purpose เดียวกันใช้ไม่ได้อีก) แล้วใส่คิวอีเมล */
  async issue(
    tx: Prisma.TransactionClient,
    user: TokenUser,
    purpose: PasswordTokenPurpose,
  ) {
    const token = randomBytes(32).toString('base64url');
    await tx.passwordToken.deleteMany({
      where: { user_id: user.id, purpose, used_at: null },
    });
    await tx.passwordToken.create({
      data: {
        user_id: user.id,
        purpose,
        token_hash: hashToken(token),
        expires_at: new Date(Date.now() + this.ttlMs[purpose]),
      },
      select: { id: true },
    });
    if (purpose === PasswordTokenPurpose.SET_PASSWORD) {
      await this.authMail.setPasswordInvite(tx, user, token);
    } else {
      await this.authMail.passwordReset(tx, user, token);
    }
  }

  /**
   * ลืมรหัสผ่าน: ตอบข้อความเดียวกันเสมอ (ไม่บอกว่ามีบัญชีนี้หรือไม่)
   * ส่งลิงก์เฉพาะผู้ใช้ ACTIVE ที่มีรหัสผ่านแล้ว · ขอซ้ำภายใน 60 วิ = ไม่ส่งซ้ำ
   */
  async requestReset(email: string) {
    const response = { message: FORGOT_PASSWORD_RESPONSE };

    const user = await this.prisma.user.findFirst({
      where: {
        email_key: email,
        status: 'ACTIVE',
        deleted_at: null,
        password_hash: { not: null },
      },
      select: { id: true, email: true, first_name: true, last_name: true },
    });
    if (!user) return response;

    const claimed = await this.redis.client.set(
      `auth:password-reset:cooldown:${hashToken(email)}`,
      '1',
      'EX',
      PASSWORD_RESET_COOLDOWN_SECONDS,
      'NX',
    );
    if (claimed !== 'OK') return response;

    await this.prisma.$transaction((tx) =>
      this.issue(tx, user, PasswordTokenPurpose.RESET_PASSWORD),
    );
    this.authMail.kick();
    return response;
  }

  /** หน้าบ้านเช็คก่อนแสดงฟอร์ม (ลิงก์หมดอายุ = แสดงข้อความแทนฟอร์ม) */
  async check(token: string, purpose: PasswordTokenPurpose) {
    const record = await this.findUsable(this.prisma, token, purpose);
    return {
      email: record.user.email,
      first_name: record.user.first_name,
      last_name: record.user.last_name,
    };
  }

  /**
   * ตั้ง / เปลี่ยนรหัสผ่านด้วย token แล้ว token นั้นใช้ไม่ได้อีก
   * สำเร็จแล้วล้างตัวนับใส่รหัสผิดของบัญชีนี้ จะได้ login ด้วยรหัสใหม่ได้ทันที
   */
  async complete(
    token: string,
    purpose: PasswordTokenPurpose,
    password: string,
    ip: string,
  ) {
    const passwordHash = await hashPassword(password);

    const user = await this.prisma.$transaction(async (tx) => {
      const record = await this.findUsable(tx, token, purpose);

      // used_at: null กันกดยืนยันซ้อนกัน 2 request
      const { count } = await tx.passwordToken.updateMany({
        where: { id: record.id, used_at: null },
        data: { used_at: new Date() },
      });
      if (count === 0) throw new BadRequestException(INVALID_LINK[purpose]);

      await tx.user.update({
        where: { id: record.user_id },
        data: { password_hash: passwordHash, status: 'ACTIVE' },
        select: { id: true },
      });
      if (purpose === PasswordTokenPurpose.RESET_PASSWORD) {
        // เผื่อบัญชีหลุด: ทุกเครื่องต้อง login ใหม่
        await this.sessions.revokeAllForUser(record.user_id, tx);
      }
      return record.user;
    });

    // รหัสผ่านเปลี่ยนแล้ว: Redis ล่มไม่ทำให้คำขอนี้ล้ม (ตัวนับหมดอายุเองใน 15 นาที)
    await this.loginAttempts
      .reset(user.email, ip)
      .catch((error: Error) =>
        this.logger.warn(`Failed to clear login failures: ${error.message}`),
      );

    return {
      message:
        purpose === PasswordTokenPurpose.SET_PASSWORD
          ? 'ตั้งรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบ'
          : 'เปลี่ยนรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบ',
    };
  }

  private async findUsable(
    db: Prisma.TransactionClient | PrismaService,
    token: string,
    purpose: PasswordTokenPurpose,
  ) {
    const record = await db.passwordToken.findUnique({
      where: { token_hash: hashToken(token) },
      select: {
        id: true,
        user_id: true,
        purpose: true,
        used_at: true,
        expires_at: true,
        user: {
          select: {
            email: true,
            first_name: true,
            last_name: true,
            status: true,
            deleted_at: true,
          },
        },
      },
    });

    if (
      !record ||
      record.purpose !== purpose ||
      record.used_at ||
      record.expires_at <= new Date() ||
      record.user.deleted_at ||
      record.user.status !== REQUIRED_STATUS[purpose]
    ) {
      throw new BadRequestException(INVALID_LINK[purpose]);
    }
    return record;
  }
}
