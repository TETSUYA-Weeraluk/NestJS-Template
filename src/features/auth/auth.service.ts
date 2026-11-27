import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { userSelect } from '../users/users.select';
import { AuthMailService } from './auth-mail.service';
import type { ChangePasswordDto, LoginDto } from './dto/auth.dto';
import {
  LoginAttemptService,
  loginFailureError,
} from './login-attempt.service';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password';
import { SessionService } from './session.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly loginAttempts: LoginAttemptService,
    private readonly authMail: AuthMailService,
  ) {}

  /**
   * อีเมลไม่มี / ยังไม่ได้ตั้งรหัสผ่าน / ถูกระงับ / รหัสผิด = ข้อความเดียวกัน (ไม่บอกว่ามีบัญชีหรือไม่)
   * ใส่ผิดนับใน LoginAttemptService (ล็อก 15 นาที)
   */
  async login(dto: LoginDto, ip: string) {
    await this.loginAttempts.assertNotLocked(dto.email, ip);

    const user = await this.prisma.user.findUnique({
      where: { email_key: dto.email },
      select: { ...userSelect, password_hash: true, deleted_at: true },
    });

    // hash = null: ไม่มีบัญชี / ยังไม่ได้ตั้งรหัสผ่าน / ถูกระงับ / ถูกลบ
    const hash =
      user && user.status === 'ACTIVE' && !user.deleted_at
        ? user.password_hash
        : null;
    const valid = hash
      ? await verifyPassword(dto.password, hash)
      : await verifyAgainstDummy(dto.password);

    if (!user || !hash || !valid) {
      const { pairLocked, remaining } = await this.loginAttempts.recordFailure(
        dto.email,
        ip,
      );
      // แจ้งทางอีเมลเฉพาะบัญชีที่ใช้งานได้จริง
      if (pairLocked && hash) await this.notifyLoginLocked(dto.email);
      throw loginFailureError(remaining);
    }

    await this.loginAttempts.reset(dto.email, ip);
    const tokens = await this.sessions.start(user);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { last_login_at: new Date() },
      select: userSelect,
    });

    return { ...tokens, user: updated };
  }

  refresh(refreshToken: string) {
    return this.sessions.refresh(refreshToken);
  }

  async logout(user: AuthenticatedUser) {
    await this.sessions.revokeSession(user.id, user.session_id);
    return { message: 'ออกจากระบบแล้ว' };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deleted_at: null },
      select: userSelect,
    });
    if (!user) throw new NotFoundException('ไม่พบผู้ใช้');
    return user;
  }

  /** เปลี่ยนรหัสผ่านแล้วปิดทุก session (รวมเครื่องนี้) ต้อง login ใหม่ */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deleted_at: null, status: 'ACTIVE' },
      select: { password_hash: true },
    });
    if (!user?.password_hash) throw new BadRequestException('ไม่พบผู้ใช้');

    if (!(await verifyPassword(dto.current_password, user.password_hash))) {
      throw new BadRequestException('รหัสผ่านปัจจุบันไม่ถูกต้อง');
    }
    if (dto.current_password === dto.new_password) {
      throw new BadRequestException('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน');
    }

    const passwordHash = await hashPassword(dto.new_password);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { password_hash: passwordHash },
        select: { id: true },
      });
      await this.sessions.revokeAllForUser(userId, tx);
    });

    return { message: 'เปลี่ยนรหัสผ่านแล้ว กรุณาเข้าสู่ระบบใหม่' };
  }

  /** แจ้งเจ้าของบัญชีว่าถูกระงับ login ชั่วคราว: ใส่คิวไม่สำเร็จไม่กระทบคำตอบของ login */
  private async notifyLoginLocked(email: string) {
    try {
      if (!(await this.loginAttempts.claimLockNotice(email))) return;
      await this.prisma.$transaction((tx) =>
        this.authMail.loginLocked(tx, email),
      );
      this.authMail.kick();
    } catch (error) {
      this.logger.warn(
        `Failed to queue login-locked email: ${(error as Error).message}`,
      );
    }
  }
}
