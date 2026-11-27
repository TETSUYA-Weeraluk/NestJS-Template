import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { AppConfig } from '../../common/config/app-config';
import { RedisService } from '../../common/redis/redis.service';

const FIFTEEN_MINUTES = 15 * 60;

/**
 * นับเฉพาะ "ใส่รหัสผิด" (login สำเร็จไม่กินโควตา) แยก 3 ระดับ ในหน้าต่าง 15 นาที:
 * - pair: IP + บัญชีเดียวกัน 5 ครั้ง ล็อกเฉพาะคู่นั้น และแจ้งเจ้าของบัญชีทางอีเมล
 *   (เดารหัสบัญชีเดียวจากเครื่องเดียว ไม่กระทบเพื่อนร่วมสำนักงานที่ใช้ IP เดียวกัน)
 * - account: บัญชีเดียว ทุก IP 10 ครั้ง → กันเดารหัสแบบกระจายหลาย IP
 * - ip: IP เดียว ทุกบัญชี LOGIN_LOCK_IP_MAX ครั้ง → กันไล่ลองรหัสกับหลายบัญชี (password spraying)
 * ทุกระดับปลดล็อกเองหลัง 15 นาที เพื่อไม่ให้ใครใช้ล็อกบัญชีคนอื่นได้ถาวร
 */
export const LOGIN_FAILURE_LIMITS = {
  pair: { max: 5, windowSeconds: FIFTEEN_MINUTES },
  account: { max: 10, windowSeconds: FIFTEEN_MINUTES },
  ip: { max: 100, windowSeconds: FIFTEEN_MINUTES },
} as const;

/** ใส่รหัสผิดครบครั้งนี้ (คู่ IP + บัญชี) เริ่มบอกว่าเหลืออีกกี่ครั้งก่อนถูกล็อก */
export const LOGIN_FAILURE_WARN_AT = 3;

export const LOGIN_LOCKED_MESSAGE = 'เข้าสู่ระบบผิดหลายครั้งเกินไป กรุณาลองใหม่ภายหลัง';
export const INVALID_CREDENTIALS = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';

/**
 * error ของ login ที่ใส่รหัสผิด (บัญชีไม่มีอยู่ก็ได้ข้อความเดียวกัน ไม่เปิดเผยว่ามีบัญชีหรือไม่)
 * ถึง LOGIN_FAILURE_WARN_AT แล้วบอกว่าเหลืออีกกี่ครั้ง · ครั้งที่ทำให้ล็อก = 429
 */
export function loginFailureError(remaining: number): HttpException {
  if (remaining <= 0) {
    return new HttpException(
      LOGIN_LOCKED_MESSAGE,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  if (remaining <= LOGIN_FAILURE_LIMITS.pair.max - LOGIN_FAILURE_WARN_AT) {
    return new BadRequestException(
      `${INVALID_CREDENTIALS} ใส่ผิดได้อีก ${remaining} ครั้ง ก่อนถูกระงับการเข้าสู่ระบบ 15 นาที`,
    );
  }
  return new BadRequestException(INVALID_CREDENTIALS);
}

type Scope = keyof typeof LOGIN_FAILURE_LIMITS;
type Limits = Record<Scope, { max: number; windowSeconds: number }>;

@Injectable()
export class LoginAttemptService {
  private readonly limits: Limits;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.limits = {
      ...LOGIN_FAILURE_LIMITS,
      ip: {
        ...LOGIN_FAILURE_LIMITS.ip,
        max: config.get('throttle.loginLockIpMax', { infer: true }),
      },
    };
  }

  async assertNotLocked(email: string, ip: string) {
    const keys = keysFor(email, ip);
    const scopes = Object.keys(keys) as Scope[];
    const counts = await Promise.all(
      scopes.map(async (scope) =>
        Number(await this.redis.client.get(keys[scope])),
      ),
    );
    if (scopes.some((scope, i) => counts[i] >= this.limits[scope].max)) {
      throw new HttpException(
        LOGIN_LOCKED_MESSAGE,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * pairLocked = true เฉพาะครั้งที่ทำให้คู่ IP + บัญชีถูกล็อกพอดี (ครั้งที่ max)
   * remaining = ใส่ผิดได้อีกกี่ครั้งก่อนถูกล็อก (ค่าที่น้อยกว่าระหว่างคู่ IP + บัญชี และบัญชี)
   */
  async recordFailure(email: string, ip: string) {
    const keys = keysFor(email, ip);
    const [pair, account] = await Promise.all(
      (['pair', 'account', 'ip'] as const).map(async (scope) => {
        const failures = await this.redis.client.incr(keys[scope]);
        if (failures === 1) {
          await this.redis.client.expire(
            keys[scope],
            this.limits[scope].windowSeconds,
          );
        }
        return failures;
      }),
    );
    return {
      pairLocked: pair === this.limits.pair.max,
      remaining: Math.max(
        0,
        Math.min(
          this.limits.pair.max - pair,
          this.limits.account.max - account,
        ),
      ),
    };
  }

  /** อีเมลแจ้งถูกระงับ: ไม่เกิน 1 ฉบับต่อบัญชีต่อ 15 นาที (คนร้ายลองจากหลาย IP จะไม่ยิงอีเมลรัว) */
  async claimLockNotice(email: string) {
    const claimed = await this.redis.client.set(
      `auth:login-locked-notice:${hash(email)}`,
      '1',
      'EX',
      LOGIN_FAILURE_LIMITS.pair.windowSeconds,
      'NX',
    );
    return claimed === 'OK';
  }

  /**
   * login / ตั้งรหัสผ่านสำเร็จ: ล้างตัวนับของบัญชีนี้ (pair ของ IP นี้ และ account)
   * ไม่ล้างตัวนับของ IP ไม่อย่างนั้นคนร้ายจะใช้บัญชีตัวเอง login คั่นเพื่อรีเซ็ตได้
   */
  async reset(email: string, ip: string) {
    const keys = keysFor(email, ip);
    await this.redis.client.del(keys.pair, keys.account);
  }
}

function keysFor(email: string, ip: string): Record<Scope, string> {
  return {
    pair: `auth:login-failures:pair:${hash(`${ip}|${email}`)}`,
    account: `auth:login-failures:account:${hash(email)}`,
    ip: `auth:login-failures:ip:${hash(ip)}`,
  };
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
