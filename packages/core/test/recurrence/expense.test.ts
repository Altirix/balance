import { PresetSplit, RecurringCreatedPayload } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RecurrenceError } from '../../src/recurrence';
import { buildOccurrenceExpense, type OccurrenceExpenseInput } from '../../src/recurring-expense';
import { applyPreset } from '../../src/preset';
import { allocate } from '../../src/money/index';
import { validateExpenseInvariants } from '../../src/projection/invariants';
import { fcParams } from '../support/fc-config';
import { KIND, uid } from '../projection/builders';

const A = uid(KIND.member, 1);
const B = uid(KIND.member, 2);
const C = uid(KIND.member, 3);
const D = uid(KIND.member, 4);
const BILL = uid(KIND.entity, 100);
const PRESET = uid(KIND.entity, 200);
const CATEGORY = uid(KIND.entity, 300);

function bill(patch: Record<string, unknown> = {}): RecurringCreatedPayload {
  return RecurringCreatedPayload.parse({
    title: 'Rent',
    amount: 150000,
    currency: 'GBP',
    payer_member_id: A,
    preset_id: null,
    split: {
      method: 'equal',
      inputs: { participants: [{ member_id: A }, { member_id: B }, { member_id: C }] },
    },
    category_id: CATEGORY,
    frequency: 'monthly',
    anchor_date: '2027-07-01',
    day_of_month: null,
    end_date: null,
    pro_rata: false,
    ...patch,
  });
}

const PRESET_50_30_20 = PresetSplit.parse({
  method: 'percent',
  inputs: {
    participants: [
      { member_id: A, basis_points: 5000 },
      { member_id: B, basis_points: 3000 },
      { member_id: C, basis_points: 2000 },
    ],
  },
});

function input(patch: Partial<OccurrenceExpenseInput> = {}): OccurrenceExpenseInput {
  return {
    billId: BILL,
    bill: bill(),
    occurrenceDate: '2027-07-01',
    baseCurrency: 'GBP',
    roster: { activeMemberIds: [A, B, C] },
    ...patch,
  };
}

function shareMap(result: ReturnType<typeof buildOccurrenceExpense>): Record<string, number> {
  return Object.fromEntries(result.payload.shares.map((s) => [s.member_id, s.amount]));
}

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(RecurrenceError);
    expect((error as RecurrenceError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('buildOccurrenceExpense', () => {
  it('builds a valid expense.created payload for the run date', () => {
    const result = buildOccurrenceExpense(input());
    expect(result.payload).toEqual({
      title: 'Rent',
      expense_date: '2027-07-01',
      category_id: CATEGORY,
      amount: 150000,
      currency: 'GBP',
      rate: '1',
      rate_source: 'provider',
      base_amount: 150000,
      payers: [{ member_id: A, amount: 150000, base_amount: 150000 }],
      split: bill().split,
      shares: [
        { member_id: A, amount: 50000, base_amount: 50000 },
        { member_id: B, amount: 50000, base_amount: 50000 },
        { member_id: C, amount: 50000, base_amount: 50000 },
      ],
      items: [],
      preset_id: null,
      recurring_bill_id: BILL,
      occurrence_date: '2027-07-01',
      note: null,
    });
    expect(result.droppedMemberIds).toEqual([]);
    expect(result.fallbackEqual).toBe(false);
    expect(validateExpenseInvariants(result.payload, { baseCurrency: 'GBP' })).toEqual([]);
  });

  it('uses the expense date of a clamped run', () => {
    const b = bill({ anchor_date: '2027-01-31' });
    const result = buildOccurrenceExpense(input({ bill: b, occurrenceDate: '2027-02-28' }));
    expect(result.payload.expense_date).toBe('2027-02-28');
    expect(result.payload.occurrence_date).toBe('2027-02-28');
  });

  it('drops members who are not active on the run date (D15, F05-A5)', () => {
    const result = buildOccurrenceExpense(input({ roster: { activeMemberIds: [B, A, D] } }));
    expect(result.droppedMemberIds).toEqual([C]);
    expect(result.payload.split).toEqual({
      method: 'equal',
      inputs: { participants: [{ member_id: A }, { member_id: B }] },
    });
    expect(shareMap(result)).toEqual({ [A]: 75000, [B]: 75000 });
  });

  it('rescales a preset by its remaining weights (section 6.3 example)', () => {
    const b = bill({ preset_id: PRESET, split: null, amount: 9999 });
    const result = buildOccurrenceExpense(
      input({ bill: b, preset: PRESET_50_30_20, roster: { activeMemberIds: new Set([A, B]) } }),
    );
    expect(shareMap(result)).toEqual({ [A]: 6249, [B]: 3750 });
    // Percent stays percent: the remaining percents are rescaled to 100% (section 6.3).
    expect(result.payload.split).toEqual({
      method: 'percent',
      inputs: {
        participants: [
          { member_id: A, basis_points: 6250 },
          { member_id: B, basis_points: 3750 },
        ],
      },
    });
    expect(result.payload.preset_id).toBe(PRESET);
    expect(result.droppedMemberIds).toEqual([C]);
  });

  it('uses a preset unchanged when all its members are active', () => {
    const b = bill({ preset_id: PRESET, split: null });
    const result = buildOccurrenceExpense(input({ bill: b, preset: PRESET_50_30_20 }));
    expect(result.payload.split).toEqual(PRESET_50_30_20);
    expect(shareMap(result)).toEqual({ [A]: 75000, [B]: 45000, [C]: 30000 });
  });

  it('falls back to equal among active members when no template member is active (6.2)', () => {
    const result = buildOccurrenceExpense(input({ roster: { activeMemberIds: [D] } }));
    expect(result.fallbackEqual).toBe(true);
    expect(result.droppedMemberIds).toEqual([A, B, C]);
    expect(shareMap(result)).toEqual({ [D]: 150000 });
  });

  it('exact split: unchanged when all are active, equal fallback otherwise', () => {
    const split = {
      method: 'exact',
      inputs: {
        participants: [
          { member_id: A, amount: 100000 },
          { member_id: B, amount: 50000 },
        ],
      },
    };
    const allActive = buildOccurrenceExpense(input({ bill: bill({ split }) }));
    expect(shareMap(allActive)).toEqual({ [A]: 100000, [B]: 50000 });
    const oneLeft = buildOccurrenceExpense(
      input({ bill: bill({ split }), roster: { activeMemberIds: [A, C] } }),
    );
    expect(oneLeft.fallbackEqual).toBe(true);
    expect(shareMap(oneLeft)).toEqual({ [A]: 75000, [C]: 75000 });
  });

  describe('pro-rata (section 6.4 worked example: July 2027, C moves in on 10 July)', () => {
    const activeDays = new Map([
      [A, 31],
      [B, 31],
      [C, 22],
    ]);

    it('equal weights', () => {
      const b = bill({ pro_rata: true });
      const result = buildOccurrenceExpense(
        input({ bill: b, roster: { activeMemberIds: [A, B], activeDays } }),
      );
      expect(shareMap(result)).toEqual({ [A]: 55357, [B]: 55357, [C]: 39286 });
      expect(validateExpenseInvariants(result.payload, { baseCurrency: 'GBP' })).toEqual([]);
    });

    it('preset 50/30/20', () => {
      const b = bill({ pro_rata: true, preset_id: PRESET, split: null });
      const result = buildOccurrenceExpense(
        input({
          bill: b,
          preset: PRESET_50_30_20,
          roster: { activeMemberIds: [A, B], activeDays },
        }),
      );
      expect(shareMap(result)).toEqual({ [A]: 79623, [B]: 47774, [C]: 22603 });
    });

    it('a member with 0 days gets 0', () => {
      const b = bill({ pro_rata: true });
      const days = new Map([
        [A, 31],
        [B, 0],
      ]);
      const result = buildOccurrenceExpense(
        input({ bill: b, roster: { activeMemberIds: [A], activeDays: days } }),
      );
      expect(shareMap(result)).toEqual({ [A]: 150000, [B]: 0, [C]: 0 });
      expect(result.droppedMemberIds).toEqual([B, C]);
    });

    it('stores an exact split when the weights pass the schema limit', () => {
      const split = {
        method: 'weight',
        inputs: {
          participants: [
            { member_id: A, thousandths: 1_000_000_000 },
            { member_id: B, thousandths: 1 },
          ],
        },
      };
      const b = bill({ pro_rata: true, split, amount: 3_100_000_003 });
      const days = new Map([
        [A, 31],
        [B, 30],
      ]);
      const result = buildOccurrenceExpense(
        input({ bill: b, roster: { activeMemberIds: [A, B], activeDays: days } }),
      );
      expect(result.payload.split.method).toBe('exact');
      expect(shareMap(result)).toEqual({ [A]: 3_100_000_000, [B]: 3 });
      expect(validateExpenseInvariants(result.payload, { baseCurrency: 'GBP' })).toEqual([]);
    });

    it('falls back to active days when no template member was active', () => {
      const b = bill({ pro_rata: true });
      const days = new Map([[D, 10]]);
      const result = buildOccurrenceExpense(
        input({ bill: b, roster: { activeMemberIds: [], activeDays: days } }),
      );
      expect(result.fallbackEqual).toBe(true);
      expect(shareMap(result)).toEqual({ [D]: 150000 });
    });
  });

  it('is deterministic and ignores the roster order', () => {
    const one = buildOccurrenceExpense(input({ roster: { activeMemberIds: [C, A] } }));
    const two = buildOccurrenceExpense(input({ roster: { activeMemberIds: new Set([A, C]) } }));
    expect(one).toEqual(two);
  });

  it.each<[string, Partial<OccurrenceExpenseInput>, string]>([
    ['a date that is not a run', { occurrenceDate: '2027-07-02' }, 'NOT_AN_OCCURRENCE'],
    ['a date before the anchor', { occurrenceDate: '2027-06-01' }, 'NOT_AN_OCCURRENCE'],
    ['a foreign currency', { baseCurrency: 'EUR' }, 'CURRENCY_CONVERSION_UNSUPPORTED'],
    [
      'a preset bill without the preset',
      { bill: bill({ preset_id: PRESET, split: null }) },
      'PRESET_MISSING',
    ],
    ['no active member', { roster: { activeMemberIds: [] } }, 'NO_ACTIVE_MEMBERS'],
    ['pro-rata without active days', { bill: bill({ pro_rata: true }) }, 'ROSTER_INVALID'],
    [
      'pro-rata with negative days',
      {
        bill: bill({ pro_rata: true }),
        roster: { activeMemberIds: [A], activeDays: new Map([[A, -1]]) },
      },
      'ROSTER_INVALID',
    ],
    [
      'pro-rata with an exact split',
      {
        bill: bill({
          pro_rata: true,
          split: { method: 'exact', inputs: { participants: [{ member_id: A, amount: 150000 }] } },
        }),
        roster: { activeMemberIds: [A], activeDays: new Map([[A, 31]]) },
      },
      'SPLIT_UNSUPPORTED',
    ],
    [
      'an exact split that does not sum to the amount',
      {
        bill: bill({
          split: { method: 'exact', inputs: { participants: [{ member_id: A, amount: 1 }] } },
        }),
      },
      'EXPENSE_INVALID',
    ],
    [
      'an item split',
      {
        bill: bill({
          split: {
            method: 'item',
            inputs: {
              items: [
                {
                  item_id: uid(KIND.item, 1),
                  price: 150000,
                  assignees: [{ member_id: A, weight: 1 }],
                },
              ],
              discount: 0,
              tax: 0,
              tax_included: true,
              tip: 0,
            },
          },
        }),
      },
      'SPLIT_UNSUPPORTED',
    ],
  ])('rejects %s', (_name, patch, code) => {
    expectCode(() => buildOccurrenceExpense(input(patch)), code);
  });
});

describe('recurrence and applyPreset agree (one preset rule, section 6.3)', () => {
  const pool = [1, 2, 3, 4, 5, 6].map((n) => uid(KIND.member, n));

  const presetArb = fc
    .record({
      method: fc.constantFrom('percent', 'weight'),
      rows: fc.uniqueArray(
        fc.record({ member: fc.constantFrom(...pool), weight: fc.integer({ min: 0, max: 1000 }) }),
        { selector: (r) => r.member, minLength: 1, maxLength: pool.length },
      ),
    })
    .filter(({ rows }) => rows.some((r) => r.weight > 0))
    .map(({ method, rows }) => {
      const ids = rows.map((r) => r.member);
      if (method === 'weight') {
        return PresetSplit.parse({
          method,
          inputs: {
            participants: rows.map((r) => ({ member_id: r.member, thousandths: r.weight })),
          },
        });
      }
      const bp = allocate(
        10_000,
        ids,
        rows.map((r) => r.weight),
      );
      return PresetSplit.parse({
        method,
        inputs: { participants: ids.map((member_id, i) => ({ member_id, basis_points: bp[i] })) },
      });
    });

  it('gives the same split and shares as a manual expense for any preset and roster', () => {
    fc.assert(
      fc.property(
        presetArb,
        fc.subarray(pool),
        fc.integer({ min: 1, max: 9_999_999_999_999 }),
        (preset, active, amount) => {
          const b = bill({ preset_id: PRESET, split: null, amount });
          const manual = applyPreset({ name: 'P', split: preset }, amount, 'GBP', active);
          let recurring;
          try {
            recurring = buildOccurrenceExpense(
              input({ bill: b, preset, roster: { activeMemberIds: active } }),
            );
          } catch (error) {
            expect(manual.ok).toBe(false);
            expect((error as RecurrenceError).code).toBe('NO_ACTIVE_MEMBERS');
            return;
          }
          expect(manual.ok).toBe(true);
          if (!manual.ok) return;
          expect(recurring.payload.split).toEqual(manual.split);
          expect(recurring.payload.shares.map((s) => [s.member_id, s.amount])).toEqual(
            manual.shares.map((s) => [s.member_id, s.amount]),
          );
          expect(recurring.fallbackEqual).toBe(
            manual.warnings.some((w) => w.code === 'FALLBACK_EQUAL'),
          );
        },
      ),
      fcParams(),
    );
  });
});
