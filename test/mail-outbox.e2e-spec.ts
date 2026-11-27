import { MailOutboxService } from '../src/common/mail/mail-outbox.service';
import type { MailService } from '../src/common/mail/mail.service';
import { createTestApp, resetState } from './test-app';

/** SQL จริงของคิวอีเมล (FOR UPDATE SKIP LOCKED + เวลา UTC) กับ Postgres */
describe('MailOutboxService (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(() => resetState(ctx));

  afterAll(() => ctx.app.close());

  const outbox = (send: jest.Mock) =>
    new MailOutboxService(ctx.prisma, {
      enabled: true,
      send,
    } as unknown as MailService);

  const queue = (subject: string, availableAt = new Date()) =>
    ctx.prisma.emailOutbox.create({
      data: {
        to: 'a@example.com',
        subject,
        html: '<p/>',
        text: '',
        available_at: availableAt,
      },
    });

  it('sends due mail once and leaves future mail queued', async () => {
    await queue('due');
    await queue('later', new Date(Date.now() + 60 * 60_000));
    const send = jest.fn().mockResolvedValue(undefined);

    await expect(outbox(send).dispatchPending()).resolves.toBe(1);
    await expect(outbox(send).dispatchPending()).resolves.toBe(0);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'due' }),
    );
    const rows = await ctx.prisma.emailOutbox.findMany({
      orderBy: { subject: 'asc' },
    });
    expect(rows.map((r) => [r.subject, r.sent_at !== null])).toEqual([
      ['due', true],
      ['later', false],
    ]);
  });

  it('backs off a failed send instead of retrying in the same round', async () => {
    await queue('flaky');
    const send = jest.fn().mockRejectedValue(new Error('SMTP down'));

    await outbox(send).dispatchPending();
    await outbox(send).dispatchPending();

    expect(send).toHaveBeenCalledTimes(1);
    const row = await ctx.prisma.emailOutbox.findFirstOrThrow();
    expect(row).toMatchObject({
      attempts: 1,
      last_error: 'SMTP down',
      sent_at: null,
    });
    expect(row.available_at.getTime()).toBeGreaterThan(Date.now());
  });
});
