import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../common/config/app-config';
import {
  button,
  composeMail,
  escapeHtml,
  fallbackLink,
  type MailContent,
  paragraph,
  strong,
} from '../../common/mail/mail-layout';
import { MailWorkerService } from '../../common/mail/mail-worker.service';
import { MailService } from '../../common/mail/mail.service';
import type { Prisma } from '../../generated/prisma/client';
import { LOGIN_FAILURE_LIMITS } from './login-attempt.service';

type Recipient = { email: string; first_name: string; last_name: string };

/** "24 ชั่วโมง" / "30 นาที" */
export function formatTtl(ms: number) {
  const minutes = Math.round(ms / 60_000);
  return minutes % 60 === 0 ? `${minutes / 60} ชั่วโมง` : `${minutes} นาที`;
}

/**
 * อีเมลของระบบบัญชี: ประกอบเนื้อหาแล้วใส่คิว (MailService.enqueue) ใน transaction ที่ส่งเข้ามา
 * เรียก kick() หลัง commit ให้ worker ส่งทันที
 * ลิงก์ชี้ไปหน้าบ้าน (หน้าบ้าน POST token มา) ไม่ใช่ GET เข้า backend ตรง ๆ
 * เพราะตัวสแกนลิงก์ของ mail client เปิดลิงก์ก่อนผู้ใช้ จะทำให้ token ที่ใช้ได้ครั้งเดียวหมดไปเอง
 */
@Injectable()
export class AuthMailService {
  private readonly appName: string;
  private readonly frontend: AppConfig['frontend'];
  private readonly auth: AppConfig['auth'];

  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly mail: MailService,
    private readonly worker: MailWorkerService,
  ) {
    this.appName = config.get('app.name', { infer: true });
    this.frontend = config.get('frontend', { infer: true });
    this.auth = config.get('auth', { infer: true });
  }

  setPasswordInvite(
    tx: Prisma.TransactionClient,
    user: Recipient,
    token: string,
  ) {
    const link = this.tokenLink(this.frontend.setPasswordPath, token);
    const ttl = formatTtl(this.auth.setPasswordTokenTtlMs);
    const name = `${user.first_name} ${user.last_name}`.trim();
    return this.enqueue(tx, user.email, {
      title: 'ยืนยันอีเมลและตั้งรหัสผ่าน',
      preheader: 'ผู้ดูแลระบบสร้างบัญชีให้คุณแล้ว กรุณาตั้งรหัสผ่านเพื่อเริ่มใช้งาน',
      body: [
        paragraph(
          `เรียนคุณ ${escapeHtml(name)}`,
          `ผู้ดูแลระบบได้สร้างบัญชี ${strong(escapeHtml(this.appName))} ให้คุณแล้ว ชื่อผู้ใช้ของคุณคือ ${strong(escapeHtml(user.email))}`,
          `กรุณาคลิกปุ่มด้านล่างเพื่อตั้งรหัสผ่าน${strong(`ภายใน ${ttl}`)} หากลิงก์หมดอายุ กรุณาติดต่อผู้ดูแลระบบเพื่อส่งลิงก์ใหม่`,
        ),
        button(link, 'ตั้งรหัสผ่าน'),
        fallbackLink(link),
      ],
      text: [
        `เรียนคุณ ${name}`,
        `ผู้ดูแลระบบได้สร้างบัญชี ${this.appName} ให้คุณแล้ว ชื่อผู้ใช้: ${user.email}`,
        `ตั้งรหัสผ่านภายใน ${ttl} ที่ลิงก์นี้:`,
        link,
      ],
    });
  }

  passwordReset(tx: Prisma.TransactionClient, user: Recipient, token: string) {
    const link = this.tokenLink(this.frontend.resetPasswordPath, token);
    const ttl = formatTtl(this.auth.resetPasswordTokenTtlMs);
    return this.enqueue(tx, user.email, {
      title: 'คำขอเปลี่ยนรหัสผ่าน',
      preheader: 'มีการส่งคำขอเปลี่ยนรหัสผ่านสำหรับบัญชีของคุณ',
      body: [
        paragraph(
          'มีการส่งคำขอเปลี่ยนรหัสผ่านสำหรับบัญชีของคุณ',
          `หากคุณไม่ได้เป็นผู้ขอ สามารถละเว้นอีเมลนี้ได้ หากคุณเป็นผู้ดำเนินการ กรุณาคลิกปุ่มด้านล่าง${strong(`ภายใน ${ttl}`)}`,
        ),
        button(link, 'เปลี่ยนรหัสผ่าน'),
        fallbackLink(link),
      ],
      text: [
        'มีการส่งคำขอเปลี่ยนรหัสผ่านสำหรับบัญชีของคุณ',
        'หากคุณไม่ได้เป็นผู้ขอ สามารถละเว้นอีเมลนี้ได้',
        `หากคุณเป็นผู้ดำเนินการ กรุณาเปิดลิงก์นี้ภายใน ${ttl}:`,
        link,
      ],
    });
  }

  /** ใส่รหัสผิดครบจนถูกล็อก: แจ้งเจ้าของบัญชี */
  loginLocked(tx: Prisma.TransactionClient, email: string) {
    const attempts = LOGIN_FAILURE_LIMITS.pair.max;
    const siteUrl = this.frontend.url ?? '';
    const message = `ระบบตรวจพบการเข้าสู่ระบบไม่สำเร็จ ${attempts} ครั้งในบัญชีของคุณ จึงระงับการเข้าสู่ระบบจากอุปกรณ์หรือหมายเลข IP นั้นชั่วคราว 15 นาที`;
    const advice =
      'หากคุณไม่ได้เป็นผู้ดำเนินการ กรุณาเปลี่ยนรหัสผ่านโดยทันทีเพื่อความปลอดภัยของบัญชี';
    return this.enqueue(tx, email, {
      title: 'ตรวจพบความพยายามเข้าสู่ระบบที่น่าสงสัย',
      preheader: `มีการเข้าสู่ระบบไม่สำเร็จ ${attempts} ครั้งในบัญชีของคุณ`,
      body: [
        paragraph(message, advice),
        ...(siteUrl ? [button(siteUrl, 'ไปยังเว็บไซต์')] : []),
      ],
      text: [message, advice, ...(siteUrl ? [`เว็บไซต์: ${siteUrl}`] : [])],
    });
  }

  /** เรียกหลัง commit ให้ worker ส่งทันที */
  kick() {
    this.worker.kick();
  }

  private enqueue(
    tx: Prisma.TransactionClient,
    to: string,
    content: Omit<Parameters<typeof composeMail>[0], 'appName'>,
  ) {
    const mail: MailContent = composeMail({
      appName: this.appName,
      ...content,
    });
    return this.mail.enqueue(tx, { to, ...mail });
  }

  private tokenLink(path: string, token: string) {
    return `${this.frontend.url ?? ''}${path}?token=${encodeURIComponent(token)}`;
  }
}
