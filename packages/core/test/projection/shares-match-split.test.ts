import type { ExpenseCreatedPayload, Split } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computeShares,
  ProjectionError,
  validateExpenseInvariants,
  validateSharesMatchSplit,
} from '../../src/index';
import { equalSplit, exactSplit, percentSplitOf, splitCase, weightSplitOf } from '../split/helpers';
import { fcParams } from '../support/fc-config';
import { itemReceipt } from '../support/item-receipts';
import { body, expensePayload, KIND, rollbackBody, uid } from './builders';
import { IDS, richGroup } from './fixture';

const A = uid(KIND.member, 1);
const B = uid(KIND.member, 2);
const C = uid(KIND.member, 3);

/** Expense payload with the given split and shares; one payer A pays all. */
function expense(
  amount: number,
  split: Split,
  shares: readonly (readonly [string, number])[],
  currency = 'EUR',
): ExpenseCreatedPayload {
  return expensePayload(amount, A, shares, { split, currency }) as ExpenseCreatedPayload;
}

/** Expense whose shares are what computeShares gives. */
function computed(
  amount: number,
  split: Split,
  members: readonly string[],
  currency = 'EUR',
): ExpenseCreatedPayload {
  const lines = computeShares(amount, split, { memberIds: members });
  const payer = lines[0]?.member_id ?? A;
  const shares = lines.map((l) => [l.member_id, l.amount] as const);
  return expensePayload(amount, payer, shares, { split, currency }) as ExpenseCreatedPayload;
}

function codes(e: ExpenseCreatedPayload, baseCurrency = e.currency): string[] {
  return validateExpenseInvariants(e, { baseCurrency }).map((v) => v.invariant);
}

/** Section 3.3 receipt: pizza A B C, pasta A, salad B, wine B C. */
const RECEIPT: Split = {
  method: 'item',
  inputs: {
    items: [
      { item_id: uid(KIND.item, 1), price: 1800, assignees: [A, B, C].map(asg) },
      { item_id: uid(KIND.item, 2), price: 1450, assignees: [asg(A)] },
      { item_id: uid(KIND.item, 3), price: 975, assignees: [asg(B)] },
      { item_id: uid(KIND.item, 4), price: 2400, assignees: [B, C].map(asg) },
    ],
    discount: 500,
    tax: 490,
    tax_included: false,
    tip: 1200,
  },
} as Split;

function asg(id: string) {
  return { member_id: id, weight: 1 };
}

/** Worked examples of 04 Algorithms sections 2.4 and 3.3, one or more per method. */
const EXAMPLES: [string, number, Split, [string, number][]][] = [
  [
    'equal',
    10000,
    equalSplit([A, B, C]),
    [
      [A, 3334],
      [B, 3333],
      [C, 3333],
    ],
  ],
  [
    'equal refund',
    -10000,
    equalSplit([C, B, A]),
    [
      [C, -3333],
      [A, -3334],
      [B, -3333],
    ],
  ],
  [
    'exact',
    10000,
    exactSplit([
      [A, 4000],
      [B, 3500],
      [C, 2500],
    ]),
    [
      [A, 4000],
      [B, 3500],
      [C, 2500],
    ],
  ],
  [
    'percent',
    9999,
    percentSplitOf([
      [A, 5000],
      [B, 2500],
      [C, 2500],
    ]),
    [
      [A, 4999],
      [B, 2500],
      [C, 2500],
    ],
  ],
  [
    'weight',
    10000,
    weightSplitOf([
      [A, 2000],
      [B, 1000],
      [C, 1000],
    ]),
    [
      [A, 5000],
      [B, 2500],
      [C, 2500],
    ],
  ],
  [
    'item',
    7815,
    RECEIPT,
    [
      [A, 2418],
      [B, 3274],
      [C, 2123],
    ],
  ],
];

describe('SHARES_MATCH_SPLIT', () => {
  it.each(EXAMPLES)(
    'accepts the worked %s example, in any share order',
    (_, amount, split, rows) => {
      expect(codes(expense(amount, split, rows))).toEqual([]);
      expect(codes(expense(amount, split, [...rows].reverse()))).toEqual([]);
    },
  );

  it.each(EXAMPLES.filter(([name]) => name !== 'exact'))(
    'rejects the %s example with 1 unit moved between two members, sum unchanged',
    (_, amount, split, rows) => {
      const unit = Math.sign(amount);
      const moved = rows.map(([id, v], i): [string, number] => [
        id,
        i === 0 ? v - unit : i === 1 ? v + unit : v,
      ]);
      expect(codes(expense(amount, split, moved))).toEqual(['SHARES_MATCH_SPLIT']);
    },
  );

  it('rejects exact shares that differ from the exact inputs, sum unchanged', () => {
    const split = exactSplit([
      [A, 4000],
      [B, 3500],
      [C, 2500],
    ]);
    const shares: [string, number][] = [
      [A, 4001],
      [B, 3499],
      [C, 2500],
    ];
    expect(codes(expense(10000, split, shares))).toEqual(['SHARES_MATCH_SPLIT']);
  });

  it('rejects a share for a member outside the split, and a dropped participant', () => {
    // C's row is 0 and A and B are right, so only the extra row is wrong.
    const added = expense(900, equalSplit([A, B]), [
      [A, 450],
      [B, 450],
      [C, 0],
    ]);
    expect(codes(added)).toEqual(['SHARES_MATCH_SPLIT']);
    const dropped = expense(900, equalSplit([A, B, C]), [
      [A, 450],
      [B, 450],
    ]);
    expect(codes(dropped)).toEqual(['SHARES_MATCH_SPLIT']);
  });

  it('requires a zero share row when the method gives one', () => {
    const split = equalSplit([A, B, C]);
    expect(
      codes(
        expense(1, split, [
          [A, 1],
          [B, 0],
          [C, 0],
        ]),
      ),
    ).toEqual([]);
    expect(codes(expense(1, split, [[A, 1]]))).toEqual(['SHARES_MATCH_SPLIT']);
  });

  it('counts a service charge in the receipt total (I14)', () => {
    const withService = {
      ...RECEIPT,
      inputs: { ...RECEIPT.inputs, service: 300 },
    } as Split;
    expect(codes(computed(8115, withService, [A, B, C]))).toEqual([]);
    const short = expense(7815, withService, [
      [A, 2418],
      [B, 3274],
      [C, 2123],
    ]);
    expect(codes(short)).toEqual(['I14']);
  });

  it('rejects split inputs that computeShares refuses, with the split error code', () => {
    const refund = expense(-7815, RECEIPT, [
      [A, -2418],
      [B, -3274],
      [C, -2123],
    ]);
    const out = validateSharesMatchSplit(refund);
    expect(out.map((v) => v.invariant)).toEqual(['SHARES_MATCH_SPLIT']);
    expect(out[0]?.message).toContain('ITEM_REFUND_UNSUPPORTED');
  });

  it('does not repeat a split input failure that I15 already reports', () => {
    const split = percentSplitOf([
      [A, 6000],
      [B, 6000],
    ]);
    const e = expense(100, split, [
      [A, 50],
      [B, 50],
    ]);
    expect(codes(e)).toEqual(['I15']);
  });

  it('property: an expense built with computeShares passes', () => {
    const anySplit = fc.oneof(
      splitCase,
      itemReceipt.map((r) => ({
        total: r.total,
        currency: 'EUR',
        split: { method: 'item', inputs: r.inputs } as Split,
        members: r.members as string[],
      })),
    );
    fc.assert(
      fc.property(anySplit, (c) => {
        const e = computed(c.total, c.split, c.members, c.currency);
        expect(codes(e)).toEqual([]);
      }),
      fcParams(),
    );
  });

  it('property: moving 1 unit from one share to another fails', () => {
    const tampered = splitCase
      .map((c) => ({ c, e: computed(c.total, c.split, c.members, c.currency) }))
      .filter(({ e }) => e.shares.length >= 2)
      .chain(({ c, e }) =>
        fc
          .tuple(
            fc.nat({ max: e.shares.length - 1 }),
            fc.nat({ max: e.shares.length - 2 }),
            fc.boolean(),
          )
          .map(([i, k, up]) => ({ c, e, i, j: k >= i ? k + 1 : k, unit: up ? 1 : -1 })),
      );
    fc.assert(
      fc.property(tampered, ({ e, i, j, unit }) => {
        const shares = e.shares.map((s, n) => {
          const delta = n === i ? unit : n === j ? -unit : 0;
          return { ...s, amount: s.amount + delta, base_amount: s.base_amount + delta };
        });
        expect(codes({ ...e, shares })).toContain('SHARES_MATCH_SPLIT');
      }),
      fcParams(),
    );
  });
});

describe('SHARES_MATCH_SPLIT in the fold', () => {
  const tampered = (ana: string, ben: string) =>
    expensePayload(1001, ana, [
      [ana, 500],
      [ben, 501],
    ]);

  function expectViolation(fn: () => unknown): void {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(ProjectionError);
      const err = error as ProjectionError;
      expect(err.code).toBe('INVARIANT_VIOLATION');
      expect(err.violations.map((v) => v.invariant)).toEqual(['SHARES_MATCH_SPLIT']);
      return;
    }
    throw new Error('expected INVARIANT_VIOLATION');
  }

  it('rejects expense.created and expense.updated with shares that do not match', () => {
    const { log, ana, ben } = richGroup();
    expectViolation(() =>
      log.add(uid(KIND.entity, 900), body('expense.created', tampered(ana, ben))),
    );
    expectViolation(() => log.add(IDS.expense, body('expense.updated', tampered(ana, ben))));
    const valid = expensePayload(1001, ana, [
      [ana, 501],
      [ben, 500],
    ]);
    log.add(IDS.expense, body('expense.updated', valid));
    expect(log.state.expenses[IDS.expense]?.data.amount).toBe(1001);
  });

  it('re-validates on rollback and accepts a valid earlier version', () => {
    const { log } = richGroup();
    const created = log.events.find((e) => e.entity_id === IDS.expense)?.id ?? '';
    log.add(IDS.expense, body('expense.deleted'));
    log.add(IDS.expense, rollbackBody('expense', created));
    expect(log.state.expenses[IDS.expense]?.deleted).toBe(false);
  });

  it('accepts a split naming an archived member (D14)', () => {
    const { log, ana, ben } = richGroup();
    log.add(ben, body('member.archived', { reason: 'manual' }));
    const e = expensePayload(1001, ana, [
      [ana, 501],
      [ben, 500],
    ]);
    log.add(uid(KIND.entity, 901), body('expense.created', e));
    expect(log.state.expenses[uid(KIND.entity, 901)]?.data.shares).toEqual(e.shares);
  });
});
