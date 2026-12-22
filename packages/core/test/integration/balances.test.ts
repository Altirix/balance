import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  computeBalances,
  expenseMemberIds,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';
import { KIND } from '../projection/builders';
import { fcParams } from '../support/fc-config';
import {
  activeMemberIds,
  buildExpense,
  canonicalMemberIds,
  eventOf,
  expenseSpec,
  groupHistory,
  HistoryBuilder,
  historyStep,
  planStep,
  refundableExpenseSpec,
  refundPayload,
} from '../support/group-history';
import { addSettlement, balanceEntries, sides } from './helpers';

/** Balances from the stored records alone, using the formula of section 5.1. */
function oracle(state: ProjectionState): Map<string, bigint> {
  const out = new Map<string, bigint>(Object.keys(state.members).map((id) => [id, 0n]));
  const add = (id: string, delta: number) => out.set(id, (out.get(id) ?? 0n) + BigInt(delta));
  for (const e of Object.values(state.expenses)) {
    if (e.deleted) continue;
    for (const p of e.data.payers) add(p.member_id, p.base_amount);
    for (const s of e.data.shares) add(s.member_id, -s.base_amount);
  }
  for (const s of Object.values(state.settlements)) {
    if (s.deleted) continue;
    add(s.data.from_member_id, s.data.base_amount);
    add(s.data.to_member_id, -s.data.base_amount);
  }
  return out;
}

function namedInLiveRecords(state: ProjectionState): Set<string> {
  const named = new Set<string>();
  for (const e of Object.values(state.expenses)) {
    if (!e.deleted) for (const id of expenseMemberIds(e.data)) named.add(id);
  }
  for (const s of Object.values(state.settlements)) {
    if (!s.deleted) {
      named.add(s.data.from_member_id);
      named.add(s.data.to_member_id);
    }
  }
  return named;
}

function expectUnchangedExcept(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
  moved: ReadonlyMap<string, number>,
): void {
  expect([...after.keys()]).toEqual([...before.keys()]);
  for (const [id, value] of before) {
    expect(after.get(id)).toBe(value + (moved.get(id) ?? 0));
  }
}

describe('whole-group history: balances', () => {
  it('P12 balances sum to exactly 0 and match the formula of section 5.1', () => {
    fc.assert(
      fc.property(groupHistory, (h) => {
        const balances = computeBalances(everyExpense(h.state));
        let sum = 0n;
        for (const v of balances.values()) sum += BigInt(v);
        expect(sum).toBe(0n);
        const expected = oracle(h.state);
        expect([...balances.keys()]).toEqual(h.memberIds);
        for (const [id, value] of balances) expect(BigInt(value)).toBe(expected.get(id));
      }),
      fcParams(),
    );
  });

  it('P14 a partial settlement of x moves exactly the debtor by +x and the creditor by -x', () => {
    fc.assert(
      fc.property(
        groupHistory,
        fc.nat(),
        fc.nat(),
        fc.integer({ min: 1, max: 100 }),
        (h, a, b, frac) => {
          const before = computeBalances(everyExpense(h.state));
          const { debtors, creditors } = sides(before);
          fc.pre(debtors.length > 0 && creditors.length > 0);
          const from = debtors[a % debtors.length] as string;
          const to = creditors[b % creditors.length] as string;
          const room = Math.min(-(before.get(from) as number), before.get(to) as number);
          const x = Math.max(1, Math.floor((room * frac) / 100));
          const builder = HistoryBuilder.resume(h.events);
          addSettlement(builder, from, to, x);
          const after = computeBalances(everyExpense(builder.state));
          expectUnchangedExcept(
            before,
            after,
            new Map([
              [from, x],
              [to, -x],
            ]),
          );
          // A partial amount never flips a sign.
          expect(after.get(from) as number).toBeLessThanOrEqual(0);
          expect(after.get(to) as number).toBeGreaterThanOrEqual(0);
        },
      ),
      fcParams(),
    );
  });

  it('P14 any settlement, over-payment included, moves only its two members', () => {
    fc.assert(
      fc.property(
        groupHistory,
        fc.nat(),
        fc.nat(),
        fc.integer({ min: 1, max: 20_000_000 }),
        (h, a, b, x) => {
          const before = computeBalances(everyExpense(h.state));
          const ids = canonicalMemberIds(h.state);
          const from = ids[a % ids.length] as string;
          const to = ids[(a + 1 + (b % (ids.length - 1))) % ids.length] as string;
          const builder = HistoryBuilder.resume(h.events);
          addSettlement(builder, from, to, x);
          expectUnchangedExcept(
            before,
            computeBalances(everyExpense(builder.state)),
            new Map([
              [from, x],
              [to, -x],
            ]),
          );
        },
      ),
      fcParams(),
    );
  });

  it('P13 deleting an expense or settlement and rolling back the delete restores the balances', () => {
    fc.assert(
      fc.property(groupHistory, fc.boolean(), fc.nat(), (h, useExpense, pick) => {
        const ids = Object.keys(useExpense ? h.state.expenses : h.state.settlements);
        fc.pre(ids.length > 0);
        const id = ids[pick % ids.length] as string;
        const type = useExpense ? 'expense' : 'settlement';
        const before = balanceEntries(h.state);
        const wasDeleted = (h.state[`${type}s`][id] as { deleted: boolean }).deleted;
        const previous = (h.state.history[id] ?? []).filter((r) => r.direct).at(-1);
        expect(previous).toBeDefined();

        const builder = HistoryBuilder.resume(h.events);
        builder.add(id, eventOf(`${type}.deleted`, type, {}));
        const deleted = builder.state[`${type}s`][id] as { deleted: boolean };
        expect(deleted.deleted).toBe(true);
        builder.add(
          id,
          eventOf('entity.rolled_back', type, { target_event_id: previous?.record.lastEventId }),
        );
        expect(balanceEntries(builder.state)).toEqual(before);
        expect((builder.state[`${type}s`][id] as { deleted: boolean }).deleted).toBe(wasDeleted);

        // The restore event is another way back, when the entity was live before.
        if (wasDeleted) return;
        const other = HistoryBuilder.resume(h.events);
        other.add(id, eventOf(`${type}.deleted`, type, {}));
        other.add(id, eventOf(`${type}.restored`, type, {}));
        expect(balanceEntries(other.state)).toEqual(before);
      }),
      fcParams(),
    );
  });

  it('P13 an expense and its exact refund leave all balances unchanged', () => {
    fc.assert(
      fc.property(groupHistory, refundableExpenseSpec, (h, spec) => {
        const builder = HistoryBuilder.resume(h.events);
        const before = balanceEntries(builder.state);
        const built = buildExpense(builder.state, spec, builder.fresh).payload;
        builder.add(builder.fresh(KIND.entity), eventOf('expense.created', 'expense', built));
        const refund = refundPayload(built, canonicalMemberIds(builder.state));
        // Section 2.6: the refund shares are the mirror of the original shares.
        const byMember = new Map(built.shares.map((s) => [s.member_id, s.amount]));
        for (const s of refund.shares) expect(s.amount).toBe(0 - (byMember.get(s.member_id) ?? 0));
        builder.add(builder.fresh(KIND.entity), eventOf('expense.created', 'expense', refund));
        expect(balanceEntries(builder.state)).toEqual(before);
      }),
      fcParams(),
    );
  });

  it('two events on different entities commute with respect to the final balances', () => {
    fc.assert(
      fc.property(groupHistory, historyStep, historyStep, (h, first, second) => {
        const planner = HistoryBuilder.resume(h.events);
        const p1 = planStep(planner.state, first, planner.fresh);
        const p2 = planStep(planner.state, second, planner.fresh);
        fc.pre(p1 !== undefined && p2 !== undefined && p1.entityId !== p2.entityId);
        if (p1 === undefined || p2 === undefined) return;
        const forward = HistoryBuilder.resume(h.events);
        forward.addPlanned(p1);
        forward.addPlanned(p2);
        const backward = HistoryBuilder.resume(h.events);
        backward.addPlanned(p2);
        backward.addPlanned(p1);
        expect(balanceEntries(backward.state)).toEqual(balanceEntries(forward.state));
      }),
      fcParams(),
    );
  });

  it('two new expenses commute with respect to the final balances', () => {
    fc.assert(
      fc.property(groupHistory, expenseSpec, expenseSpec, (h, first, second) => {
        const forward = HistoryBuilder.resume(h.events);
        const a = buildExpense(forward.state, first, forward.fresh).payload;
        const b = buildExpense(forward.state, second, forward.fresh).payload;
        const idA = forward.fresh(KIND.entity);
        const idB = forward.fresh(KIND.entity);
        forward.add(idA, eventOf('expense.created', 'expense', a));
        forward.add(idB, eventOf('expense.created', 'expense', b));
        const backward = HistoryBuilder.resume(h.events);
        backward.add(idB, eventOf('expense.created', 'expense', b));
        backward.add(idA, eventOf('expense.created', 'expense', a));
        expect(balanceEntries(backward.state)).toEqual(balanceEntries(forward.state));
      }),
      fcParams(),
    );
  });
});

describe('whole-group history: roster', () => {
  it('leaving, archiving or renaming a member does not change any balance', () => {
    fc.assert(
      fc.property(
        groupHistory,
        fc.nat(),
        fc.option(fc.integer({ min: 0, max: 200 }), { nil: null }),
        (h, pick, len) => {
          const builder = HistoryBuilder.resume(h.events);
          const before = balanceEntries(builder.state);
          const events = [
            planStep(builder.state, { kind: 'leave', pick, len }, builder.fresh),
            planStep(builder.state, { kind: 'archive', pick }, builder.fresh),
          ];
          for (const planned of events) {
            expect(planned).toBeDefined();
            if (planned !== undefined) builder.addPlanned(planned);
          }
          const id = canonicalMemberIds(builder.state)[pick % h.memberIds.length] as string;
          builder.add(
            id,
            eventOf('member.updated', 'member', { name: 'Renamed', payment_handles: [] }),
          );
          expect(balanceEntries(builder.state)).toEqual(before);
        },
      ),
      fcParams(),
    );
  });

  it('a default expense never names a member who is inactive on its date', () => {
    fc.assert(
      fc.property(
        groupHistory,
        expenseSpec.map((spec) => ({ ...spec, manual: false })),
        (h, spec) => {
          const builder = HistoryBuilder.resume(h.events);
          const active = activeMemberIds(builder.state, spec.day);
          fc.pre(active.length > 0);
          const before = computeBalances(everyExpense(builder.state));
          const built = buildExpense(builder.state, spec, builder.fresh).payload;
          const named = new Set(expenseMemberIds(built));
          const inactive = canonicalMemberIds(builder.state).filter((id) => !active.includes(id));
          for (const id of inactive) expect(named.has(id)).toBe(false);
          builder.add(builder.fresh(KIND.entity), eventOf('expense.created', 'expense', built));
          const after = computeBalances(everyExpense(builder.state));
          // Every member that the expense does not name, inactive ones included, keeps its balance.
          for (const [id, value] of [...before].filter(([key]) => !named.has(key))) {
            expect(after.get(id)).toBe(value);
          }
        },
      ),
      fcParams(),
    );
  });

  it('a member who is in no live expense or settlement has balance 0', () => {
    fc.assert(
      fc.property(groupHistory, (h) => {
        const named = namedInLiveRecords(h.state);
        const balances = computeBalances(everyExpense(h.state));
        for (const id of h.memberIds.filter((key) => !named.has(key))) {
          expect(balances.get(id)).toBe(0);
        }
        // Deleting every live expense and settlement leaves everybody at 0.
        const builder = HistoryBuilder.resume(h.events);
        const live = (r: ExpenseRecord | { deleted: boolean }) => !r.deleted;
        for (const [id, e] of Object.entries(builder.state.expenses)) {
          if (live(e)) builder.add(id, eventOf('expense.deleted', 'expense', {}));
        }
        for (const [id, s] of Object.entries(builder.state.settlements)) {
          if (live(s)) builder.add(id, eventOf('settlement.deleted', 'settlement', {}));
        }
        for (const [, value] of computeBalances(everyExpense(builder.state))) expect(value).toBe(0);
      }),
      fcParams(),
    );
  });
});
