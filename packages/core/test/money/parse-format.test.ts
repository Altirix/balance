import { MAX_MINOR_AMOUNT } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CURRENCY_EXPONENTS,
  currencyExponent,
  formatMoney,
  money,
  readDecimal,
  type Money,
} from '../../src/index';

const read = (text: string, currency: string) => {
  const out = readDecimal(text, currencyExponent(currency));
  return out.ok ? money(out.value, currency) : null;
};

describe('spec table 1.2', () => {
  it.each([
    ['JPY', '1000', 1000],
    ['GBP', '1000.00', 100000],
    ['EUR', '12.34', 1234],
    ['USD', '0.05', 5],
    ['KWD', '10.000', 10000],
    ['BHD', '1.250', 1250],
  ])('%s %s is %i minor units both ways', (currency, text, minor) => {
    expect(read(text, currency)).toEqual(money(minor, currency));
    expect(formatMoney(money(minor, currency))).toBe(text);
  });
});

describe('formatMoney', () => {
  it('pads small amounts', () => {
    expect(formatMoney(money(5, 'KWD'))).toBe('0.005');
    expect(formatMoney(money(-5, 'USD'))).toBe('-0.05');
    expect(formatMoney(money(0, 'USD'))).toBe('0.00');
    expect(formatMoney(money(0, 'JPY'))).toBe('0');
    expect(formatMoney(money(-1000, 'JPY'))).toBe('-1000');
    expect(formatMoney(money(12345, 'CLF'))).toBe('1.2345');
  });

  it('uses no grouping separators', () => {
    expect(formatMoney(money(MAX_MINOR_AMOUNT, 'GBP'))).toBe('99999999999.99');
  });
});

describe('round trip properties', () => {
  const codes = Object.keys(CURRENCY_EXPONENTS);
  const anyCurrency = fc.constantFrom(...codes);
  const anyAmount = fc.integer({ min: -MAX_MINOR_AMOUNT, max: MAX_MINOR_AMOUNT });

  it('parse(format(m)) == m for every currency and amount', () => {
    fc.assert(
      fc.property(anyAmount, anyCurrency, (amount, currency) => {
        const m = money(amount, currency);
        expect(read(formatMoney(m), currency)).toEqual(m);
      }),
      { numRuns: 1000 },
    );
  });

  it('format(parse(s)) == s for canonical strings', () => {
    const canonical = fc
      .tuple(
        fc.boolean(),
        fc.bigInt({ min: 0n, max: BigInt(MAX_MINOR_AMOUNT) }),
        fc.constantFrom('JPY', 'GBP', 'KWD', 'CLF'),
      )
      .map(([negative, magnitude, currency]) => {
        const m = money(Number(negative ? -magnitude : magnitude), currency);
        return [formatMoney(m), currency] as const;
      });
    fc.assert(
      fc.property(canonical, ([text, currency]) => {
        expect(formatMoney(read(text, currency) as Money)).toBe(text);
      }),
    );
  });
});
