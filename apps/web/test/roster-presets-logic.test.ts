import { RosterError } from '@balance/core';
import { afterEach, describe, expect, it } from 'vitest';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/expense-draft';
import { defaultParticipantIds, inactiveOnDate } from '../src/features/expenses/members';
import { applyPresetToExpense, livePresets, presetNameProblem } from '../src/features/presets';
import { createPreset } from '../src/features/presets/actions';
import { periodChangeImpact } from '@balance/core';
import { lastDayOf, memberStatus, planPeriods } from '../src/features/roster';
import { loadState } from '../src/group/local';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';
afterEach(resetAll);

async function flat() {
  const g = await seedBalancesGroup({
    names: ['Ana', 'Ben', 'Chloe'],
    expenses: [
      {
        title: 'Dinner',
        date: '2025-11-20',
        payers: { Ana: 3000 },
        shares: { Ana: 1000, Ben: 1000, Chloe: 1000 },
      },
    ],
  });
  const who = { groupId: g.groupId, memberId: g.ids.Ana as string };
  return { ...g, who, state: await loadState(g.groupId) };
}

describe('last day edit', () => {
  it('plans a new last day, a removal, and refuses an open period', async () => {
    const { state, ids } = await flat();
    const chloe = state.members[ids.Chloe as string];
    if (chloe === undefined) throw new Error('no member');
    expect(lastDayOf(chloe.data.periods) !== null).toBe(false);
    expect(() => planPeriods(chloe, 'editLeave', '2025-12-01')).toThrow(RosterError);

    const left = planPeriods(chloe, 'leave', '2025-11-15');
    const gone = { ...chloe, data: { ...chloe.data, periods: left.periods } };
    expect(lastDayOf(gone.data.periods) !== null).toBe(true);
    expect(lastDayOf(gone.data.periods)).toBe('2025-11-15');
    const moved = planPeriods(gone, 'editLeave', '2025-12-01');
    expect(moved).toMatchObject({ kind: 'editLeave', date: '2025-12-01' });
    expect(moved.periods).toEqual([{ join_date: '2025-09-01', leave_date: '2025-12-01' }]);
    expect(planPeriods(gone, 'editLeave', null).periods).toEqual([
      { join_date: '2025-09-01', leave_date: null },
    ]);
  });
});

describe('member status', () => {
  it('names active, upcoming and left members, with the last day inclusive', async () => {
    const { state, ids } = await flat();
    const chloe = state.members[ids.Chloe as string];
    if (chloe === undefined) throw new Error('no member');
    expect(memberStatus(chloe, '2025-10-01')).toEqual({ kind: 'active', lastDay: null });
    expect(memberStatus(chloe, '2025-08-01')).toEqual({ kind: 'upcoming', joins: '2025-09-01' });
    const left = planPeriods(chloe, 'leave', '2025-11-15');
    const changed = { ...chloe, data: { ...chloe.data, periods: left.periods } };
    expect(memberStatus(changed, '2025-11-15')).toEqual({ kind: 'active', lastDay: '2025-11-15' });
    expect(memberStatus(changed, '2025-11-16')).toEqual({ kind: 'left', lastDay: '2025-11-15' });
    expect(memberStatus({ ...changed, archived: true }, '2025-11-16')).toEqual({
      kind: 'archived',
    });
  });

  it('plans a leave and a rejoin with core and passes RosterError codes on', async () => {
    const { state, ids } = await flat();
    const chloe = state.members[ids.Chloe as string];
    if (chloe === undefined) throw new Error('no member');
    expect(() => planPeriods(chloe, 'rejoin', '2025-12-01')).toThrow(RosterError);
    expect(() => planPeriods(chloe, 'leave', '2025-01-01')).toThrow(
      expect.objectContaining({ code: 'LEAVE_BEFORE_JOIN' }),
    );
  });

  it('reports the impact of a leave: balance stays, later expenses are flagged', async () => {
    const { state, ids } = await flat();
    const chloe = state.members[ids.Chloe as string];
    if (chloe === undefined) throw new Error('no member');
    const impact = periodChangeImpact(
      state,
      chloe.id,
      planPeriods(chloe, 'leave', '2025-11-15').periods,
    );
    expect(impact.balance).toBe(-1000);
    expect(impact.leavesWithBalance).toBe(true);
    expect(impact.flagged.map((f) => [f.expenseDate, f.wasActive])).toEqual([['2025-11-20', true]]);
  });
});

describe('default participants and soft warning', () => {
  it('uses core roster rules, and an invalid date gives no members', async () => {
    const { state, ids } = await flat();
    expect(defaultParticipantIds(state, '2025-09-01')).toHaveLength(3);
    expect(defaultParticipantIds(state, '2025-08-31')).toEqual([]);
    expect(defaultParticipantIds(state, '')).toEqual([]);
    expect(inactiveOnDate(state, '2025-08-31', [ids.Ana as string])).toEqual([ids.Ana]);
    expect(inactiveOnDate(state, '', [ids.Ana as string])).toEqual([]);
  });
});

describe('presets', () => {
  it('applies a preset to the members active on the date and keeps preset_id', async () => {
    const g = await flat();
    const id = await createPreset(g.who, {
      name: 'Three way',
      split: {
        method: 'weight',
        inputs: {
          participants: [
            { member_id: g.ids.Ana as never, thousandths: 2000 },
            { member_id: g.ids.Chloe as never, thousandths: 1000 },
          ],
        },
      },
    });
    const state = await loadState(g.groupId);
    const preset = state.presets[id];
    if (preset === undefined) throw new Error('no preset');
    expect(livePresets(state)).toHaveLength(1);
    expect(presetNameProblem('three WAY', state, null)).toBe('duplicate');
    expect(presetNameProblem('three WAY', state, id)).toBeNull();

    const early = applyPresetToExpense(preset, {
      state,
      date: '2025-08-01',
      total: 3000,
      currency: 'GBP',
    });
    expect(early).toMatchObject({ ok: false, error: { code: 'NO_ACTIVE_MEMBERS' } });

    const applied = applyPresetToExpense(preset, {
      state,
      date: '2025-10-01',
      total: null,
      currency: 'GBP',
    });
    if (!applied.ok) throw new Error('preset not applied');

    const draft = {
      ...newExpenseDraft({
        date: '2025-10-01',
        payerId: g.ids.Ana as string,
        participantIds: [g.ids.Ana as string],
      }),
      title: 'Bill',
      amount: '30.00',
      presetId: id,
      split: applied.split,
    };
    const payload = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: Object.keys(state.members),
    });
    expect(payload.preset_id).toBe(id);
    expect(payload.shares.map((s) => s.amount)).toEqual([2000, 1000]);
  });
});
