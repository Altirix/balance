import { ExpenseCreatedPayload, RecurringCreatedPayload } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  buildOccurrenceExpense,
  estimateOf,
  recentRunAmounts,
  termsOn,
  type OccurrenceExpenseInput,
} from '../../src/recurring-expense';
import type { ProjectionState } from '../../src/projection/state';
import { KIND, uid } from '../projection/builders';

const A = uid(KIND.member, 1);
const B = uid(KIND.member, 2);
const C = uid(KIND.member, 3);
const BILL = uid(KIND.entity, 100);
const CATEGORY = uid(KIND.entity, 300);

const equal = (...ids: string[]) => ({
  method: 'equal',
  inputs: { participants: ids.map((member_id) => ({ member_id })) },
});
const exact = (rows: [string, number][]) => ({
  method: 'exact',
  inputs: { participants: rows.map(([member_id, amount]) => ({ member_id, amount })) },
});

function bill(patch: Record<string, unknown> = {}) {
  return RecurringCreatedPayload.parse({
    title: 'Rent',
    amount: 135000,
    currency: 'GBP',
    payer_member_id: A,
    preset_id: null,
    split: equal(A, B),
    category_id: CATEGORY,
    frequency: 'monthly',
    anchor_date: '2023-08-22',
    day_of_month: 19,
    end_date: null,
    pro_rata: false,
    ...patch,
  });
}

const STEPS = [
  {
    from: '2024-08-19',
    amount: 137500,
    payer_member_id: A,
    preset_id: null,
    split: equal(A, B, C),
  },
  { from: '2025-09-19', amount: 139500, payer_member_id: B, preset_id: null, split: equal(A, B) },
];

function input(patch: Partial<OccurrenceExpenseInput>): OccurrenceExpenseInput {
  return {
    billId: BILL,
    bill: bill(),
    occurrenceDate: '2023-09-19',
    baseCurrency: 'GBP',
    roster: { activeMemberIds: [A, B, C] },
    ...patch,
  };
}

describe('amount steps (16 Dec "Steps")', () => {
  it('uses the step in force on the run date, else the bill itself', () => {
    const b = bill({ steps: STEPS });
    expect(termsOn(b, '2024-07-19').amount).toBe(135000);
    // A step holds from its own date on.
    expect(termsOn(b, '2024-08-19')).toMatchObject({ amount: 137500, split: STEPS[0]?.split });
    expect(termsOn(b, '2026-01-19')).toMatchObject({ amount: 139500, payer_member_id: B });

    const run = (date: string) => buildOccurrenceExpense(input({ bill: b, occurrenceDate: date }));
    expect(run('2023-09-19').payload).toMatchObject({ amount: 135000, base_amount: 135000 });
    const mid = run('2024-09-19').payload;
    expect(mid.amount).toBe(137500);
    expect(mid.shares.map((s) => s.member_id).sort()).toEqual([A, B, C].sort());
    const late = run('2025-10-19').payload;
    expect(late.payers).toEqual([{ member_id: B, amount: 139500, base_amount: 139500 }]);
    expect(late.estimate).toBeUndefined();
  });

  it('refuses steps out of order, on the anchor date, or on the same date', () => {
    const bad = (steps: unknown[]) =>
      RecurringCreatedPayload.safeParse({ ...bill(), steps }).success;
    expect(bad(STEPS)).toBe(true);
    expect(bad([STEPS[1], STEPS[0]])).toBe(false);
    expect(bad([{ ...STEPS[0], from: '2023-08-22' }])).toBe(false);
    expect(bad([STEPS[0], { ...STEPS[1], from: STEPS[0]?.from }])).toBe(false);
    expect(bad([{ ...STEPS[0], preset_id: uid(KIND.entity, 9) }])).toBe(false);
  });
});

describe('varying amount (16 Dec "Varies")', () => {
  it('averages up to 3 recent real amounts, rounded, or falls back to the amount in force', () => {
    expect(estimateOf([], 15000)).toBe(15000);
    expect(estimateOf([12951, 17407, 24254, 99999], 1)).toBe(18204);
    expect(estimateOf([100, 101], 1)).toBe(101);
  });

  it('posts the estimate, marked, and scales an exact split to it', () => {
    const energy = bill({
      title: 'Energy',
      amount: 15000,
      split: exact([
        [A, 6000],
        [B, 9000],
      ]),
      varies: true,
    });
    const { payload } = buildOccurrenceExpense(
      input({ bill: energy, recentAmounts: [12951, 17407, 24254] }),
    );
    expect(payload.estimate).toBe(true);
    expect(payload.amount).toBe(18204);
    // 40/60 of the estimate, summing to it.
    expect(payload.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [A, 7282],
      [B, 10922],
    ]);
    expect(ExpenseCreatedPayload.safeParse(payload).success).toBe(true);
    // No history yet: the bill's own amount, still an estimate.
    const first = buildOccurrenceExpense(input({ bill: energy })).payload;
    expect(first).toMatchObject({ amount: 15000, estimate: true });
  });

  it('posts a set amount as the estimate when the bill says so (Direct Debit)', () => {
    const water = bill({ title: 'Water', amount: 945, varies: true, estimate_from: 'amount' });
    const { payload } = buildOccurrenceExpense(
      input({ bill: water, recentAmounts: [5246, 5193, 4841] }),
    );
    expect(payload).toMatchObject({ amount: 945, estimate: true });
    // Only a varying bill picks where its estimate comes from.
    const fixed = { ...bill(), estimate_from: 'amount' };
    expect(RecurringCreatedPayload.safeParse(fixed).success).toBe(false);
  });

  it('only a run of a recurring bill can be an estimate', () => {
    const { payload } = buildOccurrenceExpense(input({ bill: bill({ varies: true }) }));
    const manual = { ...payload, recurring_bill_id: null, occurrence_date: null };
    expect(ExpenseCreatedPayload.safeParse(manual).success).toBe(false);
  });

  it('reads recent real amounts from the group: newest first, no estimates or deleted runs', () => {
    const run = (id: number, date: string, amount: number, extra: object = {}) => ({
      id: uid(KIND.entity, id),
      deleted: false,
      data: { recurring_bill_id: BILL, occurrence_date: date, amount, ...extra },
      ...('deleted' in extra ? { deleted: true } : {}),
    });
    const state = {
      expenses: Object.fromEntries(
        [
          run(1, '2026-01-26', 14254),
          run(2, '2026-02-26', 12951),
          run(3, '2026-03-26', 12539),
          run(4, '2026-04-26', 15000, { estimate: true }),
          run(5, '2026-05-26', 24254),
          { ...run(6, '2026-06-26', 1), deleted: true },
          run(7, '2026-07-26', 99999),
        ].map((e) => [e.id, e]),
      ),
    } as unknown as ProjectionState;
    expect(recentRunAmounts(state, BILL, '2026-07-26')).toEqual([24254, 12539, 12951]);
  });
});
