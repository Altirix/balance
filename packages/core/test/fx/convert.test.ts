import { describe, expect, it } from 'vitest';
import {
  allocateBaseLines,
  convertExpenseLines,
  convertMinor,
  convertMinorExact,
  FxError,
  MoneyError,
} from '../../src/index';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof FxError || error instanceof MoneyError) return error.code;
    throw error;
  }
  return undefined;
}

describe('convertMinor: hand-checked values across exponents (section 4.3)', () => {
  it.each<[string, number, string, string, string, number]>([
    // name, amount, rate, from, to, expected
    ['4.4 EUR to GBP (2 to 2)', 10000, '0.8571', 'EUR', 'GBP', 8571],
    ['4.5 provisional rate', 10000, '0.86', 'EUR', 'GBP', 8600],
    ['4.6 JPY to GBP (0 to 2): 2532.52', 4800, '0.005276084949', 'JPY', 'GBP', 2533],
    ['USD to JPY (2 to 0): 12.34 x 151.37 = 1867.9058', 1234, '151.37', 'USD', 'JPY', 1868],
    ['JPY to KWD (0 to 3): 1000 x 0.002 = 2.000', 1000, '0.002', 'JPY', 'KWD', 2000],
    ['KWD to USD (3 to 2): 1.234 x 3.2551 = 4.0167934', 1234, '3.2551', 'KWD', 'USD', 402],
    ['KWD to JPY (3 to 0): 0.001 x 495.5 = 0.4955', 1, '495.5', 'KWD', 'JPY', 0],
    ['KWD to JPY (3 to 0): 0.002 x 495.5 = 0.991', 2, '495.5', 'KWD', 'JPY', 1],
    ['CLF to CLP (4 to 0): 1.2345 x 39000 = 48145.5', 12345, '39000', 'CLF', 'CLP', 48146],
    ['tiny amount rounds to 0', 1, '0.0001', 'USD', 'EUR', 0],
    ['half away from zero: 2.5 gives 3', 5, '0.5', 'EUR', 'GBP', 3],
    ['half away from zero: 0.5 gives 1', 1, '0.005', 'JPY', 'USD', 1],
    ['refund mirrors: -2.5 gives -3', -5, '0.5', 'EUR', 'GBP', -3],
    ['refund mirrors JPY to GBP', -4800, '0.005276084949', 'JPY', 'GBP', -2533],
    ['refund mirrors CLF to CLP', -12345, '39000', 'CLF', 'CLP', -48146],
    ['zero gives zero', 0, '1.2345', 'EUR', 'JPY', 0],
    ['rate 1 keeps the amount', 123456, '1', 'EUR', 'EUR', 123456],
    ['rate 1 between exponents', 123, '1', 'JPY', 'KWD', 123000],
  ])('%s', (_name, amount, rate, from, to, expected) => {
    expect(convertMinor(amount, rate, from, to)).toBe(expected);
  });

  it('never returns negative zero', () => {
    expect(Object.is(convertMinor(-1, '0.0001', 'USD', 'EUR'), 0)).toBe(true);
  });

  it('converts with an exact ratio: 1 / 0.8571 from GBP to EUR', () => {
    // 8571 pence x 10000 / 8571 = 10000 cents exactly.
    expect(convertMinorExact(8571, 10000n, 8571n, 'GBP', 'EUR')).toBe(10000);
  });

  it.each<[string, () => unknown, string]>([
    [
      'a result over the money range',
      () => convertMinor(9_999_999_999_999, '9999999999', 'EUR', 'GBP'),
      'CONVERSION_OUT_OF_RANGE',
    ],
    [
      'a result over the range from the exponent shift',
      () => convertMinor(9_999_999_999_999, '1', 'JPY', 'KWD'),
      'CONVERSION_OUT_OF_RANGE',
    ],
    ['a bad rate', () => convertMinor(100, '0', 'EUR', 'GBP'), 'RATE_INVALID'],
    ['a zero ratio', () => convertMinorExact(100, 0n, 1n, 'EUR', 'GBP'), 'RATE_INVALID'],
    ['an unknown currency', () => convertMinor(100, '1', 'EUR', 'XXX'), 'CURRENCY_UNKNOWN'],
    ['a fractional amount', () => convertMinor(1.5, '1', 'EUR', 'GBP'), 'MONEY_NOT_INTEGER'],
  ])('rejects %s', (_name, fn, code) => {
    expect(codeOf(fn)).toBe(code);
  });
});

const ABC = ['A', 'B', 'C'];

function lines(amounts: readonly number[], ids: readonly string[] = ABC) {
  return amounts.map((amount, i) => ({ member_id: ids[i] as string, amount }));
}

function bases(out: readonly { base_amount: number }[]): number[] {
  return out.map((l) => l.base_amount);
}

describe('convertExpenseLines: convert once, then allocate (sections 4.3 to 4.5)', () => {
  it('4.4 worked example: EUR 100.00 equal split in a GBP group', () => {
    const out = convertExpenseLines({
      amount: 10000,
      currency: 'EUR',
      baseCurrency: 'GBP',
      rate: '0.8571',
      payers: lines([10000], ['A']),
      shares: lines([3334, 3333, 3333]),
    });
    expect(out.base_amount).toBe(8571);
    expect(bases(out.shares)).toEqual([2857, 2857, 2857]);
    expect(bases(out.payers)).toEqual([8571]);
    expect(out.shares[0]).toEqual({ member_id: 'A', amount: 3334, base_amount: 2857 });
  });

  it('4.4: converting each share alone would give 8572, one penny too much', () => {
    const each = [3334, 3333, 3333].map((a) => convertMinor(a, '0.8571', 'EUR', 'GBP'));
    expect(each).toEqual([2858, 2857, 2857]);
  });

  it('4.5 provisional rate 0.86: 8600 as 2867, 2867, 2866', () => {
    const out = convertExpenseLines({
      amount: 10000,
      currency: 'EUR',
      baseCurrency: 'GBP',
      rate: '0.86',
      payers: lines([10000], ['A']),
      shares: lines([3334, 3333, 3333]),
    });
    expect(out.base_amount).toBe(8600);
    expect(bases(out.shares)).toEqual([2867, 2867, 2866]);
  });

  it('4.6 JPY 4800 with two payers: 2533 as 1267 and 1266, the tie to the lower ID', () => {
    const out = convertExpenseLines({
      amount: 4800,
      currency: 'JPY',
      baseCurrency: 'GBP',
      rate: '0.005276084949',
      payers: lines([2400, 2400], ['B', 'A']),
      shares: lines([1600, 1600, 1600]),
    });
    expect(out.base_amount).toBe(2533);
    expect(bases(out.payers)).toEqual([1266, 1267]);
    expect(bases(out.shares)).toEqual([845, 844, 844]);
  });

  it('a refund mirrors the expense exactly (D31)', () => {
    const input = {
      currency: 'EUR',
      baseCurrency: 'GBP',
      rate: '0.8571',
      payers: lines([10000], ['A']),
      shares: lines([3334, 3333, 3333]),
    };
    const out = convertExpenseLines({ ...input, amount: 10000 });
    const refund = convertExpenseLines({
      ...input,
      amount: -10000,
      payers: lines([-10000], ['A']),
      shares: lines([-3334, -3333, -3333]),
    });
    expect(refund.base_amount).toBe(-out.base_amount);
    expect(bases(refund.shares)).toEqual(bases(out.shares).map((b) => -b));
    expect(bases(refund.payers)).toEqual(bases(out.payers).map((b) => -b));
  });

  it('a zero line stays zero and an item split is ordinary share lines', () => {
    // Item split shares of a receipt (D assigned nothing). Remainders 505, 1970, 4140 of 6315.
    const out = convertExpenseLines({
      amount: 6315,
      currency: 'USD',
      baseCurrency: 'JPY',
      rate: '151.37',
      payers: lines([6315], ['A']),
      shares: lines([2050, 2465, 1800, 0], ['A', 'B', 'C', 'D']),
    });
    // 63.15 x 151.37 = 9559.0155 gives 9559.
    expect(out.base_amount).toBe(9559);
    expect(bases(out.shares)).toEqual([3103, 3731, 2725, 0]);
  });

  it('same currency needs rate 1 and keeps every amount', () => {
    const out = convertExpenseLines({
      amount: 1001,
      currency: 'EUR',
      baseCurrency: 'EUR',
      rate: '1.000',
      payers: lines([1001], ['A']),
      shares: lines([500, 501], ['A', 'B']),
    });
    expect(out.base_amount).toBe(1001);
    expect(bases(out.shares)).toEqual([500, 501]);
    expect(
      codeOf(() =>
        convertExpenseLines({
          amount: 1001,
          currency: 'EUR',
          baseCurrency: 'EUR',
          rate: '0.9',
          payers: lines([1001], ['A']),
          shares: lines([1001], ['A']),
        }),
      ),
    ).toBe('RATE_INVALID');
  });

  it.each<[string, number, number[], string]>([
    ['lines that do not sum to the amount', 100, [50, 49], 'LINES_INVALID'],
    ['a line with the wrong sign', 100, [101, -1], 'LINES_INVALID'],
    ['an amount of 0', 0, [0, 0], 'LINES_INVALID'],
  ])('allocateBaseLines rejects %s', (_name, amount, amounts, code) => {
    expect(codeOf(() => allocateBaseLines(amount, 90, lines(amounts)))).toBe(code);
  });
});
