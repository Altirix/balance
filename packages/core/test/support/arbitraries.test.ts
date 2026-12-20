import { MAX_MINOR_AMOUNT } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate, currencyExponent, isCurrencyCode } from '../../src/index';
import {
  PERCENT_TOTAL_BP,
  WEIGHT_MAX,
  activePeriods,
  amountMinor,
  balanceVector,
  calendarDate,
  currencyCode,
  expenseLike,
  memberIds,
  moneyArb,
  moneyIn,
  negativeAmount,
  nonZeroAmount,
  percentBasisPoints,
  percentSplit,
  positiveAmount,
  roster,
  shuffledMemberIds,
  weightedMembers,
  weights,
  zeroSumBalances,
  type ActivePeriod,
} from './arbitraries';
import { fcParams } from './fc-config';
import { expectSumsTo, expectZeroSum, sumOf } from './properties';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertAll<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => void): void {
  fc.assert(
    fc.property(arb, (value) => {
      predicate(value);
    }),
    fcParams(),
  );
}

function sample<T>(arb: fc.Arbitrary<T>, runs = 2000): T[] {
  return fc.sample(arb, { numRuns: runs, seed: 42 });
}

describe('currency and amounts', () => {
  it('currencyCode is always a known code', () => {
    assertAll(currencyCode, (code) => {
      expect(isCurrencyCode(code)).toBe(true);
    });
  });

  it('currencyCode hits exponents 0, 2 and 3', () => {
    const exponents = new Set(sample(currencyCode).map(currencyExponent));
    expect(exponents).toContain(0);
    expect(exponents).toContain(2);
    expect(exponents).toContain(3);
  });

  it('amountMinor is a safe integer inside the limit', () => {
    assertAll(amountMinor, (amount) => {
      expect(Number.isSafeInteger(amount)).toBe(true);
      expect(Math.abs(amount)).toBeLessThanOrEqual(MAX_MINOR_AMOUNT);
      expect(Object.is(amount, -0)).toBe(false);
    });
  });

  it('amountMinor covers both signs, zero and the limit', () => {
    const values = sample(amountMinor);
    expect(values.some((v) => v < 0)).toBe(true);
    expect(values.some((v) => v > 0)).toBe(true);
    expect(values).toContain(0);
    expect(values.some((v) => Math.abs(v) === MAX_MINOR_AMOUNT)).toBe(true);
  });

  it('signed amount variants have the right sign', () => {
    assertAll(positiveAmount, (a) => {
      expect(a).toBeGreaterThan(0);
    });
    assertAll(negativeAmount, (a) => {
      expect(a).toBeLessThan(0);
    });
    assertAll(nonZeroAmount, (a) => {
      expect(a).not.toBe(0);
    });
  });

  it('moneyArb makes valid frozen Money', () => {
    assertAll(moneyArb, (m) => {
      expect(isCurrencyCode(m.currency)).toBe(true);
      expect(Number.isSafeInteger(m.amount)).toBe(true);
      expect(Math.abs(m.amount)).toBeLessThanOrEqual(MAX_MINOR_AMOUNT);
      expect(Object.isFrozen(m)).toBe(true);
    });
  });

  it('moneyIn keeps the currency', () => {
    assertAll(moneyIn('KWD'), (m) => {
      expect(m.currency).toBe('KWD');
    });
  });
});

describe('member IDs', () => {
  it('memberIds are unique, non-empty and 1 to 25 long', () => {
    assertAll(memberIds(), (ids) => {
      expect(ids.length).toBeGreaterThanOrEqual(1);
      expect(ids.length).toBeLessThanOrEqual(25);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id.length).toBeGreaterThan(0);
    });
  });

  it('memberIds honours custom bounds', () => {
    assertAll(memberIds(3, 4), (ids) => {
      expect(ids.length).toBeGreaterThanOrEqual(3);
      expect(ids.length).toBeLessThanOrEqual(4);
    });
  });

  it('shuffledMemberIds are unique and not always sorted', () => {
    assertAll(shuffledMemberIds, (ids) => {
      expect(new Set(ids).size).toBe(ids.length);
    });
    const unsorted = sample(shuffledMemberIds, 500).some((ids) => {
      const sorted = [...ids].sort();
      return ids.some((id, i) => id !== sorted[i]);
    });
    expect(unsorted).toBe(true);
  });
});

describe('weights and percents', () => {
  it('weights have the right length, range and a positive sum', () => {
    assertAll(
      fc.integer({ min: 1, max: 25 }).chain((n) => fc.tuple(fc.constant(n), weights(n))),
      ([n, ws]) => {
        expect(ws).toHaveLength(n);
        for (const w of ws) {
          expect(Number.isSafeInteger(w)).toBe(true);
          expect(w).toBeGreaterThanOrEqual(0);
          expect(w).toBeLessThanOrEqual(WEIGHT_MAX);
        }
        expect(sumOf(ws)).toBeGreaterThan(0n);
      },
    );
  });

  it('weights include zeros', () => {
    const arb = fc.integer({ min: 2, max: 25 }).chain(weights);
    expect(sample(arb, 500).some((ws) => ws.includes(0))).toBe(true);
  });

  it('weightedMembers are accepted by allocate()', () => {
    assertAll(fc.tuple(weightedMembers, amountMinor), ([{ ids, weights: ws }, total]) => {
      expect(ids).toHaveLength(ws.length);
      expectSumsTo(allocate(total, ids, ws), total);
    });
  });

  it('percent lists sum to exactly 10000 with each value 0 to 10000', () => {
    assertAll(fc.integer({ min: 1, max: 25 }).chain(percentBasisPoints), (ps) => {
      expectSumsTo(ps, PERCENT_TOTAL_BP);
      for (const p of ps) {
        expect(Number.isInteger(p)).toBe(true);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(PERCENT_TOTAL_BP);
      }
    });
  });

  it('percentSplit pairs unique ids with percents that sum to 10000', () => {
    assertAll(percentSplit, ({ ids, weights: ps }) => {
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toHaveLength(ps.length);
      expectSumsTo(ps, PERCENT_TOTAL_BP);
    });
  });
});

function expectValidPeriods(periods: readonly ActivePeriod[]): void {
  expect(periods.length).toBeGreaterThanOrEqual(1);
  periods.forEach((period, i) => {
    expect(period.join).toMatch(ISO_DATE);
    if (period.leave !== null) {
      expect(period.leave).toMatch(ISO_DATE);
      expect(period.join <= period.leave).toBe(true);
    } else {
      expect(i).toBe(periods.length - 1);
    }
    const previous = periods[i - 1];
    if (previous !== undefined) {
      // Inclusive dates: the next period starts after the previous leave date.
      expect((previous.leave as string) < period.join).toBe(true);
    }
  });
}

describe('roster', () => {
  it('activePeriods have join <= leave and do not overlap', () => {
    assertAll(activePeriods, expectValidPeriods);
  });

  it('roster has unique members with valid periods', () => {
    assertAll(roster, (entries) => {
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries.length).toBeLessThanOrEqual(25);
      expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
      for (const entry of entries) expectValidPeriods(entry.periods);
    });
  });

  it('roster produces open and closed periods', () => {
    const periods = sample(roster, 300).flatMap((r) => r.flatMap((e) => e.periods));
    expect(periods.some((p) => p.leave === null)).toBe(true);
    expect(periods.some((p) => p.leave === p.join)).toBe(true);
    expect(periods.filter((p) => p.leave !== null && p.leave > p.join)).not.toEqual([]);
  });

  it('calendarDate gives real dates', () => {
    assertAll(calendarDate, (d) => {
      expect(d).toMatch(ISO_DATE);
      expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    });
  });
});

describe('balances', () => {
  it('balanceVector sums to 0 and stays inside the money limit', () => {
    assertAll(
      fc.integer({ min: 1, max: 25 }).chain((n) => fc.tuple(fc.constant(n), balanceVector(n))),
      ([n, v]) => {
        expect(v).toHaveLength(n);
        expectZeroSum(v);
        for (const b of v) {
          expect(Number.isSafeInteger(b)).toBe(true);
          expect(Math.abs(b)).toBeLessThanOrEqual(MAX_MINOR_AMOUNT);
          expect(Object.is(b, -0)).toBe(false);
        }
      },
    );
  });

  it('zeroSumBalances have unique ids and sum to 0', () => {
    assertAll(zeroSumBalances, (entries) => {
      expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
      expectZeroSum(entries.map((e) => e.balance));
    });
  });

  it('zeroSumBalances include non-trivial vectors', () => {
    const entries = sample(zeroSumBalances, 300);
    expect(entries.some((e) => e.some((x) => x.balance !== 0))).toBe(true);
  });
});

describe('expenseLike', () => {
  it('has a non-zero total, payers and shares that sum to it, with matching signs', () => {
    assertAll(expenseLike, ({ total, payers, shares }) => {
      expect(total.amount).not.toBe(0);
      expect(isCurrencyCode(total.currency)).toBe(true);
      const sign = Math.sign(total.amount);
      for (const side of [payers, shares]) {
        expect(side.length).toBeGreaterThanOrEqual(1);
        expect(new Set(side.map((l) => l.id)).size).toBe(side.length);
        expectSumsTo(
          side.map((l) => l.amount),
          total.amount,
        );
        for (const line of side) {
          expect(Math.abs(line.amount)).toBeLessThanOrEqual(MAX_MINOR_AMOUNT);
          expect([0, sign]).toContain(Math.sign(line.amount));
          expect(Object.is(line.amount, -0)).toBe(false);
        }
      }
      expect(shares.some((l) => l.amount !== 0)).toBe(true);
    });
  });

  it('produces refunds and payers that are not participants', () => {
    const values = sample(expenseLike, 500);
    expect(values.some((e) => e.total.amount < 0)).toBe(true);
    expect(values.some((e) => e.payers.some((p) => !e.shares.some((s) => s.id === p.id)))).toBe(
      true,
    );
  });
});
