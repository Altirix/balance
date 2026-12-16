import { describe, expect, it } from 'vitest';
import {
  applyTransfers,
  BalanceError,
  EXACT_MEMBER_LIMIT,
  exactTransfers,
  greedyTransfers,
  simplificationMethod,
  simplifyDebts,
  type Balances,
  type Transfer,
} from '../../src/index';
import { balancesOf, bruteForceMaxZeroSumGroups, setPartitions } from '../support/balances';

/** Section 7.5 balances (GBP). */
const EXAMPLE = balancesOf({ A: 4000, B: 6000, C: -4000, D: -3000, E: -3000 });

function settlesAll(balances: Balances, transfers: readonly Transfer[]): void {
  for (const value of applyTransfers(balances, transfers).values()) expect(value).toBe(0);
}

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BalanceError);
    expect((error as BalanceError).code).toBe(code);
    return;
  }
  expect.fail(`expected ${code}`);
}

/** `copies` renamed copies of the section 7.5 example: 5 members and 2 subgroups each. */
function exampleCopies(copies: number): Map<string, number> {
  const out = new Map<string, number>();
  for (let c = 0; c < copies; c += 1) {
    for (const [id, v] of EXAMPLE) out.set(`${String(c).padStart(2, '0')}${id}`, v);
  }
  return out;
}

describe('section 7.5 worked example', () => {
  it('greedy gives the 4 documented transfers, sorted by from then to', () => {
    expect(greedyTransfers(EXAMPLE)).toEqual([
      { from: 'C', to: 'B', amount: 4000 },
      { from: 'D', to: 'A', amount: 3000 },
      { from: 'E', to: 'A', amount: 1000 },
      { from: 'E', to: 'B', amount: 2000 },
    ]);
  });

  it('exact gives the 3 documented transfers ({A, C} and {B, D, E})', () => {
    const expected = [
      { from: 'C', to: 'A', amount: 4000 },
      { from: 'D', to: 'B', amount: 3000 },
      { from: 'E', to: 'B', amount: 3000 },
    ];
    expect(exactTransfers(EXAMPLE)).toEqual(expected);
    expect(simplifyDebts(EXAMPLE)).toEqual(expected);
    expect(simplificationMethod(EXAMPLE)).toBe('exact');
  });

  it('gives the same output for any input order', () => {
    const reversed = new Map([...EXAMPLE].reverse());
    expect(simplifyDebts(reversed)).toEqual(simplifyDebts(EXAMPLE));
    expect(greedyTransfers(reversed)).toEqual(greedyTransfers(EXAMPLE));
  });

  it('maxExactMembers below n switches to greedy', () => {
    expect(simplifyDebts(EXAMPLE, { maxExactMembers: 4 })).toEqual(greedyTransfers(EXAMPLE));
    expect(simplificationMethod(EXAMPLE, { maxExactMembers: 4 })).toBe('greedy');
    expect(simplifyDebts(EXAMPLE, { maxExactMembers: 5 })).toHaveLength(3);
  });
});

describe('section 5.3 end state', () => {
  it('A -5.00, C +5.00 gives A pays C 5.00', () => {
    expect(simplifyDebts(balancesOf({ A: -500, B: 0, C: 500 }))).toEqual([
      { from: 'A', to: 'C', amount: 500 },
    ]);
  });
});

describe('edge cases', () => {
  it('empty and all-zero balances give no transfers', () => {
    for (const fn of [simplifyDebts, greedyTransfers, exactTransfers]) {
      expect(fn(new Map())).toEqual([]);
      expect(fn(balancesOf({ A: 0, B: 0, C: 0 }))).toEqual([]);
    }
    expect(simplificationMethod(balancesOf({ A: 0 }))).toBe('none');
  });

  it('two members give one transfer', () => {
    const b = balancesOf({ B: -1234, A: 1234 });
    expect(simplifyDebts(b)).toEqual([{ from: 'B', to: 'A', amount: 1234 }]);
    expect(greedyTransfers(b)).toEqual(simplifyDebts(b));
  });

  it('one creditor and many debtors: each debtor pays the creditor once', () => {
    const b = balancesOf({ Z: 600, A: -100, B: -200, C: -300 });
    const expected = [
      { from: 'A', to: 'Z', amount: 100 },
      { from: 'B', to: 'Z', amount: 200 },
      { from: 'C', to: 'Z', amount: 300 },
    ];
    expect(simplifyDebts(b)).toEqual(expected);
    expect(greedyTransfers(b)).toEqual(expected);
  });

  it('one debtor and many creditors', () => {
    const b = balancesOf({ A: 1, B: 2, C: -3 });
    expect(simplifyDebts(b)).toEqual([
      { from: 'C', to: 'A', amount: 1 },
      { from: 'C', to: 'B', amount: 2 },
    ]);
  });

  it('amounts of 1 minor unit', () => {
    const b = balancesOf({ A: 1, B: -1, C: 1, D: -1 });
    const transfers = simplifyDebts(b);
    expect(transfers).toEqual([
      { from: 'B', to: 'A', amount: 1 },
      { from: 'D', to: 'C', amount: 1 },
    ]);
    settlesAll(b, transfers);
  });

  it('exact ties in the subset search pick the lowest index (R2)', () => {
    // {A, C} + {B, D, E, F} and {C, D, E} + {A, B, F} both reach k = 2. R2 picks the second.
    const b = balancesOf({ A: 2, B: 1, C: -2, D: 1, E: 1, F: -3 });
    expect(exactTransfers(b)).toEqual([
      { from: 'C', to: 'D', amount: 1 },
      { from: 'C', to: 'E', amount: 1 },
      { from: 'F', to: 'A', amount: 2 },
      { from: 'F', to: 'B', amount: 1 },
    ]);
  });

  it('greedy ties go to the lowest member ID', () => {
    const b = balancesOf({ D: -5, C: -5, B: 5, A: 5 });
    expect(greedyTransfers(b)).toEqual([
      { from: 'C', to: 'A', amount: 5 },
      { from: 'D', to: 'B', amount: 5 },
    ]);
  });

  it('IDs sort by code point, not UTF-16 unit', () => {
    // U+1F600 is above U+FFFF but its first UTF-16 unit (0xD83D) is below U+FFFD.
    const b = new Map([
      ['\u{fffd}', -2],
      ['\u{1f600}', -2],
      ['a', 4],
    ]);
    expect(simplifyDebts(b).map((t) => t.from)).toEqual(['\u{fffd}', '\u{1f600}']);
  });

  it('works at the money limit and with balances above it', () => {
    const big = 9_999_999_999_999;
    const b = balancesOf({ A: big * 2, B: -big, C: -big });
    expect(simplifyDebts(b)).toEqual([
      { from: 'B', to: 'A', amount: big },
      { from: 'C', to: 'A', amount: big },
    ]);
  });

  it('rejects a sum other than 0 and non-integer balances', () => {
    for (const fn of [simplifyDebts, greedyTransfers, exactTransfers, simplificationMethod] as ((
      b: Balances,
    ) => unknown)[]) {
      expectCode(() => fn(balancesOf({ A: 1, B: -2 })), 'BALANCE_SUM_NOT_ZERO');
      expectCode(() => fn(balancesOf({ A: 1 })), 'BALANCE_SUM_NOT_ZERO');
      expectCode(() => fn(balancesOf({ A: 0.5, B: -0.5 })), 'BALANCE_NOT_INTEGER');
      expectCode(() => fn(balancesOf({ A: Number.NaN })), 'BALANCE_NOT_INTEGER');
      expectCode(() => fn(balancesOf({ A: 2 ** 53, B: -(2 ** 53) })), 'BALANCE_NOT_INTEGER');
    }
  });

  it('rejects invalid maxExactMembers', () => {
    for (const maxExactMembers of [-1, 21, 1.5, Number.NaN]) {
      expectCode(() => simplifyDebts(EXAMPLE, { maxExactMembers }), 'SIMPLIFY_OPTION_INVALID');
    }
    expect(simplifyDebts(EXAMPLE, { maxExactMembers: 0 })).toEqual(greedyTransfers(EXAMPLE));
  });
});

describe('limit boundary', () => {
  it('the limit is 20 (D16)', () => {
    expect(EXACT_MEMBER_LIMIT).toBe(20);
  });

  it('n = 20 uses the exact method: 20 - 8 = 12 transfers', () => {
    const b = exampleCopies(4);
    expect(b.size).toBe(20);
    expect(simplificationMethod(b)).toBe('exact');
    const transfers = simplifyDebts(b);
    expect(transfers).toEqual(exactTransfers(b));
    expect(transfers).toHaveLength(12);
    expect(greedyTransfers(b).length).toBeGreaterThan(12);
    settlesAll(b, transfers);
  });

  it('zero members do not count toward the limit', () => {
    const b = exampleCopies(4);
    for (let i = 0; i < 10; i += 1) b.set(`z${i}`, 0);
    expect(simplificationMethod(b)).toBe('exact');
    expect(simplifyDebts(b)).toHaveLength(12);
  });

  it('n = 21 uses greedy; exactTransfers refuses it', () => {
    const b = exampleCopies(3);
    for (const [id, v] of Object.entries({ x1: 2, x2: 2, x3: 2, y1: -4, y2: -1, y3: -1 })) {
      b.set(id, v);
    }
    expect(b.size).toBe(21);
    expect(simplificationMethod(b)).toBe('greedy');
    expect(simplifyDebts(b)).toEqual(greedyTransfers(b));
    settlesAll(b, simplifyDebts(b));
    expectCode(() => exactTransfers(b), 'SIMPLIFY_LIMIT_EXCEEDED');
  });

  it('n = 20 worst case finishes quickly', () => {
    // Large values that never form a zero-sum subgroup except the full set: every mask is visited.
    const b = new Map<string, number>();
    let total = 0;
    for (let i = 0; i < 19; i += 1) {
      const v = (i % 2 === 0 ? 1 : -1) * (400_000_000_000 + 2 ** i);
      b.set(`m${String(i).padStart(2, '0')}`, v);
      total += v;
    }
    b.set('m19', -total);
    const times: number[] = [];
    let transfers: Transfer[] = [];
    for (let run = 0; run < 3; run += 1) {
      const start = performance.now();
      transfers = exactTransfers(b);
      times.push(performance.now() - start);
    }
    times.sort((x, y) => x - y);
    console.info(`exactTransfers n = 20: median ${times[1]?.toFixed(1)} ms`);
    expect(transfers).toHaveLength(19);
    settlesAll(b, transfers);
    // Stryker's instrumented copy (globalThis.__stryker__) counts every statement and runs
    // several times slower: the budget is for the real code, so it only holds outside it.
    const budget = '__stryker__' in globalThis ? 15_000 : 3000;
    expect(times[1]).toBeLessThan(budget);
  });
});

describe('brute-force reference', () => {
  it('enumerates Bell numbers of set partitions', () => {
    const bell = [1, 1, 2, 5, 15, 52, 203, 877, 4140];
    bell.forEach((count, n) => expect([...setPartitions(n)]).toHaveLength(count));
  });

  it('finds the maximum count of zero-sum subgroups', () => {
    expect(bruteForceMaxZeroSumGroups([])).toBe(0);
    expect(bruteForceMaxZeroSumGroups([4000, 6000, -4000, -3000, -3000])).toBe(2);
    expect(bruteForceMaxZeroSumGroups([1, -1, 1, -1, 2, -2])).toBe(3);
    expect(bruteForceMaxZeroSumGroups([3, -1, -1, -1])).toBe(1);
  });
});

describe('greedy transfers, step by step (section 7.4)', () => {
  const run = (values: Record<string, number>) =>
    greedyTransfers(balancesOf(values)).map((t) => `${t.from}>${t.to} ${t.amount}`);

  it('lets the largest debtor pay the largest creditor, wherever they are in ID order', () => {
    expect(run({ A: 10, B: 30, C: -40 })).toEqual(['C>A 10', 'C>B 30']);
    expect(run({ A: -10, B: -30, C: 40 })).toEqual(['A>C 10', 'B>C 30']);
    expect(run({ A: 50, B: -30, C: -20 })).toEqual(['B>A 30', 'C>A 20']);
  });

  it('pays the smaller of the credit and the debt, and goes on with the rest', () => {
    expect(run({ A: 70, B: 20, C: -60, D: -30 })).toEqual(['C>A 60', 'D>A 10', 'D>B 20']);
  });

  it('breaks ties between equal creditors or debtors by the lower ID', () => {
    expect(run({ A: 10, B: 10, C: -20 })).toEqual(['C>A 10', 'C>B 10']);
    expect(run({ A: -10, B: -10, C: 20 })).toEqual(['A>C 10', 'B>C 10']);
  });

  it('gives nothing for settled balances', () => {
    expect(run({ A: 0, B: 0 })).toEqual([]);
    expect(simplifyDebts(balancesOf({ A: 0, B: 0 }))).toEqual([]);
  });
});
