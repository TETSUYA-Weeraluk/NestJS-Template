import { BadRequestException } from '@nestjs/common';
import { testConfig } from '../../common/config/testing/test-config';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RedisService } from '../../common/redis/redis.service';
import { FakeRedis } from '../../common/redis/testing/fake-redis';
import type { AuthMailService } from './auth-mail.service';
import type { LoginAttemptService } from './login-attempt.service';
import {
  FORGOT_PASSWORD_RESPONSE,
  PasswordTokenService,
} from './password-token.service';
import type { SessionService } from './session.service';

const owner = {
  email: 'user@example.com',
  first_name: 'A',
  last_name: 'B',
  deleted_at: null,
};

const record = (overrides: Record<string, unknown> = {}) => ({
  id: 'pt-1',
  user_id: 'user-1',
  purpose: 'RESET_PASSWORD',
  used_at: null,
  expires_at: new Date(Date.now() + 60_000),
  user: { ...owner, status: 'ACTIVE' },
  ...overrides,
});

function setup(found: unknown) {
  const tx = {
    passwordToken: {
      findUnique: jest.fn().mockResolvedValue(found),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
      create: jest.fn(),
    },
    user: { update: jest.fn() },
  };
  const prisma = {
    ...tx,
    user: {
      ...tx.user,
      findFirst: jest.fn().mockResolvedValue({ id: 'user-1', ...owner }),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const sessions = { revokeAllForUser: jest.fn() };
  const authMail = {
    passwordReset: jest.fn(),
    setPasswordInvite: jest.fn(),
    kick: jest.fn(),
  };
  const attempts = { reset: jest.fn().mockResolvedValue(undefined) };
  const service = new PasswordTokenService(
    testConfig(),
    prisma as unknown as PrismaService,
    { client: new FakeRedis() } as unknown as RedisService,
    sessions as unknown as SessionService,
    authMail as unknown as AuthMailService,
    attempts as unknown as LoginAttemptService,
  );
  return { service, tx, prisma, sessions, authMail, attempts };
}

describe('PasswordTokenService', () => {
  it('resets the password, revokes every session and clears login failures', async () => {
    const { service, tx, sessions, attempts } = setup(record());

    await expect(
      service.complete('token', 'RESET_PASSWORD', 'New#Pass123', '10.0.0.1'),
    ).resolves.toEqual({ message: 'เปลี่ยนรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบ' });

    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          password_hash: expect.stringMatching(/^\$argon2id\$/),
          status: 'ACTIVE',
        },
      }),
    );
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith('user-1', tx);
    expect(attempts.reset).toHaveBeenCalledWith('user@example.com', '10.0.0.1');
  });

  it.each([
    ['unknown token', null],
    ['used token', record({ used_at: new Date() })],
    ['expired token', record({ expires_at: new Date(Date.now() - 1) })],
    ['token of the other purpose', record({ purpose: 'SET_PASSWORD' })],
    ['suspended owner', record({ user: { ...owner, status: 'SUSPENDED' } })],
  ])('rejects %s', async (_case, found) => {
    const { service, tx } = setup(found);

    await expect(
      service.complete('token', 'RESET_PASSWORD', 'New#Pass123', '10.0.0.1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('accepts each link only once when two requests race', async () => {
    const { service, tx } = setup(record());
    tx.passwordToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.complete('token', 'RESET_PASSWORD', 'New#Pass123', '10.0.0.1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('answers forgot-password the same way and emails at most once per minute', async () => {
    const { service, authMail } = setup(null);

    await expect(service.requestReset('user@example.com')).resolves.toEqual({
      message: FORGOT_PASSWORD_RESPONSE,
    });
    await expect(service.requestReset('user@example.com')).resolves.toEqual({
      message: FORGOT_PASSWORD_RESPONSE,
    });

    expect(authMail.passwordReset).toHaveBeenCalledTimes(1);
  });

  it('does not email an address without an active account', async () => {
    const { service, prisma, authMail } = setup(null);
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(service.requestReset('nobody@example.com')).resolves.toEqual({
      message: FORGOT_PASSWORD_RESPONSE,
    });
    expect(authMail.passwordReset).not.toHaveBeenCalled();
  });
});
