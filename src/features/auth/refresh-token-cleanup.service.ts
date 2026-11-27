import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { AppConfig } from '../../common/config/app-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import {
  registerScheduledJob,
  type ScheduledJob,
} from '../../common/schedule/scheduled-job';

/** เก็บ token ที่หมดอายุไว้อีก 30 วันก่อนลบ (เผื่อดูย้อนหลังว่า session ไหนเคยใช้งาน) */
export const TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** ทุกวัน 03:30 เวลาไทย (ช่วงที่คนใช้น้อย) */
export const TOKEN_PURGE_SCHEDULE = '03:30';

/**
 * ลบ refresh token / ลิงก์รหัสผ่านที่หมดอายุเกิน 30 วัน: ทุกครั้งที่ refresh จะสร้างแถวใหม่ ไม่ลบตารางจะโตเรื่อย ๆ
 * ตัวอย่างการใช้ registerScheduledJob (ปิดทุก cron ด้วย JOBS_ENABLED=false)
 */
@Injectable()
export class RefreshTokenCleanupService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(RefreshTokenCleanupService.name);
  private job?: ScheduledJob;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly registry: SchedulerRegistry,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.get('jobs.enabled', { infer: true })) return;
    this.job = registerScheduledJob({
      name: 'auth-token-purge',
      schedule: TOKEN_PURGE_SCHEDULE,
      registry: this.registry,
      redis: this.redis,
      logger: this.logger,
      run: async () => {
        const { refreshTokens, passwordTokens } = await this.purgeExpired();
        this.logger.log(
          `Deleted ${refreshTokens} refresh token(s) and ${passwordTokens} password token(s) expired over 30 days ago`,
        );
      },
    });
  }

  onModuleDestroy() {
    this.job?.stop();
  }

  async purgeExpired(now = new Date()) {
    const before = new Date(now.getTime() - TOKEN_RETENTION_MS);
    const [refreshTokens, passwordTokens] = await this.prisma.$transaction([
      this.prisma.refreshToken.deleteMany({
        where: { expires_at: { lt: before } },
      }),
      this.prisma.passwordToken.deleteMany({
        where: { expires_at: { lt: before } },
      }),
    ]);
    return {
      refreshTokens: refreshTokens.count,
      passwordTokens: passwordTokens.count,
    };
  }
}
