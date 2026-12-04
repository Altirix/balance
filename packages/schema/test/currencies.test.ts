import { describe, expect, it } from 'vitest';
import { COMMON_CURRENCIES, CURRENCIES, currencyByCode, isKnownCurrency } from '../src/index';

const CODE = /^[A-Z]{3}$/;

describe('currency list', () => {
  it('has about 150 to 160 entries', () => {
    expect(CURRENCIES.length).toBeGreaterThanOrEqual(150);
    expect(CURRENCIES.length).toBeLessThanOrEqual(170);
  });

  it('has unique codes that are three upper-case letters', () => {
    const codes = CURRENCIES.map((currency) => currency.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(CODE);
    }
  });

  it('has non-empty names and symbols', () => {
    for (const currency of CURRENCIES) {
      expect(currency.name.trim().length).toBeGreaterThan(0);
      expect(currency.symbol.trim().length).toBeGreaterThan(0);
    }
  });

  it('has minor-unit counts of 0, 2, or 3 only', () => {
    for (const currency of CURRENCIES) {
      expect([0, 2, 3]).toContain(currency.minorUnits);
    }
  });

  it('has known spot-check values', () => {
    expect(currencyByCode('JPY')?.minorUnits).toBe(0);
    expect(currencyByCode('KWD')?.minorUnits).toBe(3);
    expect(currencyByCode('BHD')?.minorUnits).toBe(3);
    expect(currencyByCode('TND')?.minorUnits).toBe(3);
    expect(currencyByCode('USD')?.minorUnits).toBe(2);
    expect(currencyByCode('KRW')?.minorUnits).toBe(0);
    expect(currencyByCode('CLP')?.minorUnits).toBe(0);
    expect(currencyByCode('EUR')?.minorUnits).toBe(2);
    expect(currencyByCode('GBP')?.symbol).toBe('£');
  });

  it('excludes funds, metal, and special codes', () => {
    for (const code of ['XDR', 'XAU', 'XXX', 'USN', 'CLF', 'XTS']) {
      expect(isKnownCurrency(code)).toBe(false);
    }
  });

  it('is frozen, with every entry frozen', () => {
    expect(Object.isFrozen(CURRENCIES)).toBe(true);
    for (const currency of CURRENCIES) {
      expect(Object.isFrozen(currency)).toBe(true);
    }
    expect(() => (CURRENCIES as unknown as unknown[]).push({})).toThrow(TypeError);
  });
});

describe('currencyByCode and isKnownCurrency', () => {
  it('returns the entry for a known code and undefined otherwise', () => {
    expect(currencyByCode('EUR')?.name).toBe('Euro');
    expect(currencyByCode('ZZZ')).toBeUndefined();
    expect(currencyByCode('__proto__')).toBeUndefined();
  });

  it('agrees with currencyByCode', () => {
    for (const currency of CURRENCIES) {
      expect(isKnownCurrency(currency.code)).toBe(true);
    }
    expect(isKnownCurrency('gbp')).toBe(false);
    expect(isKnownCurrency('constructor')).toBe(false);
  });
});

describe('COMMON_CURRENCIES', () => {
  it('has about 12 codes, all in the list', () => {
    expect(COMMON_CURRENCIES.length).toBeGreaterThanOrEqual(10);
    expect(COMMON_CURRENCIES.length).toBeLessThanOrEqual(15);
    for (const code of COMMON_CURRENCIES) {
      expect(isKnownCurrency(code)).toBe(true);
    }
  });

  it('starts with GBP, EUR, and USD and has no repeats', () => {
    expect(COMMON_CURRENCIES.slice(0, 3)).toEqual(['GBP', 'EUR', 'USD']);
    expect(new Set(COMMON_CURRENCIES).size).toBe(COMMON_CURRENCIES.length);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(COMMON_CURRENCIES)).toBe(true);
    expect(() => (COMMON_CURRENCIES as unknown as string[]).push('AUD')).toThrow(TypeError);
  });
});
