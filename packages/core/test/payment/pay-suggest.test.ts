import { categoryById, type PaymentHandle } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { suggestHandle } from '../../src/index';

const UTILITIES = categoryById('utilities').entityId as NonNullable<PaymentHandle['use_for']>;
const ELECTRICITY = categoryById('electricity').entityId;
const FOOD = categoryById('food').entityId as NonNullable<PaymentHandle['use_for']>;

type State = Parameters<typeof suggestHandle>[0];

/** Expenses Bo paid for, with Ann's share of each. */
function stateOf(...rows: [category: string, annShare: number, deleted?: boolean][]): State {
  const expenses = Object.fromEntries(
    rows.map(([category, share, deleted = false], i) => [
      `e${i}`,
      {
        deleted,
        data: {
          category_id: category,
          payers: [{ member_id: 'bo', base_amount: share * 2 }],
          shares: [
            { member_id: 'ann', base_amount: share },
            { member_id: 'bo', base_amount: share },
          ],
        },
      },
    ]),
  );
  return { expenses, categories: {} } as unknown as State;
}

const main: PaymentHandle = { provider: 'uk_bank', value: '00-00-00 00000001 Bo Sample' };
const energy: PaymentHandle = {
  ...main,
  value: '00-00-00 00000002 Bo Sample',
  label: 'Energy',
  use_for: UTILITIES,
};
const food: PaymentHandle = {
  ...main,
  value: '00-00-00 00000003 Bo Sample',
  label: 'Food',
  use_for: FOOD,
};

describe('suggestHandle', () => {
  it('picks the account whose category holds most of what the payer owes', () => {
    const state = stateOf([FOOD, 500], [ELECTRICITY, 800], [FOOD, 200]);
    expect(suggestHandle(state, [main, energy, food], 'ann', 'bo')).toBe(energy);
  });

  it('suggests nothing without a "Use for" category or a matching share', () => {
    expect(suggestHandle(stateOf([FOOD, 500]), [main], 'ann', 'bo')).toBeNull();
    expect(suggestHandle(stateOf([FOOD, 500]), [main, energy], 'ann', 'bo')).toBeNull();
  });

  it('skips deleted expenses and expenses the payee did not pay', () => {
    const state = stateOf([ELECTRICITY, 900, true], [FOOD, 100]);
    expect(suggestHandle(state, [energy, food], 'ann', 'bo')).toBe(food);
    expect(suggestHandle(state, [energy, food], 'bo', 'ann')).toBeNull();
  });
});
