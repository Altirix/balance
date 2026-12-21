import { MAX_MINOR_AMOUNT } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  assertMoney,
  money,
  moneyFromBigInt,
  negate,
  sum,
  type Money,
} from '../../src/index';
import { codeOfFor } from '../support/errors';

const codeOf = codeOfFor(MoneyError);

const amount = fc.integer({ min: -MAX_MINOR_AMOUNT, max: MAX_MINOR_AMOUNT });

describe('money()', () => {
  it('creates a frozen value', () => {
    const m = money(1234, 'EUR');
    expect(m).toEqual({ amount: 1234, currency: 'EUR' });
    expect(Object.isFrozen(m)).toBe(true);
  });

  it('accepts the range limits', () => {
    expect(money(MAX_MINOR_AMOUNT, 'USD').amount).toBe(MAX_MINOR_AMOUNT);
    expect(money(-MAX_MINOR_AMOUNT, 'USD').amount).toBe(-MAX_MINOR_AMOUNT);
  });

  it('normalizes negative zero', () => {
    expect(Object.is(money(-0, 'USD').amount, 0)).toBe(true);
  });

  it.each([0.5, 1.0000001, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects %d with MONEY_NOT_INTEGER',
    (value) => {
      expect(codeOf(() => money(value, 'USD'))).toBe('MONEY_NOT_INTEGER');
    },
  );

  it.each([MAX_MINOR_AMOUNT + 1, -MAX_MINOR_AMOUNT - 1, Number.MAX_SAFE_INTEGER])(
    'rejects %d with MONEY_OUT_OF_RANGE',
    (value) => {
      expect(codeOf(() => money(value, 'USD'))).toBe('MONEY_OUT_OF_RANGE');
    },
  );

  it('rejects an unknown currency', () => {
    expect(codeOf(() => money(1, 'ABC'))).toBe('CURRENCY_UNKNOWN');
  });

  it('moneyFromBigInt checks range before conversion', () => {
    expect(moneyFromBigInt(-5n, 'JPY')).toEqual({ amount: -5, currency: 'JPY' });
    expect(codeOf(() => moneyFromBigInt(10n ** 30n, 'JPY'))).toBe('MONEY_OUT_OF_RANGE');
    expect(codeOf(() => moneyFromBigInt(-(10n ** 30n), 'JPY'))).toBe('MONEY_OUT_OF_RANGE');
    expect(moneyFromBigInt(BigInt(MAX_MINOR_AMOUNT), 'JPY').amount).toBe(MAX_MINOR_AMOUNT);
    expect(moneyFromBigInt(-BigInt(MAX_MINOR_AMOUNT), 'JPY').amount).toBe(-MAX_MINOR_AMOUNT);
    expect(codeOf(() => moneyFromBigInt(-BigInt(MAX_MINOR_AMOUNT) - 1n, 'JPY'))).toBe(
      'MONEY_OUT_OF_RANGE',
    );
  });
});

describe('negate and assertMoney', () => {
  it('negates without negative zero', () => {
    expect(negate(money(1250, 'GBP'))).toEqual(money(-1250, 'GBP'));
    expect(Object.is(negate(money(0, 'GBP')).amount, 0)).toBe(true);
  });

  it('validates hand-made values', () => {
    expect(codeOf(() => assertMoney({ amount: 0, currency: 'ZZZ' }))).toBe('CURRENCY_UNKNOWN');
  });
});

describe('sum()', () => {
  it('gives zero for an empty list', () => {
    expect(sum([], 'EUR')).toEqual(money(0, 'EUR'));
  });

  it('sums a list', () => {
    expect(sum([money(1, 'EUR'), money(2, 'EUR'), money(-4, 'EUR')], 'EUR')).toEqual(
      money(-1, 'EUR'),
    );
  });

  it('enforces one currency', () => {
    expect(codeOf(() => sum([money(1, 'EUR'), money(1, 'USD')], 'EUR'))).toBe('CURRENCY_MISMATCH');
    expect(codeOf(() => sum([money(1, 'USD')], 'EUR'))).toBe('CURRENCY_MISMATCH');
    expect(codeOf(() => sum([], 'ZZZ'))).toBe('CURRENCY_UNKNOWN');
  });

  it('allows intermediate sums out of range if the result is in range', () => {
    const max = money(MAX_MINOR_AMOUNT, 'EUR');
    expect(sum([max, max, negate(max)], 'EUR')).toEqual(max);
    expect(codeOf(() => sum([max, max], 'EUR'))).toBe('MONEY_OUT_OF_RANGE');
  });

  it('property: equals the bigint sum', () => {
    fc.assert(
      fc.property(fc.array(amount, { maxLength: 30 }), (values) => {
        const exact = values.reduce((acc, v) => acc + BigInt(v), 0n);
        const items = values.map((v) => money(v, 'USD'));
        const outside = exact > BigInt(MAX_MINOR_AMOUNT) || exact < -BigInt(MAX_MINOR_AMOUNT);
        expect(codeOf(() => sum(items, 'USD')) ?? sum(items, 'USD').amount).toBe(
          outside ? 'MONEY_OUT_OF_RANGE' : Number(exact),
        );
      }),
    );
  });
});

describe('operands are checked, not only results', () => {
  // A half unit is not money, though two of them add up to a valid 1.
  const half = { amount: 0.5, currency: 'GBP' } as Money;

  it('sum refuses a bad currency for an empty list, and a bad item', () => {
    expect(codeOf(() => sum([], 'gbp'))).toBe(codeOf(() => money(0, 'gbp')));
    expect(codeOf(() => sum([half, half], 'GBP'))).toBe(codeOf(() => money(0.5, 'GBP')));
  });
});
