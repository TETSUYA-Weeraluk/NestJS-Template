import { parseDurationMs } from './duration';

describe('parseDurationMs', () => {
  it.each([
    ['45s', 45_000],
    ['30m', 30 * 60_000],
    ['12h', 12 * 3_600_000],
    ['7d', 7 * 86_400_000],
    [' 1H ', 3_600_000],
  ])('parses %p', (value, expected) => {
    expect(parseDurationMs(value)).toBe(expected);
  });

  it.each(['7', '1w', '', 'abc'])('rejects %p', (value) => {
    expect(() => parseDurationMs(value)).toThrow(/Invalid duration/);
  });
});
