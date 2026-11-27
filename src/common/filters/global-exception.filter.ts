import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodSerializationException, ZodValidationException } from 'nestjs-zod';
import type { ZodError } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { toThaiIso } from '../http/thai-time';
import { isUnmatchedRoute } from '../http/unmatched-route';

export interface FieldError {
  field: string;
  error: string;
}

export type ErrorMessage = string | FieldError;

export interface ErrorEnvelope {
  success: false;
  statusCode: number;
  message: ErrorMessage[];
  timestamp: string;
  requestId?: string;
}

const INTERNAL_ERROR = 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง';

/**
 * รูปแบบ error เดียวกันทุก endpoint: `{ success: false, statusCode, message: [...], timestamp, requestId }`
 * - validation (Zod): message = [{ field, error }]
 * - HttpException: ข้อความที่ throw (ภาษาไทย)
 * - Prisma: ไม่พบข้อมูล = 404, ข้อมูลซ้ำ = 409, อื่น ๆ = 500
 * - อื่น ๆ = 500 ข้อความกลาง (รายละเอียดอยู่ใน log เท่านั้น)
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    // handler ที่ไม่ใช่ HTTP: ไม่มี response ให้ตอบ โยนต่อให้ transport จัดการ
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const { status, message } = toHttpError(exception);

    this.log(request, status, message, exception);

    // เช่น SSE / ไฟล์ที่ส่ง header ไปแล้ว: ตอบ body ซ้ำไม่ได้
    if (response.headersSent) return;

    const body: ErrorEnvelope = {
      success: false,
      statusCode: status,
      message,
      timestamp: toThaiIso(new Date()),
      requestId: request.requestId,
    };
    response.status(status).json(body);
  }

  private log(
    request: Request,
    status: number,
    message: ErrorMessage[],
    exception: unknown,
  ) {
    const line = `[${request.requestId ?? '-'}] ${request.method} ${request.originalUrl.split('?')[0]} ${status} - ${JSON.stringify(message)}`;
    // HttpException 5xx ที่ throw เอง (เช่น 503 ระบบยังไม่พร้อม) ไม่ต้องมี stack: ไม่ใช่ bug
    const isBug =
      !(exception instanceof HttpException) ||
      exception instanceof ZodSerializationException;
    if (status >= 500 && isBug) {
      this.logger.error(
        line,
        exception instanceof Error ? exception.stack : exception,
      );
    } else if (status >= 500) {
      this.logger.error(line);
    } else if (isUnmatchedRoute(request, status)) {
      this.logger.debug(line);
    } else {
      this.logger.warn(line);
    }
  }
}

export function toHttpError(exception: unknown): {
  status: number;
  message: ErrorMessage[];
} {
  if (exception instanceof ZodValidationException) {
    const issues = (exception.getZodError() as ZodError).issues;
    return {
      status: HttpStatus.BAD_REQUEST,
      message: issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : 'body',
        error: issue.message,
      })),
    };
  }

  // response ไม่ตรง schema = bug ฝั่ง server (ไม่ส่งรายละเอียดให้ client)
  if (exception instanceof ZodSerializationException) {
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: [INTERNAL_ERROR],
    };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const raw =
      typeof body === 'string'
        ? body
        : (body as { message?: string | string[] }).message;
    const messages = raw === undefined ? [exception.message] : [raw].flat();
    return {
      status,
      message: status >= 500 && raw === undefined ? [INTERNAL_ERROR] : messages,
    };
  }

  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    if (exception.code === 'P2025') {
      return {
        status: HttpStatus.NOT_FOUND,
        message: ['ไม่พบข้อมูลที่ต้องการ หรือข้อมูลนี้ถูกลบไปแล้ว'],
      };
    }
    if (exception.code === 'P2002') {
      return { status: HttpStatus.CONFLICT, message: ['ข้อมูลนี้มีอยู่ในระบบแล้ว'] };
    }
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    message: [INTERNAL_ERROR],
  };
}
