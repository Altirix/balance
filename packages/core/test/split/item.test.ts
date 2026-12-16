import type { ItemId, Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  MONEY_MAX_ABS,
  SPLIT_ITEM_WEIGHT_MAX,
  SplitError,
  computeShares,
  itemSplitPreview,
  type ItemSplitInputs,
  type SplitErrorCode,
} from '../../src/index';
import { mid } from './helpers';

type Row = readonly [string, number, readonly (string | readonly [string, number])[]];

/** Builds item split inputs from `[item, price, assignees]` rows. A bare ID has weight 1. */
function receipt(
  rows: readonly Row[],
  adj: Partial<Omit<ItemSplitInputs, 'items'>> = {},
): ItemSplitInputs {
  return {
    items: rows.map(([item, price, assignees]) => ({
      item_id: item as ItemId,
      price,
      assignees: assignees.map((a) =>
        typeof a === 'string'
          ? { member_id: mid(a), weight: 1 }
          : { member_id: mid(a[0]), weight: a[1] },
      ),
    })),
    discount: 0,
    tax: 0,
    tax_included: false,
    tip: 0,
    ...adj,
  };
}

function itemSplit(inputs: ItemSplitInputs): Split {
  return { method: 'item', inputs };
}

function codeOf(fn: () => unknown): SplitErrorCode | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof SplitError) return error.code;
    throw error;
  }
  return undefined;
}

const abc = { memberIds: ['A', 'B', 'C'] };

const worked = receipt(
  [
    ['Pizza', 1800, ['A', 'B', 'C']],
    ['Pasta', 1450, ['A']],
    ['Salad', 975, ['B']],
    ['Wine', 2400, ['B', 'C']],
  ],
  { discount: 500, tax: 490, tip: 1200 },
);

const wireframe = receipt(
  [
    ['Margherita', 1100, ['Ana']],
    ['Pepperoni', 1250, ['Ben']],
    ['Garlic bread', 450, ['Ana', 'Chloe']],
    ['Cola x2', 500, ['Ben', 'Chloe']],
  ],
  { tip: 330 },
);
const people = { memberIds: ['Ana', 'Ben', 'Chloe'] };

describe('section 3.3 worked receipt (EUR, A, B, C)', () => {
  it('gives shares 2418, 3274, 2123 that sum to 7815', () => {
    const shares = computeShares(7815, itemSplit(worked), abc);
    expect(shares).toEqual([
      { member_id: 'A', amount: 2418 },
      { member_id: 'B', amount: 3274 },
      { member_id: 'C', amount: 2123 },
    ]);
  });

  it('shows every part of the table in the preview', () => {
    const p = itemSplitPreview(worked, abc);
    expect(p.members).toEqual([
      { member_id: 'A', items: 2050, discount: -155, tax: 152, service: 0, tip: 371, total: 2418 },
      { member_id: 'B', items: 2775, discount: -209, tax: 205, service: 0, tip: 503, total: 3274 },
      { member_id: 'C', items: 1800, discount: -136, tax: 133, service: 0, tip: 326, total: 2123 },
    ]);
    expect(p.receipt).toEqual({
      items: 6625,
      discount: -500,
      tax: 490,
      service: 0,
      tip: 1200,
      total: 7815,
    });
    expect(p.unassigned).toEqual({ items: 0, discount: 0, tax: 0, service: 0, tip: 0, total: 0 });
    expect(p.assignmentIssue).toBeNull();
    expect(p.unassignedItemIds).toEqual([]);
    expect(p.saveError).toBeNull();
  });

  it('with tax included, the tax is not added and not distributed', () => {
    const included = { ...worked, tax_included: true };
    const p = itemSplitPreview(included, abc);
    expect(p.receipt.total).toBe(7325);
    expect(p.members.map((m) => m.tax)).toEqual([0, 0, 0]);
    expect(computeShares(7325, itemSplit(included), abc).map((s) => s.amount)).toEqual([
      2266, 3069, 1990,
    ]);
    expect(codeOf(() => computeShares(7815, itemSplit(included), abc))).toBe(
      'RECEIPT_TOTAL_MISMATCH',
    );
  });
});

describe('item assignment wireframe (service 10% as tip)', () => {
  it('gives Ana 14.58, Ben 16.50, Chloe 5.22 on 36.30', () => {
    expect(computeShares(3630, itemSplit(wireframe), people)).toEqual([
      { member_id: 'Ana', amount: 1458 },
      { member_id: 'Ben', amount: 1650 },
      { member_id: 'Chloe', amount: 522 },
    ]);
  });

  it('breaks the 0.5 tip tie between Ana and Chloe to the lower member ID', () => {
    const p = itemSplitPreview(wireframe, people);
    expect(p.members.map((m) => [m.member_id, m.items, m.tip])).toEqual([
      ['Ana', 1325, 133],
      ['Ben', 1500, 150],
      ['Chloe', 475, 47],
    ]);
  });
});

describe('assignment weights', () => {
  it('a member who ate 2 of 3 slices gets weight 2', () => {
    const r = receipt([['Pizza', 900, [['A', 2], 'B']]]);
    expect(computeShares(900, itemSplit(r), abc).map((s) => s.amount)).toEqual([600, 300]);
  });

  it('a member with weight 0 on a shared line gets 0 from it', () => {
    const r = receipt(
      [
        ['Pizza', 1000, [['A', 0], 'B']],
        ['Soup', 500, ['C']],
      ],
      { tip: 150 },
    );
    expect(computeShares(1650, itemSplit(r), abc)).toEqual([
      { member_id: 'A', amount: 0 },
      { member_id: 'B', amount: 1100 },
      { member_id: 'C', amount: 550 },
    ]);
  });
});

describe('item split validation', () => {
  it('rejects a line with no assignee with ITEM_UNASSIGNED (P9)', () => {
    const r = receipt([
      ['Pizza', 1000, ['A']],
      ['Soup', 500, []],
    ]);
    expect(codeOf(() => computeShares(1500, itemSplit(r), abc))).toBe('ITEM_UNASSIGNED');
  });

  it('rejects a line whose weights sum to 0 with ITEM_WEIGHT_SUM_ZERO', () => {
    const r = receipt([
      [
        'Pizza',
        1000,
        [
          ['A', 0],
          ['B', 0],
        ],
      ],
    ]);
    expect(codeOf(() => computeShares(1000, itemSplit(r), abc))).toBe('ITEM_WEIGHT_SUM_ZERO');
  });

  it('rejects an assignee outside the group with UNKNOWN_MEMBER', () => {
    const r = receipt([['Pizza', 1000, ['A', 'Z']]]);
    let error: unknown;
    try {
      computeShares(1000, itemSplit(r), abc);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(SplitError);
    expect((error as SplitError).code).toBe('UNKNOWN_MEMBER');
    expect((error as SplitError).memberId).toBe('Z');
    expect(codeOf(() => itemSplitPreview(r, abc))).toBe('UNKNOWN_MEMBER');
  });

  it('rejects the same assignee twice on one line with DUPLICATE_MEMBER', () => {
    const r = receipt([['Pizza', 1000, ['A', 'A']]]);
    expect(codeOf(() => computeShares(1000, itemSplit(r), abc))).toBe('DUPLICATE_MEMBER');
    expect(codeOf(() => itemSplitPreview(r))).toBe('DUPLICATE_MEMBER');
  });

  it('rejects an amount that does not satisfy I14 with RECEIPT_TOTAL_MISMATCH', () => {
    expect(codeOf(() => computeShares(7814, itemSplit(worked), abc))).toBe(
      'RECEIPT_TOTAL_MISMATCH',
    );
    expect(codeOf(() => computeShares(7816, itemSplit(worked), abc))).toBe(
      'RECEIPT_TOTAL_MISMATCH',
    );
  });

  it('rejects all subtotals 0 with NO_ASSIGNED_ITEMS', () => {
    const r = receipt([['Water', 0, ['A']]], { tip: 100 });
    expect(codeOf(() => computeShares(100, itemSplit(r), abc))).toBe('NO_ASSIGNED_ITEMS');
    const empty = receipt([], { tip: 100 });
    expect(codeOf(() => computeShares(100, itemSplit(empty), abc))).toBe('NO_ASSIGNED_ITEMS');
  });

  it('rejects a negative amount with ITEM_REFUND_UNSUPPORTED (D31 is not in section 3)', () => {
    expect(codeOf(() => computeShares(-7815, itemSplit(worked), abc))).toBe(
      'ITEM_REFUND_UNSUPPORTED',
    );
  });

  it('rejects a discount above the item sum with ITEM_DISCOUNT_EXCEEDS_ITEMS', () => {
    const r = receipt([['Pizza', 1000, ['A', 'B']]], { discount: 1200, tip: 500 });
    expect(codeOf(() => computeShares(300, itemSplit(r), abc))).toBe('ITEM_DISCOUNT_EXCEEDS_ITEMS');
    const whole = receipt([['Pizza', 1000, ['A', 'B']]], { discount: 1000, tip: 10 });
    expect(computeShares(10, itemSplit(whole), abc).map((s) => s.amount)).toEqual([5, 5]);
  });

  it('rejects negative adjustments with ITEM_AMOUNT_NEGATIVE', () => {
    const bad: ItemSplitInputs[] = [
      receipt([['Pizza', 1000, ['A']]], { discount: -1 }),
      receipt([['Pizza', 1000, ['A']]], { service: -1 }),
      receipt([['Pizza', 1000, ['A']]], { tax: -1 }),
      receipt([['Pizza', 1000, ['A']]], { tip: -1 }),
    ];
    for (const r of bad) {
      expect(codeOf(() => computeShares(1000, itemSplit(r), abc))).toBe('ITEM_AMOUNT_NEGATIVE');
    }
  });

  it('rejects amounts that are not valid minor units', () => {
    const frac = receipt([['Pizza', 10.5, ['A']]]);
    expect(codeOf(() => computeShares(1000, itemSplit(frac), abc))).toBe('MONEY_NOT_INTEGER');
    const big = receipt([['Pizza', MONEY_MAX_ABS + 1, ['A']]]);
    expect(codeOf(() => computeShares(1000, itemSplit(big), abc))).toBe('MONEY_OUT_OF_RANGE');
    const sum = receipt([
      ['Pizza', MONEY_MAX_ABS, ['A']],
      ['Soup', 1, ['B']],
    ]);
    expect(codeOf(() => computeShares(1000, itemSplit(sum), abc))).toBe('MONEY_OUT_OF_RANGE');
  });

  it('rejects weights out of range with WEIGHT_OUT_OF_RANGE', () => {
    for (const w of [-1, 1.5, SPLIT_ITEM_WEIGHT_MAX + 1]) {
      const r = receipt([['Pizza', 1000, [['A', w]]]]);
      expect(codeOf(() => computeShares(1000, itemSplit(r), abc))).toBe('WEIGHT_OUT_OF_RANGE');
    }
    const max = receipt([['Pizza', 1000, [['A', SPLIT_ITEM_WEIGHT_MAX], 'B']]]);
    expect(computeShares(1000, itemSplit(max), abc).map((s) => s.amount)).toEqual([1000, 0]);
  });
});

describe('itemSplitPreview for the item assignment screen', () => {
  it('reports unassigned lines instead of throwing, and keeps the exact sum', () => {
    const partial = receipt(
      [
        ['Margherita', 1100, ['Ana']],
        ['Pepperoni', 1250, []],
        ['Garlic bread', 450, ['Ana', 'Chloe']],
        ['Cola x2', 500, []],
      ],
      { tip: 330 },
    );
    const p = itemSplitPreview(partial, people);
    expect(p.unassignedItemIds).toEqual(['Pepperoni', 'Cola x2']);
    expect(p.saveError).toBe('ITEM_UNASSIGNED');
    expect(p.members).toEqual([
      { member_id: 'Ana', items: 1325, discount: 0, tax: 0, service: 0, tip: 133, total: 1458 },
      { member_id: 'Chloe', items: 225, discount: 0, tax: 0, service: 0, tip: 22, total: 247 },
    ]);
    expect(p.unassigned).toEqual({
      items: 1750,
      discount: 0,
      tax: 0,
      service: 0,
      tip: 175,
      total: 1925,
    });
    expect(p.assignmentIssue).toBe('ITEM_UNASSIGNED');
    expect(p.members.reduce((a, m) => a + m.total, 0) + p.unassigned.total).toBe(3630);
  });

  it('with nothing assigned, the whole receipt is unassigned', () => {
    const none = receipt([['Pizza', 1000, []]], { discount: 100, tax: 50, tip: 30 });
    const p = itemSplitPreview(none);
    expect(p.members).toEqual([]);
    expect(p.unassigned).toEqual(p.receipt);
    expect(p.receipt.total).toBe(980);
    expect(p.saveError).toBe('ITEM_UNASSIGNED');
  });

  it('reports the save error the saved expense would give', () => {
    expect(itemSplitPreview(receipt([['Water', 0, ['A']]])).saveError).toBe('EXPENSE_ZERO');
    expect(itemSplitPreview(receipt([['Water', 0, ['A']]], { tip: 5 })).saveError).toBe(
      'NO_ASSIGNED_ITEMS',
    );
    expect(
      itemSplitPreview(receipt([['Pizza', 1000, ['A']]], { discount: 1100, tip: 200 })).saveError,
    ).toBe('ITEM_DISCOUNT_EXCEEDS_ITEMS');
    expect(itemSplitPreview(receipt([['Pizza', MONEY_MAX_ABS, ['A']]], { tip: 1 })).saveError).toBe(
      'MONEY_OUT_OF_RANGE',
    );
    expect(itemSplitPreview(receipt([['Pizza', 10, [['A', 0]]]])).unassignedItemIds).toEqual([
      'Pizza',
    ]);
  });
});
