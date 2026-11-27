import { StreamableFile } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { SuccessResponseInterceptor } from './success-response.interceptor';

function run(value: unknown) {
  const context = {
    getType: () => 'http',
    getHandler: () => () => undefined,
    switchToHttp: () => ({
      getRequest: () => ({ requestId: 'req-1' }),
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as never;
  return lastValueFrom(
    new SuccessResponseInterceptor(new Reflector()).intercept(context, {
      handle: () => of(value),
    }),
  );
}

describe('SuccessResponseInterceptor', () => {
  it('wraps the result in the success envelope', async () => {
    await expect(run({ id: 1 })).resolves.toEqual({
      success: true,
      statusCode: 200,
      data: { id: 1 },
      timestamp: expect.stringMatching(/\+07:00$/),
      requestId: 'req-1',
    });
  });

  it('lifts meta of a paginated result next to data', async () => {
    const meta = { page: 1, limit: 20, count: 1, totalPages: 1 };

    await expect(run({ data: [{ id: 1 }], meta })).resolves.toMatchObject({
      data: [{ id: 1 }],
      meta,
    });
  });

  it('returns null data for handlers that return nothing', async () => {
    await expect(run(undefined)).resolves.toMatchObject({ data: null });
  });

  it('passes files through untouched', async () => {
    const file = new StreamableFile(Buffer.from('x'));

    await expect(run(file)).resolves.toBe(file);
  });
});
