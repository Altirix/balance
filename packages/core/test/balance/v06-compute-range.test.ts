import { describe, expect, it } from 'vitest';
import { computeBalances, type BalanceSource, type ExpenseRecord } from '../../src/index';

/*
 * computeBalances sums in plain numbers while every amount and running total is a safe integer,
 * and in BigInt otherwise (0.6 performance). These pin that both ways give the exact answer.
 */

const MAX = Number.MAX_SAFE_INTEGER;
const A = '01900000-0000-7000-8000-00000000000a';
const B = '01900000-0000-7000-8000-00000000000b';

function expense(payer: string, sharer: string, amount: number): ExpenseRecord {
  return {
    deleted: false,
    data: {
      payers: [{ member_id: payer, base_amount: amount }],
      shares: [{ member_id: sharer, base_amount: amount }],
    },
  } as unknown as ExpenseRecord;
}

function source(expenses: readonly ExpenseRecord[]): BalanceSource {
  return {
    members: { [A]: {}, [B]: {} },
    expenses: Object.fromEntries(expenses.map((e, i) => [`e${String(i)}`, e])),
    settlements: {},
  } as unknown as BalanceSource;
}

describe('computeBalances beyond the safe integer range (0.6)', () => {
  it('is exact when a running total passes 2^53 but the balances end in range', () => {
    const state = source([
      expense(A, B, MAX),
      expense(A, B, MAX),
      expense(B, A, MAX),
      expense(B, A, MAX - 7),
    ]);

    const balances = computeBalances(state);

    expect([...balances]).toEqual([
      [A, 7],
      [B, -7],
    ]);
  });

  it('refuses balances that end past the safe integer range', () => {
    const state = source([expense(A, B, MAX), expense(A, B, 1)]);

    expect(() => computeBalances(state)).toThrow(/BALANCE_OUT_OF_RANGE/);
  });

  it('does not round an amount that is not a safe integer into a balance', () => {
    const state = source([expense(A, B, 2 ** 53 + 2)]);

    expect(() => computeBalances(state)).toThrow(/BALANCE_OUT_OF_RANGE/);
  });

  it('refuses an amount that is not a number at all', () => {
    const state = source([expense(A, B, Number.NaN)]);

    expect(() => computeBalances(state)).toThrow();
  });
});
