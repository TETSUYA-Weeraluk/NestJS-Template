import { isValidSchedule, roundOf, toCronExpression } from './scheduled-job';

describe('toCronExpression', () => {
  it('turns HH:mm into a daily cron', () => {
    expect(toCronExpression('08:00')).toBe('0 8 * * *');
    expect(toCronExpression('03:30')).toBe('30 3 * * *');
  });

  it('keeps cron expressions as they are', () => {
    expect(toCronExpression(' 0 8 * * 1-5 ')).toBe('0 8 * * 1-5');
  });

  it('validates schedules', () => {
    expect(isValidSchedule('23:59')).toBe(true);
    expect(isValidSchedule('*/15 6-9 * * *')).toBe(true);
    expect(isValidSchedule('25:00')).toBe(false);
    expect(isValidSchedule('every day')).toBe(false);
  });
});

describe('roundOf', () => {
  const scheduled = new Date('2026-10-12T01:00:00.000Z');

  it('keys the round by the scheduled time when the tick is late', () => {
    expect(roundOf(scheduled, new Date('2026-10-12T01:01:30.000Z'))).toBe(
      '2026-10-12T01:00',
    );
  });

  it('falls back to now when the tick drifted too far', () => {
    expect(roundOf(scheduled, new Date('2026-10-12T02:00:00.000Z'))).toBe(
      '2026-10-12T02:00',
    );
  });
});
