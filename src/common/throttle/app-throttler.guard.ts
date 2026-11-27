import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { AppConfig } from '../config/app-config';
import {
  HEAVY_LIMIT_PER_MINUTE,
  THROTTLE_TIER_KEY,
  type ThrottleTierName,
} from './throttle-tier';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const userIdOf = (req: Record<string, unknown>): string | undefined =>
  (req.user as { id?: string } | undefined)?.id;

/** limit ปกติ: login แล้วใช้ userLimit ยังไม่ login ใช้ ipLimit (ต่อนาที) */
export const limitByCaller =
  (ipLimit: number, userLimit: number) => (context: ExecutionContext) =>
    userIdOf(context.switchToHttp().getRequest<Record<string, unknown>>())
      ? userLimit
      : ipLimit;

/**
 * global guard (ทำงานหลัง JwtAuthGuard จึงรู้ว่าใคร login):
 * - login แล้วนับต่อผู้ใช้ ไม่ใช่ต่อ IP: คนทั้งหน่วยงานที่ออกเน็ต IP เดียวกันไม่แย่งโควตากัน
 * - เส้นที่ใส่ @ThrottleTier() ใช้ limit / ช่วงเวลาของ tier นั้นแทนค่าปกติ
 * - handler ที่ไม่ใช่ HTTP ข้าม (ไม่มี req / res ให้ตั้ง header)
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly tiers: Record<
    ThrottleTierName,
    { limit: number; ttl: number }
  >;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService<AppConfig, true>,
  ) {
    super(options, storageService, reflector);
    this.tiers = {
      sensitive: {
        limit: config.get('throttle.sensitivePerHour', { infer: true }),
        ttl: HOUR,
      },
      heavy: { limit: HEAVY_LIMIT_PER_MINUTE, ttl: MINUTE },
    };
  }

  protected override async shouldSkip(context: ExecutionContext) {
    return context.getType() !== 'http' || super.shouldSkip(context);
  }

  protected override async getTracker(req: Record<string, unknown>) {
    const userId = userIdOf(req);
    return userId ? `user:${userId}` : super.getTracker(req);
  }

  protected override handleRequest(request: ThrottlerRequest) {
    const tier = this.reflector.getAllAndOverride<ThrottleTierName | undefined>(
      THROTTLE_TIER_KEY,
      [request.context.getHandler(), request.context.getClass()],
    );
    return super.handleRequest(
      tier ? { ...request, ...this.tiers[tier] } : request,
    );
  }
}
