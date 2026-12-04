import { describe, expect, it } from 'vitest';
import {
  chooseRate,
  FX_LOOKBACK_DAYS,
  FxError,
  lockRate,
  MoneyError,
  type RateTable,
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

/** Rates for 1 EUR. 2027-03-12 is a Friday; 13 and 14 are the weekend. */
const TABLE: RateTable = {
  pivot: 'EUR',
  days: {
    '2027-03-12': { GBP: '0.8571', JPY: '162.45', USD: '1.085' },
    '2027-03-15': { GBP: '0.86', JPY: '163', USD: '1.09' },
    '2027-03-16': { USD: '1.1' },
  },
};

function lock(expenseDate: string, from: string, to: string, lookBackDays?: number) {
  return lockRate({
    table: TABLE,
    expenseDate,
    from,
    to,
    ...(lookBackDays === undefined ? {} : { lookBackDays }),
  });
}

describe('lockRate (D11, D12, section 4.6)', () => {
  it.each<[string, string, string, string, string, string]>([
    ['published day, pivot to base', '2027-03-12', 'EUR', 'GBP', '0.8571', '2027-03-12'],
    ['inversion to the pivot', '2027-03-12', 'GBP', 'EUR', '1.166725003', '2027-03-12'],
    ['cross rate', '2027-03-12', 'JPY', 'GBP', '0.005276084949', '2027-03-12'],
    ['Saturday uses Friday', '2027-03-13', 'EUR', 'GBP', '0.8571', '2027-03-12'],
    ['Sunday uses Friday, not Monday', '2027-03-14', 'GBP', 'EUR', '1.166725003', '2027-03-12'],
    ['Monday uses Monday', '2027-03-15', 'EUR', 'GBP', '0.86', '2027-03-15'],
    [
      'a day with only one side looks back',
      '2027-03-16',
      'GBP',
      'EUR',
      '1.162790698',
      '2027-03-15',
    ],
    ['a day with both sides', '2027-03-16', 'USD', 'EUR', '0.9090909091', '2027-03-16'],
    ['the last day of the window', '2027-03-22', 'JPY', 'EUR', '0.006134969325', '2027-03-15'],
  ])('%s', (_name, date, from, to, rate, rateDate) => {
    expect(lock(date, from, to)).toEqual({ status: 'locked', rate, source: 'provider', rateDate });
  });

  it('same currency is "1" on the expense date and needs no table', () => {
    expect(lock('2027-01-01', 'KWD', 'KWD')).toEqual({
      status: 'locked',
      rate: '1',
      source: 'provider',
      rateDate: '2027-01-01',
    });
  });

  it('gives a typed missing result outside the window and before any publication', () => {
    expect(FX_LOOKBACK_DAYS).toBe(7);
    expect(lock('2027-03-23', 'GBP', 'EUR')).toEqual({
      status: 'missing',
      reason: 'NO_RATE_IN_WINDOW',
    });
    expect(lock('2027-03-11', 'GBP', 'EUR').status).toBe('missing');
    expect(lock('2027-03-14', 'GBP', 'EUR', 0).status).toBe('missing');
    expect(lock('2027-03-14', 'GBP', 'EUR', 2)).toMatchObject({ rateDate: '2027-03-12' });
    expect(lock('2027-03-14', 'GBP', 'EUR', 1).status).toBe('missing');
    expect(lock('2027-03-12', 'CHF', 'EUR').status).toBe('missing');
  });

  it('works with another pivot than EUR', () => {
    const usd: RateTable = {
      pivot: 'USD',
      days: { '2027-03-12': { EUR: '0.9216', JPY: '149.7' } },
    };
    // 149.7 / 0.9216 = 162.4348958333...
    expect(lockRate({ table: usd, expenseDate: '2027-03-12', from: 'EUR', to: 'JPY' })).toEqual({
      status: 'locked',
      rate: '162.4348958',
      source: 'provider',
      rateDate: '2027-03-12',
    });
  });

  it('reports an absurd cross rate as missing', () => {
    const table: RateTable = {
      pivot: 'EUR',
      days: { '2027-03-12': { JPY: '0.0000000001', KWD: '9000000000' } },
    };
    expect(lockRate({ table, expenseDate: '2027-03-12', from: 'JPY', to: 'KWD' })).toEqual({
      status: 'missing',
      reason: 'RATE_OUT_OF_RANGE',
    });
  });

  it.each<[string, () => unknown, string]>([
    ['an unknown currency', () => lock('2027-03-12', 'XXX', 'EUR'), 'CURRENCY_UNKNOWN'],
    ['a bad date', () => lock('2027-02-30', 'GBP', 'EUR'), 'RATE_DATE_INVALID'],
    ['a date out of range', () => lock('1999-12-31', 'GBP', 'EUR'), 'RATE_DATE_INVALID'],
    ['a window over the limit', () => lock('2027-03-12', 'GBP', 'EUR', 8), 'RATE_DATE_INVALID'],
    ['a negative window', () => lock('2027-03-12', 'GBP', 'EUR', -1), 'RATE_DATE_INVALID'],
    [
      'a bad published value',
      () =>
        lockRate({
          table: { pivot: 'EUR', days: { '2027-03-12': { GBP: '0.8,571' } } },
          expenseDate: '2027-03-12',
          from: 'GBP',
          to: 'EUR',
        }),
      'RATE_TABLE_INVALID',
    ],
  ])('throws for %s', (_name, fn, code) => {
    expect(codeOf(fn)).toBe(code);
  });

  it('ignores inherited keys of the table', () => {
    const days = Object.create({ '2027-03-12': { GBP: '2' } }) as RateTable['days'];
    expect(
      lockRate({ table: { pivot: 'EUR', days }, expenseDate: '2027-03-12', from: 'GBP', to: 'EUR' })
        .status,
    ).toBe('missing');
  });
});

describe('chooseRate: manual, then provider, then provisional (D11, D13)', () => {
  const locked = lock('2027-03-12', 'EUR', 'GBP');
  const missing = lock('2027-03-11', 'EUR', 'GBP');

  it('a manual rate always wins and is normalised', () => {
    expect(chooseRate({ manual: '0.8500', lock: locked })).toEqual({
      status: 'locked',
      rate: '0.85',
      source: 'manual',
      rateDate: null,
    });
  });

  it('the provider lock comes before a provisional rate', () => {
    const provisional = { rate: '0.9', rateDate: '2027-03-01' };
    expect(chooseRate({ lock: locked, provisional })).toBe(locked);
    expect(chooseRate({ lock: missing, provisional })).toEqual({
      status: 'locked',
      rate: '0.9',
      source: 'provisional',
      rateDate: '2027-03-01',
    });
  });

  it('stays missing without a fallback and rejects a bad manual rate', () => {
    expect(chooseRate({ lock: missing, manual: null, provisional: null })).toBe(missing);
    expect(codeOf(() => chooseRate({ manual: '0', lock: locked }))).toBe('RATE_INVALID');
  });
});
