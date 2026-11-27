import { BadRequestException } from '@nestjs/common';
import { thaiDateReplacer, toThaiIso } from './thai-time';
import { UuidParamPipe } from './uuid-param.pipe';

describe('toThaiIso', () => {
  it('shows the same instant in +07:00', () => {
    expect(toThaiIso(new Date('2026-10-28T01:00:04.446Z'))).toBe(
      '2026-10-28T08:00:04.446+07:00',
    );
  });

  it('formats every Date in a JSON response', () => {
    const json = JSON.stringify(
      {
        at: new Date('2026-01-01T00:00:00.000Z'),
        nested: [{ at: new Date(0) }],
      },
      thaiDateReplacer,
    );
    expect(JSON.parse(json)).toEqual({
      at: '2026-01-01T07:00:00.000+07:00',
      nested: [{ at: '1970-01-01T07:00:00.000+07:00' }],
    });
  });
});

describe('UuidParamPipe', () => {
  const pipe = new UuidParamPipe();

  it('accepts any UUID version and lower-cases it', () => {
    expect(pipe.transform('0196F6A0-7B3C-7D2E-8F10-123456789ABC')).toBe(
      '0196f6a0-7b3c-7d2e-8f10-123456789abc',
    );
  });

  it.each(['1', 'not-a-uuid', "1' OR '1'='1"])('rejects %p', (value) => {
    expect(() => pipe.transform(value)).toThrow(BadRequestException);
  });
});
