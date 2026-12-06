import { CURRENCIES } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  CURRENCY_EXPONENTS,
  MoneyError,
  assertCurrencyCode,
  currencyCodes,
  currencyExponent,
  isCurrencyCode,
} from '../../src/index';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof MoneyError) return error.code;
    throw error;
  }
  return undefined;
}

describe('currency table', () => {
  it('has only three upper-case letter codes', () => {
    for (const code of Object.keys(CURRENCY_EXPONENTS)) {
      expect(code).toMatch(/^[A-Z]{3}$/);
    }
  });

  it('has only exponents 0, 2, 3 or 4', () => {
    for (const exponent of Object.values(CURRENCY_EXPONENTS)) {
      expect([0, 2, 3, 4]).toContain(exponent);
    }
  });

  it('holds the full active list', () => {
    expect(currencyCodes().length).toBeGreaterThanOrEqual(150);
  });

  it.each([
    ['JPY', 0],
    ['KRW', 0],
    ['ISK', 0],
    ['XOF', 0],
    ['GBP', 2],
    ['EUR', 2],
    ['USD', 2],
    ['KWD', 3],
    ['BHD', 3],
    ['TND', 3],
    ['OMR', 3],
    ['CLF', 4],
  ])('gives %s exponent %i', (code, exponent) => {
    expect(currencyExponent(code)).toBe(exponent);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(CURRENCY_EXPONENTS)).toBe(true);
  });

  it('has every currency the app offers, with the same minor units as the schema list', () => {
    const offered = CURRENCIES.map((c) => [c.code, c.minorUnits]);
    expect(offered.map(([code]) => [code, CURRENCY_EXPONENTS[code as string]])).toEqual(offered);
  });

  it('returns codes sorted ascending', () => {
    const codes = currencyCodes();
    expect(codes).toEqual([...codes].sort());
  });
});

describe('currency lookup', () => {
  it.each(['XXX', 'gbp', 'GB', 'GBPX', '', 'XAU', 'HRK', 'toString', '__proto__'])(
    'rejects %j with CURRENCY_UNKNOWN',
    (code) => {
      expect(isCurrencyCode(code)).toBe(false);
      expect(codeOf(() => currencyExponent(code))).toBe('CURRENCY_UNKNOWN');
      expect(codeOf(() => assertCurrencyCode(code))).toBe('CURRENCY_UNKNOWN');
    },
  );

  it('names the code in the error message', () => {
    expect(() => currencyExponent('ABC')).toThrow(/CURRENCY_UNKNOWN.*"ABC"/);
  });
});
