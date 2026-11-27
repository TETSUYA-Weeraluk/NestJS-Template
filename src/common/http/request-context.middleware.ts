import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { isUnmatchedRoute } from './unmatched-route';

/** X-Request-Id จาก proxy ที่หน้าตาปลอดภัย (ไม่มีอักขระแปลก ไม่ยาวเกิน) ใช้ต่อได้ */
const SAFE_REQUEST_ID = /^[\w-]{1,64}$/;

/**
 * ทุก request: ตั้ง req.requestId (ส่งกลับใน header X-Request-Id และใน body ของ response)
 * แล้ว log บรรทัดเดียวตอนจบ: `[id] METHOD /path STATUS - 12ms`
 * ตัด query string ออกจาก log เพราะอาจมี token
 */
export function requestContext(logger = new Logger('HTTP')) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    req.requestId =
      incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);

    const start = process.hrtime.bigint();
    const path = req.originalUrl.split('?')[0];

    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const line = `[${req.requestId}] ${req.method} ${path} ${res.statusCode} - ${ms.toFixed(0)}ms`;
      // path ที่ไม่มีอยู่ (bot / scanner) เป็น debug: production ไม่แสดง
      if (isUnmatchedRoute(req, res.statusCode)) {
        logger.debug(line);
      } else {
        logger.log(line);
      }
    });

    next();
  };
}
