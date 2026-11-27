import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Prisma } from '../../generated/prisma/client';
import type { AppConfig } from '../config/app-config';

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

/**
 * ส่งอีเมลผ่าน SMTP (nodemailer)
 * - enqueue(): ใส่คิว EmailOutbox ใน transaction เดียวกับข้อมูลที่ทำให้ต้องส่ง (commit แล้วอีเมลไม่หาย)
 *   แล้วเรียก MailWorkerService.kick() หลัง commit ให้ส่งทันที (worker retry ให้เองถ้าส่งไม่ได้)
 * - send(): ส่งทันที ใช้กับอีเมลที่ผู้ใช้รออยู่หน้าจอ (เช่น OTP) ส่งไม่ได้ = 503
 * ไม่ตั้ง MAIL_HOST = ปิดการส่ง: send() ตอบ 503, คิวรอไว้ (ค้างเกิน 24 ชม. เลิกส่ง)
 */
@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly from: string;

  constructor(config: ConfigService<AppConfig, true>) {
    const mail = config.get('mail', { infer: true });
    this.from = mail.from;
    if (!mail.host) {
      this.logger.warn('MAIL_HOST is not set: emails are not sent');
      this.transporter = null;
      return;
    }
    this.transporter = createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      auth: mail.user ? { user: mail.user, pass: mail.password } : undefined,
      // ส่งทีละหลายฉบับ: ใช้ connection ซ้ำ
      pool: true,
      maxConnections: 3,
      // ค่า default ของ nodemailer รอได้ถึง 10 นาที: SMTP ค้างแล้วแถวในคิวหมด lease (ส่งซ้ำ)
      // รวมกันต้องไม่เกิน MAX_SEND_MS ของ MailOutboxService
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 60_000,
    });
  }

  get enabled() {
    return this.transporter !== null;
  }

  onApplicationShutdown() {
    this.transporter?.close();
  }

  async send(message: MailMessage) {
    if (!this.transporter) {
      throw new ServiceUnavailableException('ระบบส่งอีเมลยังไม่พร้อมใช้งาน');
    }
    await this.transporter.sendMail({ from: this.from, ...message });
  }

  /** dedupeKey ซ้ำกับที่เคยใส่คิว = P2002 (ใช้กันส่งซ้ำ เช่น `invite:<userId>:<tokenId>`) */
  enqueue(
    tx: Prisma.TransactionClient,
    message: MailMessage,
    dedupeKey?: string,
  ) {
    return tx.emailOutbox.create({
      data: { ...message, dedupe_key: dedupeKey },
      select: { id: true },
    });
  }
}
