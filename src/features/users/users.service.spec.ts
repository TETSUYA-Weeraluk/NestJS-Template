import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthMailService } from '../auth/auth-mail.service';
import type { PasswordTokenService } from '../auth/password-token.service';
import type { SessionService } from '../auth/session.service';
import { UsersService } from './users.service';

const ADMIN = { id: 'admin-1' };

const user = (overrides: Record<string, unknown> = {}) => ({
  id: 'user-2',
  email: 'user@example.com',
  first_name: 'A',
  last_name: 'B',
  role: 'USER',
  status: 'ACTIVE',
  last_login_at: null,
  created_at: new Date(),
  updated_at: new Date(),
  ...overrides,
});

function setup(target: ReturnType<typeof user> | null, otherActiveAdmins = 1) {
  const tx = {
    user: {
      create: jest
        .fn()
        .mockResolvedValue(
          user({ id: 'new-1', status: 'PENDING_VERIFICATION' }),
        ),
      update: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...target, ...data }),
        ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(otherActiveAdmins),
    },
    $executeRaw: jest.fn(),
  };
  const prisma = {
    user: {
      findFirst: jest.fn().mockResolvedValue(target),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { record: jest.fn() };
  const passwordTokens = { issue: jest.fn() };
  const sessions = { revokeAllForUser: jest.fn() };
  const authMail = { kick: jest.fn() };
  const service = new UsersService(
    prisma as unknown as PrismaService,
    audit,
    passwordTokens as unknown as PasswordTokenService,
    sessions as unknown as SessionService,
    authMail as unknown as AuthMailService,
  );
  return { service, prisma, tx, audit, passwordTokens, sessions, authMail };
}

describe('UsersService', () => {
  it('creates a pending user, queues the invite and writes an audit log in one transaction', async () => {
    const { service, tx, audit, passwordTokens, authMail } = setup(null);

    const created = await service.create(
      {
        email: 'new@example.com',
        first_name: 'N',
        last_name: 'U',
        role: 'USER',
      },
      ADMIN,
    );

    expect(created.status).toBe('PENDING_VERIFICATION');
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'new@example.com',
          email_key: 'new@example.com',
        }),
      }),
    );
    expect(passwordTokens.issue).toHaveBeenCalledWith(
      tx,
      created,
      'SET_PASSWORD',
    );
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actor_id: 'admin-1',
        action: 'CREATE',
        entity_id: 'new-1',
      }),
    );
    expect(authMail.kick).toHaveBeenCalled();
  });

  it('rejects an email that another user still holds', async () => {
    const { service, prisma } = setup(null);
    prisma.user.findUnique.mockResolvedValue({ id: 'someone' });

    await expect(
      service.create(
        {
          email: 'taken@example.com',
          first_name: 'A',
          last_name: 'B',
          role: 'USER',
        },
        ADMIN,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('suspends a user and revokes their sessions', async () => {
    const { service, tx, sessions } = setup(user());

    await service.suspend('user-2', ADMIN);

    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'SUSPENDED' } }),
    );
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith('user-2', tx);
  });

  it('only suspends active users', async () => {
    const { service } = setup(user({ status: 'PENDING_VERIFICATION' }));

    await expect(service.suspend('user-2', ADMIN)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  describe('protects admins from locking themselves out', () => {
    it.each([
      ['suspend themselves', (s: UsersService) => s.suspend('admin-1', ADMIN)],
      ['delete themselves', (s: UsersService) => s.remove('admin-1', ADMIN)],
      [
        'change their own role',
        (s: UsersService) => s.update('admin-1', { role: 'USER' }, ADMIN),
      ],
    ])('cannot %s', async (_case, act) => {
      const { service } = setup(user({ id: 'admin-1', role: 'ADMIN' }));

      await expect(act(service)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each([
      ['suspended', (s: UsersService) => s.suspend('admin-2', ADMIN)],
      ['deleted', (s: UsersService) => s.remove('admin-2', ADMIN)],
      [
        'demoted',
        (s: UsersService) => s.update('admin-2', { role: 'USER' }, ADMIN),
      ],
    ])('the last active admin cannot be %s', async (_case, act) => {
      const { service, tx } = setup(user({ id: 'admin-2', role: 'ADMIN' }), 0);

      await expect(act(service)).rejects.toBeInstanceOf(ForbiddenException);
      // lock กัน ADMIN 2 คนทำพร้อมกัน
      expect(tx.$executeRaw).toHaveBeenCalled();
    });

    it('allows demoting an admin while another active admin remains', async () => {
      const { service, tx } = setup(user({ id: 'admin-2', role: 'ADMIN' }), 1);

      await expect(
        service.update('admin-2', { role: 'USER' }, ADMIN),
      ).resolves.toMatchObject({
        role: 'USER',
      });
      expect(tx.user.update).toHaveBeenCalled();
    });
  });

  it('soft-deletes by releasing the email for reuse', async () => {
    const { service, tx, sessions } = setup(user());

    await service.remove('user-2', ADMIN);

    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-2', deleted_at: null },
      data: {
        deleted_at: expect.any(Date),
        email_key: null,
        status: 'SUSPENDED',
      },
    });
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith('user-2', tx);
  });
});
