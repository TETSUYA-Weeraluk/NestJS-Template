import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../types/auth.types';

/** ผู้ใช้ที่ login อยู่ (ใช้ได้เฉพาะเส้นที่ไม่ใช่ @Public) */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const user = ctx.switchToHttp().getRequest<Request>().user;
    if (!user) {
      throw new Error('@CurrentUser() used on a route without authentication');
    }
    return user;
  },
);
