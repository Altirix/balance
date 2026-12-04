import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MONEY_MAX_ABS,
  MoneyError,
  currencyCodes,
  formatMoney,
  money,
  parseMoney,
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

describe('spec table 1.2', () => {
  it.each([
    ['JPY', '1000', 1000],
    ['GBP', '1000.00', 100000],
    ['EUR', '12.34', 1234],
    ['USD', '0.05', 5],
    ['KWD', '10.000', 10000],
    ['BHD', '1.250', 1250],
  ])('%s %s is %i minor units both ways', (currency, text, minor) => {
    expect(parseMoney(text, currency)).toEqual(money(minor, currency));
    expect(formatMoney(money(minor, currency))).toBe(text);
  });
});

describe('parseMoney', () => {
  it('accepts fewer decimals than the exponent', () => {
    expect(parseMoney('12.5', 'GBP').amount).toBe(1250);
    expect(parseMoney('12', 'GBP').amount).toBe(1200);
    expect(parseMoney('1.2', 'KWD').amount).toBe(1200);
  });

  it('accepts negative values and leading zeros', () => {
    expect(parseMoney('-0.05', 'USD').amount).toBe(-5);
    expect(parseMoney('007.50', 'USD').amount).toBe(750);
    expect(Object.is(parseMoney('-0.00', 'USD').amount, 0)).toBe(true);
  });

  it.each([
    ['12.345', 'GBP'],
    ['12.340', 'GBP'],
    ['1000.0', 'JPY'],
    ['1.2345', 'KWD'],
  ])('rejects %s in %s with MONEY_TOO_PRECISE', (text, currency) => {
    expect(codeOf(() => parseMoney(text, currency))).toBe('MONEY_TOO_PRECISE');
  });

  it.each([
    '1,250.00',
    '1 250.00',
    '12,50',
    '+12.50',
    '12.',
    '.50',
    '',
    '-',
    '1e3',
    'NaN',
    ' 12.50',
    '12.50 ',
    '--1',
    '0x10',
    '١٢',
  ])('rejects %j with MONEY_PARSE_INVALID', (text) => {
    expect(codeOf(() => parseMoney(text, 'GBP'))).toBe('MONEY_PARSE_INVALID');
  });

  it('rejects values out of range without precision loss', () => {
    expect(parseMoney('99999999999.99', 'GBP').amount).toBe(MONEY_MAX_ABS);
    expect(codeOf(() => parseMoney('100000000000.00', 'GBP'))).toBe('MONEY_OUT_OF_RANGE');
    expect(codeOf(() => parseMoney('99999999999999999999999', 'JPY'))).toBe('MONEY_OUT_OF_RANGE');
  });

  it('rejects an unknown currency', () => {
    expect(codeOf(() => parseMoney('1.00', 'ABC'))).toBe('CURRENCY_UNKNOWN');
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
    expect(formatMoney(money(MONEY_MAX_ABS, 'GBP'))).toBe('99999999999.99');
  });
});

describe('round trip properties', () => {
  const codes = currencyCodes();
  const anyCurrency = fc.constantFrom(...codes);
  const anyAmount = fc.integer({ min: -MONEY_MAX_ABS, max: MONEY_MAX_ABS });

  it('parse(format(m)) == m for every currency and amount', () => {
    fc.assert(
      fc.property(anyAmount, anyCurrency, (amount, currency) => {
        const m = money(amount, currency);
        expect(parseMoney(formatMoney(m), currency)).toEqual(m);
      }),
      { numRuns: 1000 },
    );
  });

  it('format(parse(s)) == s for canonical strings', () => {
    const canonical = fc
      .tuple(
        fc.boolean(),
        fc.bigInt({ min: 0n, max: BigInt(MONEY_MAX_ABS) }),
        fc.constantFrom('JPY', 'GBP', 'KWD', 'CLF'),
      )
      .map(([negative, magnitude, currency]) => {
        const m = money(Number(negative ? -magnitude : magnitude), currency);
        return [formatMoney(m), currency] as const;
      });
    fc.assert(
      fc.property(canonical, ([text, currency]) => {
        expect(formatMoney(parseMoney(text, currency))).toBe(text);
      }),
    );
  });
});
