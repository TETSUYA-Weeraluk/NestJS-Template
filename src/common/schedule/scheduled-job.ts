import type { Logger } from '@nestjs/common';
import type { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob, validateCronExpression } from 'cron';
import type { RedisService } from '../redis/redis.service';

/** เวลาของงานทั้งหมดเป็นเวลาไทย */
export const SCHEDULE_TIMEZONE = 'Asia/Bangkok';

/** lock ต่อรอบ: นานพอให้ทุก instance เห็น (cron ยิงพร้อมกันในนาทีเดียวกัน) */
const LOCK_TTL_SECONDS = 60 * 60;

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * รอบที่ยิงห่างจากเวลาที่ cron นัดไว้เกินนี้ (เช่นเครื่อง sleep / event loop ค้างนาน) = ไม่ใช่รอบที่นัดไว้
 * ใช้เวลาจริงตอนยิงแทน
 */
const MAX_TICK_DRIFT_MS = 5 * 60 * 1000;

/** "08:00" (ทุกวัน) หรือ cron expression เช่น "0 8 * * 1-5", "*\/15 6-9 * * *" */
export function toCronExpression(schedule: string) {
  const match = HH_MM.exec(schedule.trim());
  return match
    ? `${Number(match[2])} ${Number(match[1])} * * *`
    : schedule.trim();
}

export function isValidSchedule(schedule: string) {
  return validateCronExpression(toCronExpression(schedule)).valid;
}

export type ScheduledJobOptions = {
  /** ชื่อใน SchedulerRegistry / log และ prefix ของ lock ("<name>:run:<รอบ>") */
  name: string;
  /** "HH:mm" หรือ cron expression (เวลาไทย) */
  schedule: string;
  registry: SchedulerRegistry;
  redis: RedisService;
  logger: Logger;
  run: () => Promise<void>;
};

export type ScheduledJob = {
  /** หยุดและถอดออกจาก SchedulerRegistry */
  stop: () => void;
  /** รอบถัดไป (หยุดแล้ว = null) */
  nextRunAt: () => Date | null;
};

/**
 * ลงทะเบียน cron job ผ่าน SchedulerRegistry (เวลามาจาก config ได้ ต่างจาก @Cron ที่ต้องเป็นค่าคงที่)
 * - หลาย instance: lock ใน Redis ต่อรอบ ทำให้แต่ละรอบรันเครื่องเดียว
 *   กุญแจของรอบ = เวลาที่ cron นัดไว้ (ไม่ใช่เวลาตอนยิง) ยิงช้าข้ามนาทีก็ยังเป็นรอบเดียวกัน
 *   Redis ใช้ไม่ได้ = ข้ามรอบนั้น (log WARN) เพราะไม่รู้ว่า instance อื่นรันไปแล้วหรือยัง
 * - รอบก่อนยังไม่จบ: ข้ามรอบนี้ (ไม่รันซ้อนใน instance เดียว)
 * - รอบที่ล้มเหลว: log แล้วรอรอบถัดไปตามปกติ
 *
 * เรียกใน onApplicationBootstrap และเรียก stop() ใน onModuleDestroy
 */
export function registerScheduledJob(
  options: ScheduledJobOptions,
): ScheduledJob {
  const cronTime = toCronExpression(options.schedule);
  let running = false;
  /** เวลาที่ cron นัดรอบถัดไปไว้ (ตั้งหลังสร้าง job และหลังทุกรอบ) */
  let scheduledAt: Date | undefined;

  const job = CronJob.from({
    cronTime,
    timeZone: SCHEDULE_TIMEZONE,
    start: false,
    onTick: async () => {
      const round = roundOf(scheduledAt);
      scheduledAt = job.nextDate().toJSDate();
      // กันไว้ตั้งแต่ก่อนขอ lock: Redis ตอบช้า รอบถัดไปต้องไม่ซ้อนเข้ามา
      if (running) return;
      running = true;
      try {
        const acquired = await options.redis.client
          .set(
            `${options.name}:run:${round}`,
            new Date().toISOString(),
            'EX',
            LOCK_TTL_SECONDS,
            'NX',
          )
          .catch((error: Error) => {
            options.logger.warn(
              `${options.name} skipped: cannot take the run lock in Redis (${error.message})`,
            );
            return null;
          });
        if (acquired !== 'OK') return;

        await options.run();
      } catch (error) {
        options.logger.error(
          `${options.name} run failed: ${(error as Error).message}`,
        );
      } finally {
        running = false;
      }
    },
  });

  options.registry.addCronJob(options.name, job);
  job.start();
  scheduledAt = job.nextDate().toJSDate();
  options.logger.log(
    `${options.name} scheduled "${cronTime}" (${SCHEDULE_TIMEZONE}), next run ${job.nextDate().toISO()}`,
  );

  let stopped = false;
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (options.registry.doesExist('cron', options.name)) {
        options.registry.deleteCronJob(options.name);
      }
    },
    nextRunAt: () => (stopped ? null : job.nextDate().toJSDate()),
  };
}

/**
 * กุญแจของรอบ (นาที ISO เช่น "2026-10-12T01:00") จากเวลาที่ cron นัดไว้
 * ทุก instance นัดรอบเดียวกันที่เวลาเดียวกัน จึงได้กุญแจเดียวกันแม้ยิงไม่พร้อมกัน
 */
export function roundOf(scheduledAt: Date | undefined, now = new Date()) {
  const at =
    scheduledAt &&
    Math.abs(now.getTime() - scheduledAt.getTime()) <= MAX_TICK_DRIFT_MS
      ? scheduledAt
      : now;
  return at.toISOString().slice(0, 16);
}
