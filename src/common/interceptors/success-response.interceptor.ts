import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { isObservable, map, type Observable } from 'rxjs';
import { toThaiIso } from '../http/thai-time';

/**
 * รูปแบบ response สำเร็จของทุก endpoint (ยกเว้น SSE / ไฟล์)
 * ผลแบบแบ่งหน้า `{ data, meta }`: data อยู่ใน data และ meta ยกขึ้นมาระดับเดียวกัน
 */
export interface SuccessEnvelope<T> {
  success: true;
  statusCode: number;
  data: T;
  meta?: unknown;
  timestamp: string;
  requestId?: string;
}

type Paginated = { data: unknown; meta: unknown };

@Injectable()
export class SuccessResponseInterceptor<T> implements NestInterceptor<
  T,
  SuccessEnvelope<T> | T
> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<SuccessEnvelope<T> | T> {
    // @Sse(): Nest ส่งแต่ละ event ผ่าน interceptor ทีละตัว ห้ามห่อ · ไม่ใช่ HTTP: ส่งค่าเดิมต่อ
    if (
      context.getType() !== 'http' ||
      this.reflector.get<boolean>(SSE_METADATA, context.getHandler())
    ) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    return next.handle().pipe(
      map((data) => {
        if (data instanceof StreamableFile || isObservable(data)) {
          return data;
        }
        const paginated = isPaginated(data);
        return {
          success: true as const,
          statusCode: response.statusCode,
          data: paginated ? (data.data as T) : (data ?? (null as T)),
          ...(paginated && { meta: data.meta }),
          timestamp: toThaiIso(new Date()),
          requestId: request.requestId,
        };
      }),
    );
  }
}

function isPaginated(data: unknown): data is Paginated {
  return (
    typeof data === 'object' &&
    data !== null &&
    'data' in data &&
    'meta' in data
  );
}
