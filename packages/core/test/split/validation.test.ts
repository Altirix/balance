import { MAX_MINOR_AMOUNT } from '@balance/schema';
import type { Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  SPLIT_HANDLERS,
  SplitError,
  computeShares,
  splitAmongPayers,
  validatePayerLines,
  type SplitErrorCode,
  type SplitHandlerRegistry,
} from '../../src/index';
import { equalSplit, exactSplit, mid, percentSplitOf, weightSplitOf } from './helpers';

const context = { memberIds: new Set(['A', 'B', 'C']) };

function errorOf(fn: () => unknown): SplitError | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof SplitError) return error;
    throw error;
  }
  return undefined;
}

function codeOf(fn: () => unknown): SplitErrorCode | undefined {
  return errorOf(fn)?.code;
}

const equalABC = equalSplit(['A', 'B', 'C']);

describe('common expense validation (section 2.3)', () => {
  it('rejects a zero total with EXPENSE_ZERO', () => {
    expect(codeOf(() => computeShares(0, equalABC, context))).toBe('EXPENSE_ZERO');
    expect(codeOf(() => validatePayerLines(0, [], context))).toBe('EXPENSE_ZERO');
    expect(codeOf(() => splitAmongPayers(-0, [mid('A')], context))).toBe('EXPENSE_ZERO');
  });

  it('rejects a total that is not valid minor units', () => {
    expect(codeOf(() => computeShares(1.5, equalABC, context))).toBe('MONEY_NOT_INTEGER');
    expect(codeOf(() => computeShares(Number.NaN, equalABC, context))).toBe('MONEY_NOT_INTEGER');
    expect(codeOf(() => computeShares(MAX_MINOR_AMOUNT + 1, equalABC, context))).toBe(
      'MONEY_OUT_OF_RANGE',
    );
    expect(computeShares(-MAX_MINOR_AMOUNT, equalABC, context).map((s) => s.amount)).toEqual([
      -3333333333333, -3333333333333, -3333333333333,
    ]);
  });

  it('rejects an empty participant list with NO_PARTICIPANTS', () => {
    for (const split of [equalSplit([]), exactSplit([]), percentSplitOf([]), weightSplitOf([])]) {
      expect(codeOf(() => computeShares(100, split, context))).toBe('NO_PARTICIPANTS');
    }
  });

  it('rejects a participant outside the group with UNKNOWN_MEMBER', () => {
    expect(codeOf(() => computeShares(100, equalSplit(['A', 'Z']), context))).toBe(
      'UNKNOWN_MEMBER',
    );
    expect(errorOf(() => computeShares(100, equalSplit(['Z']), context))?.memberId).toBe('Z');
  });

  it('rejects a repeated participant with DUPLICATE_MEMBER', () => {
    expect(codeOf(() => computeShares(100, equalSplit(['A', 'A']), context))).toBe(
      'DUPLICATE_MEMBER',
    );
  });

  it('gives 0 to some participants when the total is smaller than the count', () => {
    expect(computeShares(1, equalABC, context).map((s) => s.amount)).toEqual([1, 0, 0]);
    expect(computeShares(-2, equalABC, context).map((s) => s.amount)).toEqual([-1, -1, 0]);
  });
});

describe('exact method', () => {
  it('rejects amounts that do not sum to the total', () => {
    const split = exactSplit([
      ['A', 50],
      ['B', 49],
    ]);
    expect(codeOf(() => computeShares(100, split, context))).toBe('SHARES_SUM_MISMATCH');
  });

  it('rejects mixed signs with SIGN_MISMATCH, even when the sum matches', () => {
    const split = exactSplit([
      ['A', 150],
      ['B', -50],
    ]);
    expect(codeOf(() => computeShares(100, split, context))).toBe('SIGN_MISMATCH');
    const refund = exactSplit([
      ['A', -150],
      ['B', 50],
    ]);
    expect(codeOf(() => computeShares(-100, refund, context))).toBe('SIGN_MISMATCH');
  });

  it('accepts zero amounts and a negative refund', () => {
    const split = exactSplit([
      ['A', -100],
      ['B', 0],
    ]);
    expect(computeShares(-100, split, context)).toEqual([
      { member_id: 'A', amount: -100 },
      { member_id: 'B', amount: 0 },
    ]);
    const negZero = exactSplit([
      ['A', 100],
      ['B', -0],
    ]);
    expect(Object.is(computeShares(100, negZero, context)[1]?.amount, 0)).toBe(true);
  });

  it('rejects amounts that are not valid minor units', () => {
    const split = exactSplit([
      ['A', 99.5],
      ['B', 0.5],
    ]);
    expect(codeOf(() => computeShares(100, split, context))).toBe('MONEY_NOT_INTEGER');
  });
});

describe('percent method', () => {
  it('rejects a sum other than 10000 basis points', () => {
    const split = percentSplitOf([
      ['A', 5000],
      ['B', 4999],
    ]);
    expect(codeOf(() => computeShares(100, split, context))).toBe('PERCENT_SUM_MISMATCH');
  });

  it('rejects values outside 0 to 10000 or not integers, naming the member', () => {
    for (const bad of [-1, 10001, 12.5]) {
      // B and C stay in range for every bad value except 10001, where A is checked first.
      const split = percentSplitOf([
        ['A', bad],
        ['B', 5000],
        ['C', 5000 - bad],
      ]);
      const error = errorOf(() => computeShares(100, split, context));
      expect([error?.code, error?.memberId]).toEqual(['PERCENT_OUT_OF_RANGE', 'A']);
    }
  });

  it('accepts 0% participants and gives them 0', () => {
    const split = percentSplitOf([
      ['A', 0],
      ['B', 10000],
    ]);
    expect(computeShares(7, split, context).map((s) => s.amount)).toEqual([0, 7]);
  });
});

describe('weight method', () => {
  it('rejects weights that sum to 0', () => {
    const split = weightSplitOf([
      ['A', 0],
      ['B', 0],
    ]);
    expect(codeOf(() => computeShares(100, split, context))).toBe('WEIGHT_SUM_ZERO');
  });

  it('rejects values outside 0 to 1,000,000,000 or not integers', () => {
    for (const bad of [-1, 1_000_000_001, 1.5]) {
      const split = weightSplitOf([
        ['A', bad],
        ['B', 1000],
      ]);
      expect(codeOf(() => computeShares(100, split, context))).toBe('WEIGHT_OUT_OF_RANGE');
    }
  });

  it('accepts the largest weights', () => {
    const split = weightSplitOf([
      ['A', 1_000_000_000],
      ['B', 1_000_000_000],
      ['C', 1],
    ]);
    const shares = computeShares(MAX_MINOR_AMOUNT, split, context);
    expect(shares.reduce((a, s) => a + BigInt(s.amount), 0n)).toBe(BigInt(MAX_MINOR_AMOUNT));
  });
});

describe('method dispatch', () => {
  it('dispatches the item method to its handler', () => {
    const item = {
      method: 'item',
      inputs: { items: [], discount: 0, tax: 0, tax_included: false, tip: 0 },
    } as unknown as Split;
    expect(codeOf(() => computeShares(100, item, context))).toBe('NO_ASSIGNED_ITEMS');
  });

  it('rejects an unknown method with METHOD_UNKNOWN', () => {
    const bogus = { method: 'toString', inputs: {} } as unknown as Split;
    expect(codeOf(() => computeShares(100, bogus, context))).toBe('METHOD_UNKNOWN');
  });

  it('checks the result of every handler, so a new handler keeps D10', () => {
    const broken: SplitHandlerRegistry = {
      ...SPLIT_HANDLERS,
      item: () => [{ member_id: mid('A'), amount: 99 }],
    };
    const item = { method: 'item', inputs: {} } as unknown as Split;
    expect(codeOf(() => computeShares(100, item, context, broken))).toBe('SHARES_SUM_MISMATCH');
    const results: [ReturnType<SplitHandlerRegistry['item']>, SplitErrorCode][] = [
      [[], 'NO_PARTICIPANTS'],
      [[{ member_id: mid('A'), amount: 0 }], 'NO_PARTICIPANTS'],
      [
        [
          { member_id: mid('A'), amount: 150 },
          { member_id: mid('B'), amount: -50 },
        ],
        'SIGN_MISMATCH',
      ],
      [[{ member_id: mid('Z'), amount: 100 }], 'UNKNOWN_MEMBER'],
      [[{ member_id: mid('A'), amount: 100.5 }], 'MONEY_NOT_INTEGER'],
    ];
    for (const [lines, code] of results) {
      const registry: SplitHandlerRegistry = { ...SPLIT_HANDLERS, item: () => lines };
      expect(codeOf(() => computeShares(100, item, context, registry))).toBe(code);
    }
    const plugged: SplitHandlerRegistry = {
      ...SPLIT_HANDLERS,
      item: (total) => [{ member_id: mid('B'), amount: total }],
    };
    expect(computeShares(100, item, context, plugged)).toEqual([{ member_id: 'B', amount: 100 }]);
  });
});

describe('payer lines (section 2.5)', () => {
  it('rejects payer amounts that do not sum to the total', () => {
    const payers = [
      { member_id: mid('A'), amount: 60 },
      { member_id: mid('B'), amount: 30 },
    ];
    expect(codeOf(() => validatePayerLines(91, payers, context))).toBe('PAYERS_SUM_MISMATCH');
  });

  it('rejects mixed signs with SIGN_MISMATCH', () => {
    const payers = [
      { member_id: mid('A'), amount: 120 },
      { member_id: mid('B'), amount: -30 },
    ];
    expect(codeOf(() => validatePayerLines(90, payers, context))).toBe('SIGN_MISMATCH');
  });

  it('rejects no payers, unknown payers and repeated payers', () => {
    expect(codeOf(() => validatePayerLines(90, [], context))).toBe('NO_PAYERS');
    expect(codeOf(() => splitAmongPayers(90, [], context))).toBe('NO_PAYERS');
    expect(
      codeOf(() => validatePayerLines(90, [{ member_id: mid('Z'), amount: 90 }], context)),
    ).toBe('UNKNOWN_MEMBER');
    expect(codeOf(() => splitAmongPayers(90, [mid('A'), mid('A')], context))).toBe(
      'DUPLICATE_MEMBER',
    );
  });

  it('returns payer lines in member ID order', () => {
    const payers = [
      { member_id: mid('B'), amount: 30 },
      { member_id: mid('A'), amount: 60 },
    ];
    expect(validatePayerLines(90, payers, context).map((p) => p.member_id)).toEqual(['A', 'B']);
  });
});
