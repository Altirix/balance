import { PresetSplit, RecurringCreatedPayload, type MemberPeriod } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  activeMemberIds,
  applyPresetSplit,
  buildOccurrenceExpense,
  checkPeriods,
  computeBalances,
  defaultParticipants,
  inactiveMembersIn,
  isActiveIn,
  occurrencePeriod,
  periodChangeImpact,
  RecurrenceError,
  sortPeriods,
  validateExpenseInvariants,
  allocate,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { KIND, uid } from '../projection/builders';
import { runProgram, steps } from '../projection/program';
import { codeOf } from '../support/errors';
import { fcParams } from '../support/fc-config';
import {
  activeDaysIn,
  dateAt,
  dayAfter,
  deepFreeze,
  dayNumber,
  referenceActive,
  rosterMembers,
  rosterState,
  runPeriodProgram,
  periodProgram,
  type RosterMember,
} from './helpers';

describe(
  'roster properties: periods (04 Algorithms section 6.1, D14)',
  { timeout: 300_000 },
  () => {
    it('leave then rejoin never overlaps, and history before the change is kept', () => {
      fc.assert(
        fc.property(periodProgram, fc.array(dayNumber, { maxLength: 6 }), (program, probes) => {
          const { steps: trail, final } = runPeriodProgram(program);
          checkPeriods(final);
          const done = trail.flatMap((step) =>
            step.after === null ? [] : [{ ...step, after: step.after }],
          );
          for (const step of done) {
            checkPeriods(step.after);
            expect(step.after).toEqual(sortPeriods(step.after));
            for (let i = 0; i + 1 < step.after.length; i += 1) {
              const leave = (step.after[i] as MemberPeriod).leave_date;
              expect(leave !== null && leave < (step.after[i + 1] as MemberPeriod).join_date).toBe(
                true,
              );
            }
          }
          for (const step of done.filter((s) => s.op.kind === 'leave')) {
            expect(step.after).toHaveLength(step.before.length);
            expect(step.after.every((p) => p.leave_date !== null)).toBe(true);
            expect(isActiveIn(step.after, step.date)).toBe(true); // last active day, inclusive
            expect(isActiveIn(step.after, dayAfter(step.date))).toBe(false);
          }
          for (const step of done.filter((s) => s.op.kind !== 'leave')) {
            expect(step.after).toHaveLength(step.before.length + 1);
            expect(step.after.at(-1)).toEqual({ join_date: step.date, leave_date: null });
            const lastLeave = (step.before.at(-1) as MemberPeriod).leave_date as string;
            expect(step.date > lastLeave).toBe(true);
            // Days up to the last leave date keep their answer; the gap stays inactive.
            for (const d of probes.map(dateAt).filter((day) => day <= lastLeave)) {
              expect(isActiveIn(step.after, d)).toBe(isActiveIn(step.before, d));
            }
            const gapDay = dayAfter(lastLeave);
            expect(gapDay < step.date && isActiveIn(step.after, gapDay)).toBe(false);
          }
        }),
        fcParams(),
      );
    });

    it('the active set only changes on a join date or the day after a leave date', () => {
      fc.assert(
        fc.property(rosterMembers, dayNumber, dayNumber, (members, a, b) => {
          const state = rosterState(members);
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          const d1 = dateAt(lo);
          const d2 = dateAt(hi);
          const boundaries = members
            .filter((m) => !m.archived)
            .flatMap((m) =>
              m.periods.flatMap((p) => [
                p.join_date,
                ...(p.leave_date === null ? [] : [dayAfter(p.leave_date)]),
              ]),
            );
          // Without a boundary in between, the active set stays the same.
          const crossed = boundaries.some((x) => x > d1 && x <= d2);
          const same = activeMemberIds(state, d2).join() === activeMemberIds(state, d1).join();
          expect(crossed || same).toBe(true);
          // Inside one period a member stays active on every day until the leave date.
          for (const m of members) {
            if (m.archived) continue;
            const p = m.periods.find((q) => isActiveIn([q], d1));
            if (p === undefined) continue;
            for (
              let n = lo;
              n <= hi && (p.leave_date === null || dateAt(n) <= p.leave_date);
              n += 1
            ) {
              expect(isActiveIn(m.periods, dateAt(n))).toBe(true);
            }
          }
        }),
        fcParams(),
      );
    });
  },
);

describe('roster properties: default participants (D15, section 6.2)', { timeout: 300_000 }, () => {
  it('are exactly the active members, in member order, with an equal split', () => {
    fc.assert(
      fc.property(rosterMembers, dayNumber, (members, n) => {
        const date = dateAt(n);
        const state = rosterState(members);
        const expected = members
          .filter((m) => referenceActive(m, date))
          .map((m) => m.id)
          .sort();
        const result = defaultParticipants(state, date);
        expect(result.date).toBe(date);
        expect(result.memberIds).toEqual(expected);
        expect(activeMemberIds(state, date)).toEqual(expected);
        expect(result.split).toEqual(
          expected.length === 0
            ? null
            : {
                method: 'equal',
                inputs: { participants: expected.map((member_id) => ({ member_id })) },
              },
        );
        // An expense that names exactly those members names no inactive member.
        const lines = expected.map((member_id) => ({ member_id }));
        expect(
          inactiveMembersIn(state, { expense_date: date, payers: lines, shares: lines }),
        ).toEqual([]);
      }),
      fcParams(),
    );
  });
});

describe(
  'roster properties: periodChangeImpact is read-only (D14, F06-A4)',
  { timeout: 300_000 },
  () => {
    const nextPeriods = fc.array(
      fc.record({
        join: fc.integer({ min: -20, max: 40 }),
        length: fc.integer({ min: 0, max: 30 }),
        gap: fc.integer({ min: 1, max: 30 }),
        open: fc.boolean(),
      }),
      { minLength: 1, maxLength: 3 },
    );

    function toPeriods(
      rows: readonly { join: number; length: number; gap: number; open: boolean }[],
    ): MemberPeriod[] {
      const out: MemberPeriod[] = [];
      let at = rows[0]?.join ?? 0;
      rows.forEach((r, i) => {
        const last = i === rows.length - 1;
        out.push({
          join_date: dateAt(at),
          leave_date: last && r.open ? null : dateAt(at + r.length),
        });
        at += r.length + r.gap;
      });
      return out;
    }

    it('never changes the state, and reports the balance and flags as the log says', () => {
      fc.assert(
        fc.property(steps(25), fc.nat(), nextPeriods, (program, pick, rows) => {
          const { state } = runProgram(program);
          const ids = Object.keys(state.members);
          const memberId = ids[pick % ids.length] as string;
          const periods = toPeriods(rows);
          const snapshot = structuredClone(state);
          deepFreeze(state);
          const impact = periodChangeImpact(state, memberId, periods, '9999-12-31');
          expect(state).toEqual(snapshot);
          expect(validateStateInvariants(state)).toEqual([]);
          // Repeating gives the same answer.
          expect(periodChangeImpact(state, memberId, periods, '9999-12-31')).toEqual(impact);
          expect(impact.memberId).toBe(memberId);
          expect(impact.balance).toBe(computeBalances(everyExpense(state)).get(memberId) ?? 0);
          const open = periods.some((p) => p.leave_date === null);
          expect(impact.leavesWithBalance).toBe(!open && impact.balance !== 0);
          // Flags: live expenses that name the member on a date outside the new periods.
          const before = state.members[memberId]!.data.periods;
          const expected = Object.values(state.expenses)
            .filter(
              (e) =>
                !e.deleted &&
                !isActiveIn(periods, e.data.expense_date) &&
                (e.data.payers.some((p) => p.member_id === memberId) ||
                  e.data.shares.some((s) => s.member_id === memberId)),
            )
            .map((e) => [e.id, isActiveIn(before, e.data.expense_date)] as const);
          expect(impact.flagged.map((f) => [f.expenseId, f.wasActive] as const).sort()).toEqual(
            expected.sort(),
          );
        }),
        fcParams(),
      );
    });
  },
);

describe('roster properties: preset rescale (P21, section 6.3)', { timeout: 300_000 }, () => {
  /** Percent or weight preset over a subset of the roster ids. */
  const presetFor = (ids: readonly string[]) =>
    fc
      .record({
        method: fc.constantFrom('percent', 'weight'),
        rows: fc.uniqueArray(
          fc.record({ member: fc.constantFrom(...ids), weight: fc.integer({ min: 0, max: 1000 }) }),
          { selector: (r) => r.member, minLength: 1, maxLength: ids.length },
        ),
      })
      .filter(({ rows }) => rows.some((r) => r.weight > 0))
      .map(({ method, rows }) => {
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
          rows.map((r) => r.member),
          rows.map((r) => r.weight),
        );
        return PresetSplit.parse({
          method,
          inputs: {
            participants: rows.map((r, i) => ({ member_id: r.member, basis_points: bp[i] })),
          },
        });
      });

  const amountArb = fc
    .integer({ min: -9_999_999_999_999, max: 9_999_999_999_999 })
    .filter((a) => a !== 0);

  it('P21: shares sum to the total and members not active on the date get 0', () => {
    fc.assert(
      fc.property(
        rosterMembers.chain((members) =>
          fc.tuple(fc.constant(members), presetFor(members.map((m) => m.id)), dayNumber, amountArb),
        ),
        ([members, preset, n, amount]) => {
          const date = dateAt(n);
          const state = rosterState(members);
          const active = activeMemberIds(state, date);
          const saved = structuredClone(preset);
          const result = applyPresetSplit(preset, amount, 'GBP', active);
          expect(preset).toEqual(saved); // the saved preset never changes
          // With nobody active the preset cannot apply.
          expect(result.ok ? 'ok' : result.error.code).toBe(
            active.length === 0 ? 'NO_ACTIVE_MEMBERS' : 'ok',
          );
          if (!result.ok) return;
          expect(result.shares.reduce((a, s) => a + s.amount, 0)).toBe(amount);
          const share = new Map(result.shares.map((s) => [s.member_id as string, s.amount]));
          for (const m of members.filter((x) => !active.includes(x.id))) {
            expect(share.get(m.id) ?? 0).toBe(0);
          }
          // The produced split names only active members, and a percent split still sums to 100%.
          const named =
            result.split.method === 'equal'
              ? result.split.inputs.participants
              : result.split.method === 'percent' || result.split.method === 'weight'
                ? result.split.inputs.participants
                : [];
          for (const p of named) expect(active).toContain(p.member_id);
          const basisPoints =
            result.split.method === 'percent'
              ? result.split.inputs.participants.reduce((a, p) => a + p.basis_points, 0)
              : 10_000;
          expect(basisPoints).toBe(10_000);
          // Dropped members: one warning for each preset member that is not active.
          const dropped = result.warnings
            .filter((w) => w.code === 'MEMBER_DROPPED')
            .map((w) => w.memberId);
          const presetIds = preset.inputs.participants.map((p) => p.member_id as string);
          expect([...dropped].sort()).toEqual(
            presetIds.filter((id) => !active.includes(id)).sort(),
          );
        },
      ),
      fcParams(),
    );
  });
});

describe('roster properties: pro-rata (P22, section 6.4)', { timeout: 300_000 }, () => {
  const BILL = uid(KIND.entity, 100);
  const makeBill = (ids: readonly string[], amount: number) =>
    RecurringCreatedPayload.parse({
      title: 'Rent',
      amount,
      currency: 'GBP',
      payer_member_id: ids[0],
      preset_id: null,
      split: { method: 'equal', inputs: { participants: ids.map((member_id) => ({ member_id })) } },
      category_id: uid(KIND.entity, 300),
      frequency: 'monthly',
      anchor_date: dateAt(0),
      day_of_month: null,
      end_date: null,
      pro_rata: true,
    });

  it('P22: 0 active days gives 0, and full-period members with equal weights differ by at most 1', () => {
    fc.assert(
      fc.property(
        rosterMembers,
        fc.integer({ min: 1, max: 9_999_999_999_999 }),
        fc.integer({ min: 0, max: 14 }),
        (all, amount, k) => {
          // Pro-rata ignores archive flags: it reads the periods only (section 6.1).
          const members: RosterMember[] = all.map((m) => ({ ...m, archived: false }));
          const ids = members.map((m) => m.id);
          const bill = makeBill(ids, amount);
          const date = k === 0 ? bill.anchor_date : nthMonthlyRun(k);
          const period = occurrencePeriod(bill, date);
          const days = new Map(
            members.map((m) => [m.id, activeDaysIn(m.periods, period.start, period.end)]),
          );
          const total = period.end >= period.start ? daysBetween(period.start, period.end) : 0;
          const build = () =>
            buildOccurrenceExpense({
              billId: BILL,
              bill,
              occurrenceDate: date,
              baseCurrency: 'GBP',
              roster: {
                activeMemberIds: ids.filter((id) => (days.get(id) ?? 0) > 0),
                activeDays: days,
              },
            });
          // It refuses only when nobody has an active day in the period.
          const nobody = [...days.values()].every((d) => d === 0);
          expect(codeOf(build, RecurrenceError) ?? 'built').toBe(
            nobody ? 'NO_ACTIVE_MEMBERS' : 'built',
          );
          if (nobody) return;
          const built = build();
          expect(validateExpenseInvariants(built.payload, { baseCurrency: 'GBP' })).toEqual([]);
          const share = new Map(built.payload.shares.map((s) => [s.member_id as string, s.amount]));
          expect([...share.values()].reduce((a, b) => a + b, 0)).toBe(amount);
          for (const [id] of [...days].filter(([, d]) => d === 0)) {
            expect(share.get(id) ?? 0).toBe(0);
          }
          const full = ids.filter((id) => days.get(id) === total);
          const fullShares = full.map((id) => share.get(id) ?? 0);
          const spread = full.length === 0 ? 0 : Math.max(...fullShares) - Math.min(...fullShares);
          expect(spread).toBeLessThanOrEqual(1);
        },
      ),
      fcParams(),
    );
  });
});

function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

/** The k-th monthly run of a bill anchored on 2027-01-01 (day 1 never clamps). */
function nthMonthlyRun(k: number): string {
  const month = k % 12;
  const year = 2027 + Math.floor(k / 12);
  return `${year}-${String(month + 1).padStart(2, '0')}-01`;
}
