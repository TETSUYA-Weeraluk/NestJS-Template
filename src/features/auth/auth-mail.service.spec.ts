import { testConfig } from '../../common/config/testing/test-config';
import type { MailWorkerService } from '../../common/mail/mail-worker.service';
import type { MailService } from '../../common/mail/mail.service';
import { AuthMailService, formatTtl } from './auth-mail.service';

function setup() {
  const mail = { enqueue: jest.fn() };
  const service = new AuthMailService(
    testConfig({
      APP_NAME: 'Demo System',
      FRONTEND_URL: 'https://app.example.com',
      SET_PASSWORD_TOKEN_TTL: '24h',
    }),
    mail as unknown as MailService,
    { kick: jest.fn() } as unknown as MailWorkerService,
  );
  return { service, mail };
}

describe('AuthMailService', () => {
  it('links the invite to the frontend set-password page', async () => {
    const { service, mail } = setup();

    await service.setPasswordInvite(
      {} as never,
      { email: 'new@example.com', first_name: 'Somchai', last_name: 'Jaidee' },
      'tok/en+1',
    );

    const [, message] = mail.enqueue.mock.calls[0];
    expect(message.to).toBe('new@example.com');
    expect(message.subject).toBe('ยืนยันอีเมลและตั้งรหัสผ่าน - Demo System');
    expect(message.text).toContain(
      'https://app.example.com/set-password?token=tok%2Fen%2B1',
    );
    expect(message.text).toContain('24 ชั่วโมง');
  });

  it('escapes user values in the HTML body', async () => {
    const { service, mail } = setup();

    await service.setPasswordInvite(
      {} as never,
      {
        email: 'x@example.com',
        first_name: '<script>alert(1)</script>',
        last_name: '',
      },
      't',
    );

    const [, message] = mail.enqueue.mock.calls[0];
    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain('&lt;script&gt;');
  });
});

describe('formatTtl', () => {
  it('prefers hours when the duration is whole hours', () => {
    expect(formatTtl(60 * 60_000)).toBe('1 ชั่วโมง');
    expect(formatTtl(30 * 60_000)).toBe('30 นาที');
  });
});
