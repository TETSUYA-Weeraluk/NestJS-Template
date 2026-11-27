import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail.service';

const BATCH_SIZE = 20;
const MAX_BACKOFF_MS = 10 * 60 * 1000;
/** จองแถวไว้ระหว่างส่ง กัน worker ตัวอื่นหยิบซ้ำ */
const CLAIM_LEASE_MS = 10 * 60 * 1000;
/**
 * เวลาที่ส่งหนึ่งฉบับใช้ได้นานสุด (timeout ของ SMTP ใน MailService รวมกัน)
 * เหลือ lease น้อยกว่านี้ = หยุดส่งแล้วคืนแถวที่เหลือ ไม่งั้นแถวหมด lease ระหว่างส่ง แล้วถูกหยิบไปส่งซ้ำ
 */
export const MAX_SEND_MS = 2 * 60 * 1000;
/** ค้างในคิวนานเกิน 24 ชม. เลิกส่ง (ลิงก์หมดอายุ / เรื่องเก่าเกินไปแล้ว) */
export const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;
/** เก็บแถวไว้ 7 วัน (ส่งแล้ว / เลิกส่ง / ค้างเพราะปิดการส่ง) แล้วลบ */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export type OutboxRow = {
  id: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  attempts: number;
  created_at: Date;
};

/** รอบที่ n ส่งไม่สำเร็จ: รอ 10s, 20s, 40s, ... สูงสุด 10 นาที */
export function backoffMs(attempts: number) {
  return Math.min(5000 * 2 ** attempts, MAX_BACKOFF_MS);
}

/**
 * คิวอีเมล (ตาราง email_outbox): หยิบทีละ batch ด้วย FOR UPDATE SKIP LOCKED (หลาย instance ไม่แย่งกัน)
 * ส่งไม่สำเร็จ retry แบบ backoff ค้างในคิวเกิน 24 ชม. เลิกส่ง
 */
@Injectable()
export class MailOutboxService {
  private readonly logger = new Logger(MailOutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** คืนจำนวนแถวที่หยิบมา (0 = คิวว่าง) · ปิดการส่งอยู่ = ไม่หยิบ (คิวรอไว้) */
  async dispatchPending(): Promise<number> {
    if (!this.mail.enabled) return 0;

    const leaseUntil = Date.now() + CLAIM_LEASE_MS;
    const rows = await this.claim();
    for (const [index, row] of rows.entries()) {
      if (Date.now() + MAX_SEND_MS > leaseUntil) {
        await this.release(rows.slice(index));
        break;
      }
      if (Date.now() - row.created_at.getTime() > GIVE_UP_AFTER_MS) {
        await this.expire(row);
        continue;
      }
      try {
        await this.mail.send({
          to: row.to,
          subject: row.subject,
          html: row.html,
          text: row.text,
        });
        await this.prisma.emailOutbox.update({
          where: { id: row.id },
          data: { sent_at: new Date(), attempts: row.attempts + 1 },
        });
      } catch (error) {
        await this.recordFailure(row, error as Error);
      }
    }
    return rows.length;
  }

  /** ลบแถวที่เก่ากว่า 7 วัน (ส่งแล้ว / เลิกส่ง / ไม่เคยถูกหยิบเพราะปิดการส่งอยู่) */
  async purgeOld() {
    const before = new Date(Date.now() - KEEP_MS);
    await this.prisma.emailOutbox.deleteMany({
      where: {
        OR: [
          { sent_at: { lt: before } },
          { sent_at: null, created_at: { lt: before } },
        ],
      },
    });
  }

  /**
   * Prisma เก็บ DateTime เป็นเวลา UTC ใน column timestamp (ไม่มี timezone)
   * จึงเทียบกับ `now() AT TIME ZONE 'UTC'` (ไม่ใช่ now() ตรง ๆ ที่แปลงตาม timezone ของ session)
   */
  private claim() {
    return this.prisma.$queryRaw<OutboxRow[]>`
      UPDATE email_outbox AS o
      SET available_at = (now() AT TIME ZONE 'UTC') + make_interval(secs => ${CLAIM_LEASE_MS / 1000}::float8)
      FROM (
        SELECT id FROM email_outbox
        WHERE sent_at IS NULL AND available_at <= (now() AT TIME ZONE 'UTC')
        ORDER BY created_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      ) AS picked
      WHERE o.id = picked.id
      RETURNING o.id, o."to", o.subject, o.html, o.text, o.attempts, o.created_at`;
  }

  /** ส่งไม่ทันใน lease นี้: คืนแถวให้รอบถัดไปหยิบได้ทันที */
  private async release(rows: OutboxRow[]) {
    await this.prisma.emailOutbox.updateMany({
      where: { id: { in: rows.map((row) => row.id) }, sent_at: null },
      data: { available_at: new Date() },
    });
  }

  /** ค้างในคิวนานเกินไป (เช่น SMTP ล่มทั้งวัน): ปิดแถวโดยไม่ส่ง */
  private async expire(row: OutboxRow) {
    this.logger.warn(`Email ${row.id} expired before sending`);
    await this.prisma.emailOutbox.update({
      where: { id: row.id },
      data: { sent_at: new Date(), last_error: 'expired before sending' },
    });
  }

  private async recordFailure(row: OutboxRow, error: Error) {
    const attempts = row.attempts + 1;
    const giveUp = Date.now() - row.created_at.getTime() > GIVE_UP_AFTER_MS;

    this.logger.warn(
      `Email ${row.id} attempt ${attempts} failed: ${error.message}${giveUp ? ' (giving up)' : ''}`,
    );

    await this.prisma.emailOutbox.update({
      where: { id: row.id },
      data: {
        attempts,
        last_error: error.message.slice(0, 500),
        ...(giveUp
          ? { sent_at: new Date() }
          : { available_at: new Date(Date.now() + backoffMs(attempts)) }),
      },
    });
  }
}
