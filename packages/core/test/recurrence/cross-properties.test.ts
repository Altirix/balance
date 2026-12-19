import {
  ExpenseCreatedPayload,
  PresetSplit,
  RecurringCreatedPayload,
  type Split,
} from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  activeMemberIds,
  allocate,
  buildOccurrenceExpense,
  dueOccurrencesOn,
  occurrenceKey,
  occurrencePeriod,
  RecurrenceError,
  validateExpenseInvariants,
  type OccurrenceExpense,
  type RecurrenceStatus,
} from '../../src/index';
import { KIND, uid } from '../projection/builders';
import {
  activeDaysIn,
  dateAt,
  rosterMembers,
  rosterState,
  type RosterMember,
} from '../roster/helpers';
import { fcParams } from '../support/fc-config';

const BILL_ID = uid(KIND.entity, 100);
const PRESET_ID = uid(KIND.entity, 200);
const CATEGORY = uid(KIND.entity, 300);

/** A recurring bill, its optional preset split, and the roster it runs against. */
interface Scenario {
  readonly members: readonly RosterMember[];
  readonly bill: RecurringCreatedPayload;
  readonly preset: PresetSplit | null;
}

type Outcome =
  | { readonly ok: true; readonly built: OccurrenceExpense }
  | { readonly ok: false; readonly code: string };

interface Run {
  readonly date: string;
  readonly outcome: Outcome;
}

const rows = (ids: readonly string[], weights: readonly number[]) =>
  ids.map((member_id, i) => ({ member_id, weight: weights[i] as number }));

/** A split of kind `kind` over `ids`, valid for `amount`. */
function splitOf(kind: string, ids: readonly string[], weights: readonly number[], amount: number) {
  const bp = allocate(10_000, ids, weights);
  const parts = allocate(
    amount,
    ids,
    ids.map(() => 1),
  );
  switch (kind) {
    case 'percent':
      return {
        method: 'percent',
        inputs: { participants: ids.map((member_id, i) => ({ member_id, basis_points: bp[i] })) },
      };
    case 'weight':
      return {
        method: 'weight',
        inputs: {
          participants: rows(ids, weights).map((r) => ({
            member_id: r.member_id,
            thousandths: r.weight,
          })),
        },
      };
    case 'exact':
      return {
        method: 'exact',
        inputs: { participants: ids.map((member_id, i) => ({ member_id, amount: parts[i] })) },
      };
    default:
      return { method: 'equal', inputs: { participants: ids.map((member_id) => ({ member_id })) } };
  }
}

const scenario: fc.Arbitrary<Scenario> = rosterMembers.chain((members) => {
  const ids = members.map((m) => m.id);
  return fc
    .record({
      kind: fc.constantFrom('equal', 'percent', 'weight', 'exact'),
      viaPreset: fc.boolean(),
      template: fc.shuffledSubarray(ids, { minLength: 1 }),
      weightSeed: fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 6, maxLength: 6 }),
      payer: fc.constantFrom(...ids),
      amount: fc.integer({ min: 1, max: 9_999_999_999_999 }),
      frequency: fc.constantFrom('weekly', 'monthly', 'yearly'),
      anchor: fc.integer({ min: 0, max: 400 }),
      dayOfMonth: fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }),
      endAfter: fc.option(fc.integer({ min: 0, max: 900 }), { nil: null }),
      proRata: fc.boolean(),
    })
    .map((r) => {
      const weights = r.template.map((_, i) => r.weightSeed[i] as number);
      const split = splitOf(r.kind, r.template, weights, r.amount) as Split;
      const usePreset = r.viaPreset && (r.kind === 'percent' || r.kind === 'weight');
      const bill = RecurringCreatedPayload.parse({
        title: 'Bill',
        amount: r.amount,
        currency: 'GBP',
        payer_member_id: r.payer,
        preset_id: usePreset ? PRESET_ID : null,
        split: usePreset ? null : split,
        category_id: CATEGORY,
        frequency: r.frequency,
        anchor_date: dateAt(r.anchor),
        day_of_month: r.dayOfMonth,
        end_date: r.endAfter === null ? null : dateAt(r.anchor + r.endAfter),
        pro_rata: r.kind !== 'exact' && r.proRata,
      });
      return { members, bill, preset: usePreset ? PresetSplit.parse(split) : null };
    });
});

/** Builds the expense for one run the way the worker does, from the roster of that run. */
function buildRun(s: Scenario, date: string): Outcome {
  const state = rosterState(s.members);
  const roster = s.bill.pro_rata
    ? (() => {
        const period = occurrencePeriod(s.bill, date);
        const days = new Map(
          s.members.map((m) => [m.id, activeDaysIn(m.periods, period.start, period.end)]),
        );
        return {
          activeMemberIds: [...days].filter(([, d]) => d > 0).map(([id]) => id),
          activeDays: days,
        };
      })()
    : { activeMemberIds: activeMemberIds(state, date) };
  try {
    return {
      ok: true,
      built: buildOccurrenceExpense({
        billId: BILL_ID,
        bill: s.bill,
        occurrenceDate: date,
        baseCurrency: 'GBP',
        preset: s.preset,
        roster,
      }),
    };
  } catch (error) {
    if (!(error instanceof RecurrenceError)) throw error;
    return { ok: false, code: error.code };
  }
}

interface Tick {
  readonly today: string;
  readonly limit: number;
}

/** A worker: runs each tick to the end (small limits need several calls) and builds each run. */
function worker(s: Scenario, ticks: readonly Tick[], status?: RecurrenceStatus): Run[] {
  const out: Run[] = [];
  let lastPosted: string | null = null;
  let nextDue: string | null = null;
  for (const { today, limit } of ticks) {
    for (let call = 0; call < 2000; call += 1) {
      const result = dueOccurrencesOn({
        rule: s.bill,
        ...(status === undefined ? {} : { status }),
        lastPosted,
        nextDue,
        today,
        limit,
      });
      for (const date of result.due) out.push({ date, outcome: buildRun(s, date) });
      lastPosted = result.due.at(-1) ?? lastPosted;
      nextDue = result.nextDue;
      if (!result.truncated) break;
    }
  }
  return out;
}

const tickDay = fc.integer({ min: 0, max: 1500 });
const limitArb = fc.oneof(fc.integer({ min: 1, max: 9 }), fc.constant(400));

describe(
  'recurrence with roster and preset (cross-module properties)',
  { timeout: 300_000 },
  () => {
    it('every built occurrence passes the schema and invariants, and only active members share', () => {
      fc.assert(
        fc.property(scenario, tickDay, limitArb, (s, today, limit) => {
          const runs = worker(s, [{ today: dateAt(today), limit }]);
          const state = rosterState(s.members);
          const proRata = s.bill.pro_rata;
          const failed = runs.flatMap(({ date, outcome }) =>
            outcome.ok ? [] : [{ date, code: outcome.code }],
          );
          // Only "nobody to share with" is expected, and only when truly nobody is.
          for (const { code } of failed) expect(code).toBe('NO_ACTIVE_MEMBERS');
          for (const { date } of proRata ? failed : []) {
            const p = occurrencePeriod(s.bill, date);
            for (const m of s.members) expect(activeDaysIn(m.periods, p.start, p.end)).toBe(0);
          }
          for (const { date } of proRata ? [] : failed) {
            expect(activeMemberIds(state, date)).toEqual([]);
          }
          const built = runs.flatMap(({ date, outcome }) =>
            outcome.ok ? [{ date, built: outcome.built }] : [],
          );
          for (const { date, built: occurrence } of built) {
            const { payload } = occurrence;
            // Schema parse: the payload survives a JSON round trip through the event schema.
            expect(ExpenseCreatedPayload.parse(JSON.parse(JSON.stringify(payload)))).toEqual(
              payload,
            );
            expect(validateExpenseInvariants(payload, { baseCurrency: 'GBP' })).toEqual([]);
            expect([payload.expense_date, payload.occurrence_date]).toEqual([date, date]);
            expect(payload.recurring_bill_id).toBe(BILL_ID);
            expect(payload.amount).toBe(s.bill.amount);
            expect(payload.shares.reduce((a, l) => a + l.amount, 0)).toBe(s.bill.amount);
            expect(payload.shares.reduce((a, l) => a + l.base_amount, 0)).toBe(payload.base_amount);
            // No inactive member has a share (D15, section 6.4 for pro-rata bills).
          }
          for (const { date, built: occurrence } of proRata ? built : []) {
            const p = occurrencePeriod(s.bill, date);
            const idle = occurrence.payload.shares.filter((line) => {
              const m = s.members.find((x) => x.id === line.member_id) as RosterMember;
              return activeDaysIn(m.periods, p.start, p.end) === 0;
            });
            for (const line of idle) expect(line.amount).toBe(0);
          }
          for (const { date, built: occurrence } of proRata ? [] : built) {
            const active = new Set(activeMemberIds(state, date));
            for (const line of occurrence.payload.shares) {
              expect(active.has(line.member_id)).toBe(true);
            }
            // A dropped member is one that was in the template and is not active.
            for (const id of occurrence.droppedMemberIds) expect(active.has(id)).toBe(false);
          }
        }),
        fcParams(),
      );
    });

    it('catch-up in two steps equals one step, for any limits and resume date', () => {
      fc.assert(
        fc.property(
          scenario,
          tickDay,
          tickDay,
          limitArb,
          limitArb,
          limitArb,
          fc.option(tickDay, { nil: null }),
          (s, a, b, l1, l2, l3, resume) => {
            const [t1, t2] = a <= b ? [a, b] : [b, a];
            const status: RecurrenceStatus = {
              paused: false,
              resumeFrom: resume === null ? null : dateAt(resume),
            };
            const one = worker(s, [{ today: dateAt(t2), limit: 400 }], status);
            const two = worker(
              s,
              [
                { today: dateAt(t1), limit: l1 },
                { today: dateAt(t2), limit: l2 },
              ],
              status,
            );
            expect(two).toEqual(one);
            // A third tick on the same day posts nothing new (P25), and every key is unique.
            const again = worker(
              s,
              [
                { today: dateAt(t1), limit: l1 },
                { today: dateAt(t2), limit: l2 },
                { today: dateAt(t2), limit: l3 },
              ],
              status,
            );
            expect(again).toEqual(one);
            const keys = one.map((r) => occurrenceKey(BILL_ID, r.date));
            expect(new Set(keys).size).toBe(keys.length);
            expect([...keys].sort()).toEqual(keys);
            for (const r of one) {
              expect(status.resumeFrom === null || r.date >= status.resumeFrom).toBe(true);
              expect(r.date <= dateAt(t2)).toBe(true);
            }
          },
        ),
        fcParams(),
      );
    });

    it('a paused bill posts nothing, and building a run twice gives the same expense', () => {
      fc.assert(
        fc.property(scenario, tickDay, (s, today) => {
          expect(
            worker(s, [{ today: dateAt(today), limit: 400 }], { paused: true, resumeFrom: null }),
          ).toEqual([]);
          for (const r of worker(s, [{ today: dateAt(today), limit: 50 }])) {
            expect(buildRun(s, r.date)).toEqual(r.outcome);
          }
        }),
        fcParams(),
      );
    });
  },
);
