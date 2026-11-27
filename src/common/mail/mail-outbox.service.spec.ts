import type { PrismaService } from '../prisma/prisma.service';
import {
  backoffMs,
  GIVE_UP_AFTER_MS,
  MailOutboxService,
  type OutboxRow,
} from './mail-outbox.service';
import type { MailService } from './mail.service';

const row = (overrides: Partial<OutboxRow> = {}): OutboxRow => ({
  id: 'mail-1',
  to: 'a@example.com',
  subject: 's',
  html: '<p>h</p>',
  text: 't',
  attempts: 0,
  created_at: new Date(),
  ...overrides,
});

function setup(
  rows: OutboxRow[],
  send = jest.fn().mockResolvedValue(undefined),
) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(rows),
    emailOutbox: {
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
  };
  const mail = { enabled: true, send } as unknown as MailService;
  const service = new MailOutboxService(
    prisma as unknown as PrismaService,
    mail,
  );
  return { service, prisma, send };
}

describe('MailOutboxService', () => {
  it('marks sent rows', async () => {
    const { service, prisma, send } = setup([row()]);

    await expect(service.dispatchPending()).resolves.toBe(1);

    expect(send).toHaveBeenCalledWith({
      to: 'a@example.com',
      subject: 's',
      html: '<p>h</p>',
      text: 't',
    });
    expect(prisma.emailOutbox.update).toHaveBeenCalledWith({
      where: { id: 'mail-1' },
      data: { sent_at: expect.any(Date), attempts: 1 },
    });
  });

  it('schedules a retry with backoff when sending fails', async () => {
    const { service, prisma } = setup(
      [row({ attempts: 2 })],
      jest.fn().mockRejectedValue(new Error('SMTP down')),
    );

    await service.dispatchPending();

    const { data } = prisma.emailOutbox.update.mock.calls[0][0];
    expect(data).toMatchObject({ attempts: 3, last_error: 'SMTP down' });
    expect(data.available_at.getTime()).toBeGreaterThan(
      Date.now() + backoffMs(3) - 1000,
    );
    expect(data.sent_at).toBeUndefined();
  });

  it('gives up on rows older than 24 hours without sending', async () => {
    const old = row({
      created_at: new Date(Date.now() - GIVE_UP_AFTER_MS - 1),
    });
    const { service, prisma, send } = setup([old]);

    await service.dispatchPending();

    expect(send).not.toHaveBeenCalled();
    expect(prisma.emailOutbox.update).toHaveBeenCalledWith({
      where: { id: 'mail-1' },
      data: { sent_at: expect.any(Date), last_error: 'expired before sending' },
    });
  });

  it('leaves the queue alone while sending is disabled', async () => {
    const prisma = { $queryRaw: jest.fn() };
    const service = new MailOutboxService(
      prisma as unknown as PrismaService,
      { enabled: false } as MailService,
    );

    await expect(service.dispatchPending()).resolves.toBe(0);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('caps the backoff at 10 minutes', () => {
    expect(backoffMs(1)).toBe(10_000);
    expect(backoffMs(20)).toBe(10 * 60 * 1000);
  });
});
