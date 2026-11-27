import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { testConfig } from '../../common/config/testing/test-config';
import type { PrismaService } from '../../common/prisma/prisma.service';
import {
  hashToken,
  REFRESH_REUSE_GRACE_MS,
  SessionService,
} from './session.service';

const user = {
  id: 'user-1',
  role: 'USER' as const,
  status: 'ACTIVE',
  deleted_at: null,
};

function setup(stored: Record<string, unknown> | null) {
  const tx = {
    refreshToken: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'rt-2' }),
    },
  };
  const prisma = {
    refreshToken: {
      findUnique: jest.fn().mockResolvedValue(stored),
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      create: jest.fn().mockResolvedValue({ id: 'rt-1' }),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const jwt = new JwtService({ secret: 'test-secret-0123456789' });
  const service = new SessionService(
    prisma as unknown as PrismaService,
    jwt,
    testConfig(),
  );
  return { service, prisma, tx, jwt };
}

const storedToken = (overrides: Record<string, unknown> = {}) => ({
  id: 'rt-1',
  session_id: 'session-1',
  user_id: user.id,
  expires_at: new Date(Date.now() + 60_000),
  revoked_at: null,
  user,
  ...overrides,
});

describe('SessionService', () => {
  it('starts a session with a signed access token and a hashed refresh token', async () => {
    const { service, prisma, jwt } = setup(null);

    const tokens = await service.start(user);

    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    const payload = jwt.verify<{ sub: string; sid: string; role: string }>(
      tokens.access_token,
    );
    expect(payload).toMatchObject({ sub: 'user-1', role: 'USER' });
    expect(prisma.refreshToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        token_hash: hashToken(tokens.refresh_token),
        session_id: payload.sid,
      }),
      select: { id: true },
    });
  });

  it('rotates the refresh token within the same session', async () => {
    const { service, tx } = setup(storedToken());

    const tokens = await service.refresh('old-token');

    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'rt-1', revoked_at: null },
      data: { revoked_at: expect.any(Date) },
    });
    expect(tx.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ session_id: 'session-1' }),
      }),
    );
    expect(tokens.refresh_token).not.toBe('old-token');
  });

  it('rejects a second refresh that lost the race', async () => {
    const { service, tx } = setup(storedToken());
    tx.refreshToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.refresh('old-token')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.refreshToken.create).not.toHaveBeenCalled();
  });

  it('revokes the whole session when a rotated token is reused', async () => {
    const { service, prisma } = setup(
      storedToken({
        revoked_at: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1),
      }),
    );

    await expect(service.refresh('stolen')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { session_id: 'session-1', revoked_at: null },
      data: { revoked_at: expect.any(Date) },
    });
  });

  it('tolerates reuse right after rotation (several tabs refreshing at once)', async () => {
    const { service, prisma } = setup(storedToken({ revoked_at: new Date() }));

    await expect(service.refresh('old-token')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown token', null],
    ['expired token', storedToken({ expires_at: new Date(Date.now() - 1) })],
    ['suspended user', storedToken({ user: { ...user, status: 'SUSPENDED' } })],
    [
      'deleted user',
      storedToken({ user: { ...user, deleted_at: new Date() } }),
    ],
  ])('rejects refresh for %s', async (_case, stored) => {
    const { service } = setup(stored);

    await expect(service.refresh('t')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
