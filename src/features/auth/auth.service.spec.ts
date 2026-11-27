import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthMailService } from './auth-mail.service';
import { AuthService } from './auth.service';
import type { LoginAttemptService } from './login-attempt.service';
import { hashPassword } from './password';
import type { SessionService } from './session.service';

const PASSWORD = 'Correct#Pass1';
const IP = '10.0.0.1';
const tokens = {
  access_token: 'a',
  refresh_token: 'r',
  token_type: 'Bearer' as const,
  expires_in: 3600,
};

function setup(user: Record<string, unknown> | null) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      update: jest
        .fn()
        .mockResolvedValue({ id: 'user-1', email: 'user@example.com' }),
    },
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn({})),
  };
  const sessions = { start: jest.fn().mockResolvedValue(tokens) };
  const attempts = {
    assertNotLocked: jest.fn(),
    recordFailure: jest
      .fn()
      .mockResolvedValue({ pairLocked: false, remaining: 4 }),
    reset: jest.fn(),
    claimLockNotice: jest.fn().mockResolvedValue(true),
  };
  const authMail = { loginLocked: jest.fn(), kick: jest.fn() };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    sessions as unknown as SessionService,
    attempts as unknown as LoginAttemptService,
    authMail as unknown as AuthMailService,
  );
  return { service, prisma, sessions, attempts, authMail };
}

const activeUser = async (overrides: Record<string, unknown> = {}) => ({
  id: 'user-1',
  email: 'user@example.com',
  role: 'USER',
  status: 'ACTIVE',
  deleted_at: null,
  password_hash: await hashPassword(PASSWORD),
  ...overrides,
});

describe('AuthService.login', () => {
  it('starts a session and records the login time', async () => {
    const { service, sessions, attempts, prisma } = setup(await activeUser());

    const result = await service.login(
      { email: 'user@example.com', password: PASSWORD },
      IP,
    );

    expect(result).toMatchObject({ ...tokens, user: { id: 'user-1' } });
    expect(sessions.start).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
    );
    expect(attempts.reset).toHaveBeenCalledWith('user@example.com', IP);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { last_login_at: expect.any(Date) } }),
    );
  });

  it.each([
    ['wrong password', activeUser(), 'Wrong#Pass1'],
    ['unknown email', Promise.resolve(null), PASSWORD],
    ['suspended account', activeUser({ status: 'SUSPENDED' }), PASSWORD],
    [
      'password not set yet',
      activeUser({ password_hash: null, status: 'PENDING_VERIFICATION' }),
      PASSWORD,
    ],
    ['deleted account', activeUser({ deleted_at: new Date() }), PASSWORD],
  ])('rejects %s with the same message', async (_case, user, password) => {
    const { service, sessions, attempts } = setup(await user);

    await expect(
      service.login({ email: 'user@example.com', password }, IP),
    ).rejects.toThrow(new BadRequestException('อีเมลหรือรหัสผ่านไม่ถูกต้อง'));
    expect(attempts.recordFailure).toHaveBeenCalledWith('user@example.com', IP);
    expect(sessions.start).not.toHaveBeenCalled();
  });

  it('emails the owner when the IP + account pair gets locked', async () => {
    const { service, attempts, authMail } = setup(await activeUser());
    attempts.recordFailure.mockResolvedValue({
      pairLocked: true,
      remaining: 0,
    });

    await expect(
      service.login({ email: 'user@example.com', password: 'Wrong#Pass1' }, IP),
    ).rejects.toMatchObject({ status: 429 });
    expect(authMail.loginLocked).toHaveBeenCalledWith({}, 'user@example.com');
    expect(authMail.kick).toHaveBeenCalled();
  });

  it('does not email when the email has no usable account', async () => {
    const { service, attempts, authMail } = setup(null);
    attempts.recordFailure.mockResolvedValue({
      pairLocked: true,
      remaining: 0,
    });

    await expect(
      service.login({ email: 'nobody@example.com', password: PASSWORD }, IP),
    ).rejects.toMatchObject({ status: 429 });
    expect(authMail.loginLocked).not.toHaveBeenCalled();
  });
});
