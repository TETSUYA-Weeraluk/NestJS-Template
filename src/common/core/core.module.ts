import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { AuditLogModule } from '../audit/audit-log.module';
import { type AppConfig, loadAppConfig } from '../config/app-config';
import { GlobalExceptionFilter } from '../filters/global-exception.filter';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { SuccessResponseInterceptor } from '../interceptors/success-response.interceptor';
import { MailModule } from '../mail/mail.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { RedisService } from '../redis/redis.service';
import {
  AppThrottlerGuard,
  limitByCaller,
} from '../throttle/app-throttler.guard';
import { FailOpenThrottlerStorage } from '../throttle/fail-open-throttler.storage';
import { ProgressiveThrottlerStorage } from '../throttle/progressive-throttler.storage';
import { throttleMessage } from '../throttle/throttle-tier';

/**
 * โครงสร้างพื้นฐานของแอป + ลำดับการทำงานของทุก request (ลำดับใน providers = ลำดับที่ Nest เรียก):
 *
 *   guard:       JwtAuthGuard → RolesGuard → AppThrottlerGuard
 *   pipe:        ZodValidationPipe (body / query / param ที่เป็น createZodDto)
 *   interceptor: SuccessResponseInterceptor (ห่อ envelope) ⟶ ZodSerializerInterceptor (ตรวจ / ตัด field ตาม @ZodResponse)
 *   filter:      GlobalExceptionFilter (error ทุกชนิด → envelope เดียวกัน)
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // อ่าน config ผ่าน AppConfig เท่านั้น (ไม่ fallback ไป process.env ที่ไม่ได้ตรวจ)
      skipProcessEnv: true,
      // test ใช้ ENV จาก test/setup-env.ts เท่านั้น (ค่าใน .env ของเครื่อง dev ไม่ปนเข้ามา)
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: loadAppConfig,
    }),
    // cron ลงทะเบียนผ่าน SchedulerRegistry ดู common/schedule/scheduled-job.ts
    ScheduleModule.forRoot(),
    PrismaModule,
    RedisModule,
    AuditLogModule,
    MailModule,
    // นับใน Redis (ทุก instance ใช้โควตาร่วมกัน) Redis ล่ม = ข้าม rate limit ชั่วคราว
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, RedisService],
      useFactory: (
        config: ConfigService<AppConfig, true>,
        redis: RedisService,
      ) => {
        const throttle = config.get('throttle', { infer: true });
        return {
          skipIf: () => !throttle.enabled,
          errorMessage: (_context, detail) =>
            throttleMessage(detail.timeToBlockExpire),
          throttlers: [
            {
              ttl: 60_000,
              limit: limitByCaller(throttle.limit, throttle.userLimit),
            },
          ],
          storage: new FailOpenThrottlerStorage(
            new ProgressiveThrottlerStorage(redis.client),
          ),
        };
      },
    }),
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: SuccessResponseInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class CoreModule {}
