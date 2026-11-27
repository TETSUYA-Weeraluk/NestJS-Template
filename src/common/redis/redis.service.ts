import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppConfig } from '../config/app-config';

/**
 * Redis connection เดียวของแอป (rate limit, ล็อกใส่รหัสผิด, cron lock, cache)
 * ต้องใช้ pub/sub เพิ่ม: สร้าง connection แยก (connection ที่ SUBSCRIBE แล้วใช้คำสั่งอื่นไม่ได้)
 *
 * ปิดใน onApplicationShutdown (หลังปิด HTTP server แล้ว) เหตุผลเดียวกับ PrismaService
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(config: ConfigService<AppConfig, true>) {
    const appName = config.get('app.name', { infer: true });
    this.client = new Redis(config.get('redis.url', { infer: true }), {
      connectionName: toConnectionName(appName),
      // Redis ล่ม: คำสั่งที่ค้างอยู่ error เร็ว ไม่ให้ request รอนาน
      maxRetriesPerRequest: 2,
    });
    this.logErrorsOnce(this.client);
  }

  async onApplicationShutdown() {
    await this.client.quit().catch(() => this.client.disconnect());
  }

  /** Redis ล่ม ioredis ส่ง error ทุกรอบที่ต่อใหม่: log เฉพาะตอน error เปลี่ยน และตอนกลับมาใช้ได้ */
  private logErrorsOnce(redis: Redis) {
    let lastError: string | undefined;
    redis.on('error', (error: Error & { code?: string }) => {
      const message = error.message || error.code || error.name;
      if (message === lastError) return;
      lastError = message;
      this.logger.error(`Redis error: ${message}`);
    });
    redis.on('ready', () => {
      if (lastError === undefined) return;
      lastError = undefined;
      this.logger.log('Redis connection restored');
    });
  }
}

function toConnectionName(appName: string) {
  return (
    appName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'app'
  );
}
