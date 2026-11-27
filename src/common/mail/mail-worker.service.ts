import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app-config';
import { MailOutboxService } from './mail-outbox.service';

const OUTBOX_INTERVAL_MS = 5_000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * ตัวจับเวลาส่งอีเมลจากคิว (ทุก instance รันพร้อมกันได้ เพราะ claim ด้วย SKIP LOCKED)
 * ปิดได้ด้วย MAIL_WORKER_ENABLED=false (เช่นแยก worker ไปรันต่างหาก)
 */
@Injectable()
export class MailWorkerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(MailWorkerService.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<string>();
  private readonly enabled: boolean;

  constructor(
    config: ConfigService<AppConfig, true>,
    private readonly outbox: MailOutboxService,
  ) {
    this.enabled = config.get('mail.workerEnabled', { infer: true });
  }

  onApplicationBootstrap() {
    if (!this.enabled) {
      this.logger.log('Mail worker disabled (MAIL_WORKER_ENABLED=false)');
      return;
    }
    this.every(OUTBOX_INTERVAL_MS, 'outbox', () => this.drain());
    this.every(PURGE_INTERVAL_MS, 'purge', () => this.outbox.purgeOld());
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  /** เรียกหลัง commit อีเมลใหม่ ให้ส่งทันทีไม่ต้องรอรอบ */
  kick() {
    if (!this.enabled) return;
    void this.runExclusive('outbox', () => this.drain());
  }

  private async drain() {
    while ((await this.outbox.dispatchPending()) > 0) {
      /* ส่งต่อจนคิวว่าง */
    }
  }

  private every(ms: number, name: string, task: () => Promise<unknown>) {
    const timer = setInterval(() => void this.runExclusive(name, task), ms);
    timer.unref();
    this.timers.push(timer);
  }

  /** กันงานชื่อเดียวกันทำงานซ้อนใน instance เดียว */
  private async runExclusive(name: string, task: () => Promise<unknown>) {
    if (this.running.has(name)) return;
    this.running.add(name);
    try {
      await task();
    } catch (error) {
      this.logger.error(`${name} failed: ${(error as Error).message}`);
    } finally {
      this.running.delete(name);
    }
  }
}
