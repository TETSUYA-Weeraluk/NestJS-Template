import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';

/** ไม่อยู่ใต้ API prefix: GET /health, GET /health/ready */
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** liveness: process ยังตอบได้ (ไม่ดู DB / Redis เพื่อไม่ให้ orchestrator restart แอปตอน DB ล่ม) */
  @Get()
  live() {
    return { status: 'ok' };
  }

  /** readiness: DB และ Redis พร้อม (load balancer ใช้ตัดสินว่าส่ง traffic มาได้) ไม่พร้อม = 503 */
  @Get('ready')
  async ready() {
    const [db, redis] = await Promise.allSettled([
      this.prisma.$queryRaw`SELECT 1`,
      this.redis.client.ping(),
    ]);
    const checks = {
      db: db.status === 'fulfilled' ? 'ok' : 'down',
      redis: redis.status === 'fulfilled' ? 'ok' : 'down',
    };
    if (checks.db !== 'ok' || checks.redis !== 'ok') {
      throw new ServiceUnavailableException(
        `ระบบยังไม่พร้อมใช้งาน (db: ${checks.db}, redis: ${checks.redis})`,
      );
    }
    return { status: 'ok', ...checks };
  }
}
