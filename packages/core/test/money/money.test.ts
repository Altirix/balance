import { MAX_MINOR_AMOUNT } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  add,
  compare,
  equals,
  isZero,
  money,
  moneyFromBigInt,
  negate,
  subtract,
  sum,
  zero,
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

describe('arithmetic', () => {
  const a = money(1250, 'GBP');
  const b = money(-300, 'GBP');
  const usd = money(1, 'USD');

  it('adds and subtracts', () => {
    expect(add(a, b)).toEqual(money(950, 'GBP'));
    expect(subtract(a, b)).toEqual(money(1550, 'GBP'));
  });

  it('negates without negative zero', () => {
    expect(negate(a)).toEqual(money(-1250, 'GBP'));
    expect(Object.is(negate(zero('GBP')).amount, 0)).toBe(true);
  });

  it('rejects mixed currencies', () => {
    expect(codeOf(() => add(a, usd))).toBe('CURRENCY_MISMATCH');
    expect(codeOf(() => subtract(a, usd))).toBe('CURRENCY_MISMATCH');
    expect(codeOf(() => compare(a, usd))).toBe('CURRENCY_MISMATCH');
  });

  it('rejects results out of range', () => {
    const max = money(MAX_MINOR_AMOUNT, 'EUR');
    expect(codeOf(() => add(max, money(1, 'EUR')))).toBe('MONEY_OUT_OF_RANGE');
    expect(codeOf(() => subtract(negate(max), money(1, 'EUR')))).toBe('MONEY_OUT_OF_RANGE');
  });

  it('validates hand-made values', () => {
    const bad = { amount: 1.5, currency: 'GBP' } as Money;
    expect(codeOf(() => add(bad, a))).toBe('MONEY_NOT_INTEGER');
    expect(codeOf(() => isZero({ amount: 0, currency: 'ZZZ' }))).toBe('CURRENCY_UNKNOWN');
  });

  it('compares', () => {
    expect(compare(a, b)).toBe(1);
    expect(compare(b, a)).toBe(-1);
    expect(compare(a, money(1250, 'GBP'))).toBe(0);
  });

  it('equals never throws on mismatch', () => {
    expect(equals(a, money(1250, 'GBP'))).toBe(true);
    expect(equals(a, money(1250, 'EUR'))).toBe(false);
    expect(equals(a, b)).toBe(false);
  });

  it('isZero', () => {
    expect(isZero(zero('JPY'))).toBe(true);
    expect(isZero(a)).toBe(false);
  });

  it('property: add then subtract is identity, negate is an involution', () => {
    fc.assert(
      fc.property(amount, amount, (x, y) => {
        const mx = money(x, 'KWD');
        const my = money(y, 'KWD');
        const total = x + y;
        if (Math.abs(total) > MAX_MINOR_AMOUNT) return;
        expect(subtract(add(mx, my), my)).toEqual(mx);
        expect(negate(negate(mx))).toEqual(mx);
        expect(compare(mx, my) + compare(my, mx)).toBe(0);
      }),
    );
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
  const one = money(1, 'GBP');

  it('add, subtract and compare refuse an amount that is not a whole minor unit', () => {
    expect(codeOf(() => add(half, half))).toBe(codeOf(() => money(0.5, 'GBP')));
    expect(codeOf(() => subtract(half, half))).toBe(codeOf(() => money(0.5, 'GBP')));
    expect(codeOf(() => compare(one, half))).toBe(codeOf(() => money(0.5, 'GBP')));
    expect(codeOf(() => compare(half, one))).toBe(codeOf(() => money(0.5, 'GBP')));
  });

  it('sum refuses a bad currency for an empty list, and a bad item', () => {
    expect(codeOf(() => sum([], 'gbp'))).toBe(codeOf(() => money(0, 'gbp')));
    expect(codeOf(() => sum([half, half], 'GBP'))).toBe(codeOf(() => money(0.5, 'GBP')));
  });
});
