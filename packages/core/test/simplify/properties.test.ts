import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyTransfers,
  exactTransfers,
  greedyTransfers,
  simplifyDebts,
  type Balances,
  type Transfer,
} from '../../src/index';
import { shuffled, zeroSumBalances, type BalanceEntry } from '../support/arbitraries';
import {
  balanceMap,
  bruteForceMaxZeroSumGroups,
  groupedZeroSumBalances,
  smallZeroSumBalances,
} from '../support/balances';
import { fcParams } from '../support/fc-config';

/** Exact runs a 2^n DP, so property inputs for it stay at 14 members or fewer. */
const EXACT_PROPERTY_MAX = 14;

const exactInputs: fc.Arbitrary<BalanceEntry[]> = fc.oneof(
  smallZeroSumBalances(EXACT_PROPERTY_MAX),
  groupedZeroSumBalances(EXACT_PROPERTY_MAX),
  zeroSumBalances.filter((e) => e.length <= EXACT_PROPERTY_MAX),
);

/** Any input for `simplifyDebts`; above 14 members it uses `maxExactMembers` 14 to stay fast. */
const anyInputs: fc.Arbitrary<BalanceEntry[]> = fc.oneof(
  exactInputs,
  zeroSumBalances,
  groupedZeroSumBalances(25),
);

function nonZero(entries: readonly BalanceEntry[]): number {
  return entries.filter((e) => e.balance !== 0).length;
}

function simplify(b: Balances): Transfer[] {
  return simplifyDebts(b, { maxExactMembers: EXACT_PROPERTY_MAX });
}

function checkTransfers(entries: readonly BalanceEntry[], transfers: readonly Transfer[]): void {
  const b = balanceMap(entries);
  // P15: transfers settle every balance to 0.
  for (const value of applyTransfers(b, transfers).values()) expect(value).toBe(0);
  // P16: at most n - 1 transfers.
  expect(transfers.length).toBeLessThanOrEqual(Math.max(0, nonZero(entries) - 1));
  for (const t of transfers) {
    // P19: positive amounts, no self transfers, only non-zero members.
    expect(Number.isSafeInteger(t.amount) && t.amount > 0).toBe(true);
    expect(t.from).not.toBe(t.to);
    expect(b.get(t.from)).toBeLessThan(0);
    expect(b.get(t.to)).toBeGreaterThan(0);
  }
  // R4: sorted by from, then to, and no pair twice.
  const keys = transfers.map((t) => [t.from, t.to]);
  const sorted = [...keys].sort(
    (x, y) => cmp(x[0] as string, y[0] as string) || cmp(x[1] as string, y[1] as string),
  );
  expect(keys).toEqual(sorted);
  expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(keys.length);
}

/** Code point order (G5). */
function cmp(a: string, b: string): number {
  const x = Array.from(a, (c) => c.codePointAt(0) as number);
  const y = Array.from(b, (c) => c.codePointAt(0) as number);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  }
  return x.length - y.length;
}

describe('simplification properties (section 9)', () => {
  it('P15, P16, P19, R4: greedy transfers settle all balances', () => {
    fc.assert(
      fc.property(anyInputs, (entries) => {
        checkTransfers(entries, greedyTransfers(balanceMap(entries)));
      }),
      fcParams(),
    );
  });

  it('P15, P16, P19, R4: exact transfers settle all balances', () => {
    fc.assert(
      fc.property(exactInputs, (entries) => {
        checkTransfers(entries, exactTransfers(balanceMap(entries)));
      }),
      fcParams(),
    );
  });

  it('P15, P16, P19, R4: simplifyDebts settles all balances', () => {
    fc.assert(
      fc.property(anyInputs, (entries) => {
        checkTransfers(entries, simplify(balanceMap(entries)));
      }),
      fcParams(),
    );
  });

  it('P17: exact count <= greedy count', () => {
    fc.assert(
      fc.property(exactInputs, (entries) => {
        const b = balanceMap(entries);
        expect(exactTransfers(b).length).toBeLessThanOrEqual(greedyTransfers(b).length);
      }),
      fcParams(),
    );
  });

  it('P18: exact count = n - k, with k from the brute-force set partition reference (n <= 8)', () => {
    const inputs = fc.oneof(smallZeroSumBalances(8), groupedZeroSumBalances(8));
    fc.assert(
      fc.property(inputs, (entries) => {
        const values = entries.map((e) => e.balance).filter((v) => v !== 0);
        const k = bruteForceMaxZeroSumGroups(values);
        expect(exactTransfers(balanceMap(entries))).toHaveLength(values.length - k);
      }),
      fcParams(),
    );
  });

  it('P20: identical output for any input order', () => {
    fc.assert(
      fc.property(
        anyInputs.chain((entries) => fc.tuple(fc.constant(entries), shuffled(entries))),
        ([entries, permuted]) => {
          const a = balanceMap(entries);
          const b = balanceMap(permuted);
          expect(simplify(b)).toEqual(simplify(a));
          expect(greedyTransfers(b)).toEqual(greedyTransfers(a));
          if (nonZero(entries) <= EXACT_PROPERTY_MAX) {
            expect(exactTransfers(b)).toEqual(exactTransfers(a));
          }
        },
      ),
      fcParams(),
    );
  });

  it('generators reach the interesting cases: exact beats greedy, k > 1, n up to 14', () => {
    const samples = fc.sample(exactInputs, { numRuns: 500, seed: 7 });
    let better = 0;
    let multi = 0;
    let largest = 0;
    for (const entries of samples) {
      const b = balanceMap(entries);
      const exact = exactTransfers(b).length;
      if (exact < greedyTransfers(b).length) better += 1;
      if (exact < nonZero(entries) - 1) multi += 1;
      largest = Math.max(largest, nonZero(entries));
    }
    expect(better).toBeGreaterThan(5);
    expect(multi).toBeGreaterThan(50);
    expect(largest).toBeGreaterThanOrEqual(10);
  });

  it('simplifyDebts does not change its input', () => {
    fc.assert(
      fc.property(anyInputs, (entries) => {
        const b = balanceMap(entries);
        const before = [...b];
        simplify(b);
        expect([...b]).toEqual(before);
      }),
      fcParams(),
    );
  });
});
