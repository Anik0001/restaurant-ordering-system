import { describe, expect, it } from 'vitest';
import {
  formatMYR,
  klDateKey,
  klLocalDateTimeToMs,
  maskPhone,
  msToKlLocalDateTime,
  multiplySen,
  normalizeMalaysianPhone,
  parseRinggitToSen,
  sumSen,
} from '@ro/validation';

describe('money (integer sen)', () => {
  it('formats sen as MYR', () => {
    expect(formatMYR(500)).toBe('RM5.00');
    expect(formatMYR(1050)).toBe('RM10.50');
    expect(formatMYR(1290)).toBe('RM12.90');
    expect(formatMYR(123456789)).toBe('RM1,234,567.89');
    expect(formatMYR(-250)).toBe('-RM2.50');
  });
  it('rejects non-integer amounts', () => {
    expect(() => formatMYR(10.5)).toThrow();
    expect(() => multiplySen(10.5, 2)).toThrow();
    expect(() => sumSen([1, 0.1])).toThrow();
  });
  it('parses ringgit strings without floating point', () => {
    expect(parseRinggitToSen('10.5')).toBe(1050);
    expect(parseRinggitToSen('RM 12.90')).toBe(1290);
    expect(parseRinggitToSen('0.1')).toBe(10);
    expect(parseRinggitToSen('1,000.01')).toBe(100001);
    expect(parseRinggitToSen('10.555')).toBeNull();
    expect(parseRinggitToSen('-1')).toBeNull();
    expect(parseRinggitToSen('abc')).toBeNull();
  });
  it('avoids classic float errors', () => {
    // 0.1 + 0.2 !== 0.3 in floats; in sen it is exact.
    expect(sumSen([10, 20])).toBe(30);
    expect(multiplySen(1290, 3)).toBe(3870);
  });
});

describe('Malaysian phone numbers', () => {
  it.each([
    ['012-345 6789', '+60123456789'],
    ['0123456789', '+60123456789'],
    ['60123456789', '+60123456789'],
    ['+60 11-2345 6789', '+601123456789'],
    ['019 876 5432', '+60198765432'],
  ])('normalises %s', (input, expected) => {
    expect(normalizeMalaysianPhone(input)).toBe(expected);
  });
  it.each(['12345', '0312345678', '+6512345678', '011-234 567', '01234567890123', 'abc', ''])(
    'rejects %s',
    (input) => expect(normalizeMalaysianPhone(input)).toBeNull(),
  );
  it('masks phone numbers', () => {
    expect(maskPhone('+60123456789')).toBe('+6012***6789');
  });
});

describe('Kuala Lumpur time helpers', () => {
  it('converts KL local time to UTC epoch (fixed +08:00)', () => {
    expect(klLocalDateTimeToMs('2026-12-10T08:00')).toBe(Date.UTC(2026, 11, 10, 0, 0));
    expect(msToKlLocalDateTime(Date.UTC(2026, 11, 10, 0, 0))).toBe('2026-12-10T08:00');
  });
  it('computes the KL calendar date', () => {
    // 2026-12-10 17:30 UTC is 2026-12-11 01:30 in KL.
    expect(klDateKey(Date.UTC(2026, 11, 10, 17, 30))).toBe('2026-12-11');
  });
});
