import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import type { AppConfig } from '../config/app-config';

/**
 * pool ของ pg ตั้งจาก DB_POOL_MAX / DB_POOL_TIMEOUT_MS (ค่าเริ่มต้นของ pg = 10 connection รอได้ไม่จำกัด)
 *
 * ปิด connection ใน onApplicationShutdown (หลังปิด HTTP server แล้ว) ไม่ใช่ onModuleDestroy:
 * Nest เรียก onModuleDestroy ก่อนปิด HTTP server ระหว่างนั้น request ที่ยังค้างอยู่จะเจอ DB ที่ปิดไปแล้ว
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor(config: ConfigService<AppConfig, true>) {
    const database = config.get('database', { infer: true });
    super({
      adapter: new PrismaPg({
        connectionString: database.url,
        max: database.poolMax,
        connectionTimeoutMillis: database.poolTimeoutMs,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
