import {
  BadRequestException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { GlobalExceptionFilter, toHttpError } from './global-exception.filter';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('db error', {
    code,
    clientVersion: 'test',
  });

describe('toHttpError', () => {
  it('turns Zod validation errors into field errors', () => {
    const result = z
      .object({ email: z.email('อีเมลไม่ถูกต้อง') })
      .safeParse({ email: 'x' });
    if (result.success) throw new Error('expected a validation error');

    expect(toHttpError(new ZodValidationException(result.error))).toEqual({
      status: HttpStatus.BAD_REQUEST,
      message: [{ field: 'email', error: 'อีเมลไม่ถูกต้อง' }],
    });
  });

  it('keeps the message of an HttpException', () => {
    expect(toHttpError(new NotFoundException('ไม่พบผู้ใช้'))).toEqual({
      status: 404,
      message: ['ไม่พบผู้ใช้'],
    });
    expect(toHttpError(new BadRequestException(['a', 'b']))).toEqual({
      status: 400,
      message: ['a', 'b'],
    });
  });

  it('maps known Prisma errors', () => {
    expect(toHttpError(prismaError('P2025')).status).toBe(404);
    expect(toHttpError(prismaError('P2002')).status).toBe(409);
    expect(toHttpError(prismaError('P1001')).status).toBe(500);
  });

  it('hides details of unexpected errors', () => {
    expect(toHttpError(new Error('connection string with password'))).toEqual({
      status: 500,
      message: ['ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง'],
    });
    expect(toHttpError(new InternalServerErrorException()).status).toBe(500);
  });
});

describe('GlobalExceptionFilter', () => {
  const host = (overrides: { headersSent?: boolean } = {}) => {
    const response = {
      headersSent: overrides.headersSent ?? false,
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const request = {
      method: 'GET',
      originalUrl: '/api/v1/x?token=secret',
      requestId: 'req-1',
    };
    return {
      response,
      host: {
        getType: () => 'http',
        switchToHttp: () => ({
          getRequest: () => request,
          getResponse: () => response,
        }),
      } as never,
    };
  };

  it('writes the error envelope', () => {
    const { host: argumentsHost, response } = host();

    new GlobalExceptionFilter().catch(
      new NotFoundException('ไม่พบผู้ใช้'),
      argumentsHost,
    );

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 404,
        message: ['ไม่พบผู้ใช้'],
        requestId: 'req-1',
        timestamp: expect.stringMatching(/\+07:00$/),
      }),
    );
  });

  it('does not write a body once headers were sent', () => {
    const { host: argumentsHost, response } = host({ headersSent: true });

    new GlobalExceptionFilter().catch(new Error('stream broke'), argumentsHost);

    expect(response.json).not.toHaveBeenCalled();
  });
});
