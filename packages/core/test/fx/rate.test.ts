import { describe, expect, it } from 'vitest';
import {
  crossRate,
  formatRate,
  FxError,
  invertRate,
  normalizeRate,
  parseRate,
  ratesEqual,
  roundRate,
} from '../../src/index';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof FxError) return error.code;
    throw error;
  }
  return undefined;
}

const r = (text: string) => parseRate(text);

describe('parseRate', () => {
  it.each<[string, bigint, number]>([
    ['1', 1n, 0],
    ['1.0', 1n, 0],
    ['0.8571', 8571n, 4],
    ['0.8600', 86n, 2],
    ['1500', 1500n, 0],
    ['162.45', 16245n, 2],
    ['0.005276084949', 5276084949n, 12],
    ['9999999999', 9999999999n, 0],
    ['0.0000000001', 1n, 10],
    ['0.00000000012345678900000', 123456789n, 18],
  ])('%s gives %s / 10^%s', (text, mantissa, scale) => {
    expect(parseRate(text)).toEqual({ mantissa, scale });
  });

  it.each<[string, unknown, string]>([
    ['zero', '0', 'RATE_INVALID'],
    ['zero with a fraction', '0.000', 'RATE_INVALID'],
    ['a sign', '-1', 'RATE_INVALID'],
    ['a plus sign', '+1', 'RATE_INVALID'],
    ['an exponent', '1e3', 'RATE_INVALID'],
    ['an empty string', '', 'RATE_INVALID'],
    ['a space', ' 1', 'RATE_INVALID'],
    ['a trailing dot', '1.', 'RATE_INVALID'],
    ['a leading dot', '.5', 'RATE_INVALID'],
    ['a leading zero', '01', 'RATE_INVALID'],
    ['a comma', '0,5', 'RATE_INVALID'],
    ['11 significant digits', '0.12345678901', 'RATE_INVALID'],
    ['11 integer digits', '12345678901', 'RATE_INVALID'],
    ['trailing integer zeros past 10 digits', '10000000000', 'RATE_INVALID'],
    ['33 characters', `0.${'0'.repeat(30)}1`, 'RATE_INVALID'],
    ['a number', 0.5, 'RATE_INVALID'],
    ['below 1e-10', '0.00000000009', 'RATE_OUT_OF_RANGE'],
    ['far below 1e-10', `0.${'0'.repeat(20)}1`, 'RATE_OUT_OF_RANGE'],
  ])('rejects %s', (_name, text, code) => {
    expect(codeOf(() => parseRate(text as string))).toBe(code);
  });
});

describe('formatRate and normalizeRate', () => {
  it.each<[string, string]>([
    ['1', '1'],
    ['1.000', '1'],
    ['0.8600', '0.86'],
    ['1500', '1500'],
    ['1500.50', '1500.5'],
    ['0.0000000001', '0.0000000001'],
  ])('%s normalises to %s', (text, out) => {
    expect(normalizeRate(text)).toBe(out);
  });

  it('formats a non-canonical value in canonical form', () => {
    expect(formatRate({ mantissa: 8600n, scale: 4 })).toBe('0.86');
    expect(formatRate({ mantissa: 5n, scale: 3 })).toBe('0.005');
  });

  it('compares rates by value', () => {
    expect(ratesEqual('0.86', '0.8600')).toBe(true);
    expect(ratesEqual('0.86', '0.8601')).toBe(false);
  });
});

describe('roundRate: 10 significant digits, half to even (section 4.2)', () => {
  it.each<[string, bigint, bigint, string]>([
    ['exact', 8571n, 10000n, '0.8571'],
    ['1 / 3', 1n, 3n, '0.3333333333'],
    ['2 / 3', 2n, 3n, '0.6666666667'],
    ['tie to even, down', 12345678905n, 10n ** 10n, '1.23456789'],
    ['tie to even, up', 12345678915n, 10n ** 10n, '1.234567892'],
    ['above the tie', 123456789051n, 10n ** 11n, '1.234567891'],
    ['carry into a new digit', 99999999995n, 10n ** 10n, '10'],
    ['a large rate', 123456789012n, 100n, '1234567890'],
    ['a tiny rate', 1n, 7n * 10n ** 9n, '0.0000000001428571429'],
  ])('%s', (_name, n, d, out) => {
    expect(formatRate(roundRate(n, d))).toBe(out);
  });

  // A round up to 10^10 needs no carry step: the trailing zeros are dropped all the same, so the
  // stored rate is the canonical one.
  it.each<[bigint, bigint, bigint, number]>([
    [99999999995n, 10n ** 10n, 10n, 0],
    [99999999995n, 10n ** 11n, 1n, 0],
    [99999999995n, 10n ** 19n, 1n, 8],
    [99999999995n, 10n, 1_000_000_000n, 0],
  ])('rounds %s / %s up to a canonical power of ten', (n, d, mantissa, scale) => {
    expect(roundRate(n, d)).toEqual({ mantissa, scale });
  });

  it('rejects a ratio that is not positive or a result out of range', () => {
    expect(codeOf(() => roundRate(0n, 1n))).toBe('RATE_INVALID');
    expect(codeOf(() => roundRate(1n, -1n))).toBe('RATE_INVALID');
    expect(codeOf(() => roundRate(10n ** 10n, 1n))).toBe('RATE_OUT_OF_RANGE');
    expect(codeOf(() => roundRate(1n, 10n ** 11n))).toBe('RATE_OUT_OF_RANGE');
  });
});

describe('inversion and cross rates (section 4.6 table)', () => {
  it('GBP to EUR is 1 / 0.8571 = 1.166725003', () => {
    expect(formatRate(invertRate(r('0.8571')))).toBe('1.166725003');
  });

  it('JPY to GBP is 0.8571 / 162.45 = 0.005276084949', () => {
    expect(formatRate(crossRate(r('162.45'), r('0.8571')))).toBe('0.005276084949');
  });

  it('crossing with the pivot itself is inversion or identity', () => {
    expect(crossRate(r('1'), r('0.8571'))).toEqual(r('0.8571'));
    expect(crossRate(r('0.8571'), r('1'))).toEqual(invertRate(r('0.8571')));
    expect(formatRate(crossRate(r('162.45'), r('162.45')))).toBe('1');
  });

  it('USD to JPY through EUR: 162.45 / 1.085 = 149.7235023', () => {
    expect(formatRate(crossRate(r('1.085'), r('162.45')))).toBe('149.7235023');
  });

  it('inverts 1 to 1 and 4 to 0.25', () => {
    expect(formatRate(invertRate(r('1')))).toBe('1');
    expect(formatRate(invertRate(r('4')))).toBe('0.25');
  });
});
