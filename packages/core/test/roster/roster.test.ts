import type { MemberPeriod } from '@balance/schema';
import { MAX_MEMBER_PERIODS } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  activeMemberIds,
  checkPeriods,
  computeBalances,
  defaultParticipants,
  inactiveMembersIn,
  isActiveIn,
  leavePeriods,
  periodChangeImpact,
  rejoinPeriods,
  RosterError,
  setJoinDate,
  setLeaveDate,
  validateMemberPeriods,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
} from '../projection/builders';
import { codeOfFor, thrownBy } from '../support/errors';

const codeOf = codeOfFor(RosterError);

const open = (join: string): MemberPeriod => ({ join_date: join, leave_date: null });
const closed = (join: string, leave: string): MemberPeriod => ({
  join_date: join,
  leave_date: leave,
});

/** Group of 01 Features F06: Ana all year, Ben until 30 April, Chi from 1 March. */
function featureGroup() {
  const { log, ana, ben } = flatGroup();
  const chi = uid(KIND.member, 3);
  log.add(chi, body('member.added', memberPayload('Chi', '2026-03-01')));
  log.add(ben, body('member.period_changed', { periods: [closed('2026-01-01', '2026-04-30')] }));
  return { log, ana, ben, chi };
}

describe('active periods (04 Algorithms section 6.1, D14)', () => {
  it('includes both the join date and the leave date', () => {
    const periods = [closed('2026-03-01', '2026-03-31')];
    expect(isActiveIn(periods, '2026-02-28')).toBe(false);
    expect(isActiveIn(periods, '2026-03-01')).toBe(true);
    expect(isActiveIn(periods, '2026-03-31')).toBe(true);
    expect(isActiveIn(periods, '2026-04-01')).toBe(false);
    expect(isActiveIn([open('2026-03-01')], '2099-12-31')).toBe(true);
  });

  it('handles a rejoin: two periods with a gap (F06-A5)', () => {
    const periods = [closed('2026-01-01', '2026-01-31'), open('2026-03-01')];
    expect(['2026-01-15', '2026-02-15', '2026-03-15'].map((d) => isActiveIn(periods, d))).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('lists the members active on a date in member ID order (F06 gantt)', () => {
    const { log, ana, ben, chi } = featureGroup();
    expect(activeMemberIds(log.state, '2026-02-15')).toEqual([ana, ben]);
    expect(activeMemberIds(log.state, '2026-04-30')).toEqual([ana, ben, chi]);
    expect(activeMemberIds(log.state, '2026-05-01')).toEqual([ana, chi]);
    expect(activeMemberIds(log.state, '2025-12-31')).toEqual([]);
  });

  it('never lists an archived member', () => {
    const { log, ana, ben } = flatGroup();
    log.add(ben, body('member.archived', { reason: 'manual' }));
    expect(activeMemberIds(log.state, '2026-02-01')).toEqual([ana]);
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    const { log } = flatGroup();
    expect(codeOf(() => activeMemberIds(log.state, '2026-2-1'))).toBe('DATE_INVALID');
  });
});

describe('default participants (D15, 04 Algorithms section 6.2)', () => {
  it('are the members active on the expense date, with an equal split', () => {
    const { log, ana, chi } = featureGroup();
    const d = defaultParticipants(log.state, '2026-05-20');
    expect(d.memberIds).toEqual([ana, chi]);
    expect(d.split).toEqual({
      method: 'equal',
      inputs: { participants: [{ member_id: ana }, { member_id: chi }] },
    });
  });

  it('follow move out and move in (05 User flows i)', () => {
    const { log, ana, ben } = flatGroup();
    const chloe = uid(KIND.member, 3);
    const dan = uid(KIND.member, 4);
    log.add(chloe, body('member.added', memberPayload('Chloe', '2026-01-01')));
    log.add(
      chloe,
      body('member.period_changed', { periods: [closed('2026-01-01', '2026-11-14')] }),
    );
    log.add(dan, body('member.added', memberPayload('Dan', '2026-11-16')));
    expect(defaultParticipants(log.state, '2026-11-20').memberIds).toEqual([ana, ben, dan]);
    expect(defaultParticipants(log.state, '2026-11-10').memberIds).toEqual([ana, ben, chloe]);
  });

  it('have no split when nobody is active', () => {
    const { log } = flatGroup();
    expect(defaultParticipants(log.state, '2025-06-01')).toEqual({
      date: '2025-06-01',
      memberIds: [],
      split: null,
    });
  });

  it('flags members of an expense who are not active on its date (6.5: allowed, UI warns)', () => {
    const { log, ana, ben, chi } = featureGroup();
    const lines = {
      expense_date: '2026-05-02',
      payers: [{ member_id: ben }],
      shares: [{ member_id: ana }, { member_id: chi }, { member_id: ben }],
    };
    expect(inactiveMembersIn(log.state, lines)).toEqual([ben]);
    expect(inactiveMembersIn(log.state, { ...lines, expense_date: '2026-02-01' })).toEqual([chi]);
  });
});

describe('period changes (I10)', () => {
  it('closes the open period on leave, inclusive of the leave date', () => {
    const next = leavePeriods([open('2026-01-01')], '2026-04-30');
    expect(next).toEqual([closed('2026-01-01', '2026-04-30')]);
    expect(leavePeriods([open('2026-01-01')], '2026-01-01')).toEqual([
      closed('2026-01-01', '2026-01-01'),
    ]);
  });

  it('refuses a leave before the join date', () => {
    expect(codeOf(() => leavePeriods([open('2026-03-01')], '2026-02-28'))).toBe(
      'LEAVE_BEFORE_JOIN',
    );
    expect(codeOf(() => checkPeriods([closed('2026-03-01', '2026-02-28')]))).toBe(
      'LEAVE_BEFORE_JOIN',
    );
  });

  it('refuses a leave without an open period, and a rejoin with one', () => {
    expect(codeOf(() => leavePeriods([closed('2026-01-01', '2026-02-01')], '2026-03-01'))).toBe(
      'NO_OPEN_PERIOD',
    );
    expect(codeOf(() => rejoinPeriods([open('2026-01-01')], '2026-03-01'))).toBe('ALREADY_ACTIVE');
  });

  it('adds a second period on rejoin, after the last leave date only', () => {
    const left = [closed('2026-01-01', '2026-01-31')];
    expect(rejoinPeriods(left, '2026-03-01')).toEqual([...left, open('2026-03-01')]);
    expect(codeOf(() => rejoinPeriods(left, '2026-01-31'))).toBe('PERIODS_OVERLAP');
    expect(codeOf(() => rejoinPeriods(left, '2025-06-01'))).toBe('PERIODS_OVERLAP');
  });

  it('counts a rejoin on the leave date as an overlap, in the UI check and in the fold', () => {
    const sameDay = [closed('2026-01-01', '2026-03-31'), open('2026-03-31')];
    const nextDay = [closed('2026-01-01', '2026-03-31'), open('2026-04-01')];
    expect(codeOf(() => checkPeriods(sameDay))).toBe('PERIODS_OVERLAP');
    expect(validateMemberPeriods(sameDay).map((v) => v.invariant)).toEqual(['I10']);
    expect(codeOf(() => checkPeriods(nextDay))).toBeUndefined();
    expect(validateMemberPeriods(nextDay)).toEqual([]);
  });

  it('checks the period count and date format', () => {
    expect(codeOf(() => checkPeriods([]))).toBe('NO_PERIODS');
    const many = Array.from({ length: MAX_MEMBER_PERIODS }, (_, i) => {
      const day = String(1 + (i % 28)).padStart(2, '0');
      const year = 2030 + Math.floor(i / 28);
      return closed(`${year}-01-${day}`, `${year}-01-${day}`);
    });
    expect(codeOf(() => checkPeriods(many))).toBeUndefined();
    expect(codeOf(() => rejoinPeriods(many, '2099-01-01'))).toBe('TOO_MANY_PERIODS');
    expect(codeOf(() => checkPeriods([open('2026-13-01')]))).toBe('DATE_INVALID');
    expect(codeOf(() => leavePeriods([open('2026-01-01')], 'tomorrow'))).toBe('DATE_INVALID');
  });

  it('never changes its input', () => {
    const input = Object.freeze([Object.freeze(open('2026-01-01'))]);
    leavePeriods(input, '2026-02-01');
    expect(input).toEqual([open('2026-01-01')]);
  });
});

describe('setLeaveDate', () => {
  const two = [closed('2026-01-01', '2026-01-31'), closed('2026-03-01', '2026-03-31')];

  it('moves the leave date of the latest closed period only', () => {
    expect(setLeaveDate(two, '2026-04-15')).toEqual([two[0], closed('2026-03-01', '2026-04-15')]);
    expect(setLeaveDate(two, '2026-03-01')).toEqual([two[0], closed('2026-03-01', '2026-03-01')]);
  });

  it('clears the leave date, so the member is active again', () => {
    expect(setLeaveDate(two, null)).toEqual([two[0], open('2026-03-01')]);
  });

  it('sorts the result by join date', () => {
    expect(setLeaveDate([two[1] as MemberPeriod, two[0] as MemberPeriod], '2026-05-01')).toEqual([
      two[0],
      closed('2026-03-01', '2026-05-01'),
    ]);
  });

  it('refuses when the latest period is open or there is none', () => {
    expect(codeOf(() => setLeaveDate([open('2026-01-01')], '2026-02-01'))).toBe('NO_CLOSED_PERIOD');
    expect(codeOf(() => setLeaveDate([open('2026-01-01')], null))).toBe('NO_CLOSED_PERIOD');
    expect(
      codeOf(() => setLeaveDate([closed('2026-01-01', '2026-01-31'), open('2026-03-01')], null)),
    ).toBe('NO_CLOSED_PERIOD');
    expect(codeOf(() => setLeaveDate([], null))).toBe('NO_CLOSED_PERIOD');
  });

  it('refuses a bad date and a leave before the join date', () => {
    expect(codeOf(() => setLeaveDate(two, 'soon'))).toBe('DATE_INVALID');
    expect(codeOf(() => setLeaveDate(two, '2026-02-28'))).toBe('LEAVE_BEFORE_JOIN');
  });

  it('puts the error on the member', () => {
    const error = thrownBy(() => setLeaveDate([open('2026-01-01')], null, 'm1'), RosterError);
    expect(error.memberId).toBe('m1');
  });

  it('never changes its input', () => {
    const input = Object.freeze([Object.freeze(closed('2026-01-01', '2026-02-01'))]);
    setLeaveDate(input, null);
    expect(input).toEqual([closed('2026-01-01', '2026-02-01')]);
  });
});

describe('setJoinDate', () => {
  const two = [closed('2026-02-01', '2026-02-20'), open('2026-04-01')];

  it('moves the first join date, earlier or later, and keeps the other periods', () => {
    expect(setJoinDate(two, '2026-01-10')).toEqual([closed('2026-01-10', '2026-02-20'), two[1]]);
    expect(setJoinDate(two, '2026-02-20')).toEqual([closed('2026-02-20', '2026-02-20'), two[1]]);
  });

  it('refuses a bad date, a join after the last day, and a member without periods', () => {
    expect(codeOf(() => setJoinDate(two, 'soon'))).toBe('DATE_INVALID');
    expect(codeOf(() => setJoinDate(two, '2026-02-21'))).toBe('LEAVE_BEFORE_JOIN');
    expect(codeOf(() => setJoinDate([], '2026-01-01'))).toBe('NO_PERIODS');
  });
});

describe('a leave keeps history and balances (F06-A4, 04 Algorithms section 6.5)', () => {
  function withExpenses() {
    const { log, ana, ben } = flatGroup();
    const march = uid(KIND.entity, 1);
    const may = uid(KIND.entity, 2);
    const two = (amount: number): [string, number][] => [
      [ana, amount / 2],
      [ben, amount / 2],
    ];
    log.add(
      march,
      body('expense.created', expensePayload(3000, ana, two(3000), { expense_date: '2026-03-10' })),
    );
    log.add(
      may,
      body('expense.created', expensePayload(1000, ben, two(1000), { expense_date: '2026-05-10' })),
    );
    return { log, ana, ben, march, may };
  }

  it('flags expenses outside the new periods without changing them', () => {
    const { log, ben, march, may } = withExpenses();
    const next = leavePeriods(log.state.members[ben]?.data.periods ?? [], '2026-04-30');
    const impact = periodChangeImpact(log.state, ben, next, '2026-12-31');
    expect(impact).toEqual({
      memberId: ben,
      balance: -1000,
      leavesWithBalance: true,
      flagged: [
        {
          expenseId: may,
          expenseDate: '2026-05-10',
          roles: ['payer', 'participant'],
          wasActive: true,
        },
      ],
    });
    expect(impact.flagged.map((f) => f.expenseId)).not.toContain(march);
  });

  it('keeps the balance and every expense when the leave is applied', () => {
    const { log, ana, ben } = withExpenses();
    const before = computeBalances(everyExpense(log.state));
    const expenses = log.state.expenses;
    log.add(ben, body('member.period_changed', { periods: [closed('2026-01-01', '2026-04-30')] }));
    expect(computeBalances(everyExpense(log.state))).toEqual(before);
    expect(log.state.expenses).toBe(expenses);
    expect(before.get(ben)).toBe(-1000);
    // A settlement with the inactive member is allowed and settles the kept balance.
    log.add(uid(KIND.entity, 3), body('settlement.created', settlementPayload(ben, ana, 1000)));
    expect(computeBalances(everyExpense(log.state)).get(ben)).toBe(0);
    expect(validateStateInvariants(log.state)).toEqual([]);
  });

  it('flags a later join date too, and marks which entries were fine before', () => {
    const { log, ana, march } = withExpenses();
    const impact = periodChangeImpact(log.state, ana, [open('2026-04-01')], '2026-12-31');
    expect(impact.leavesWithBalance).toBe(false);
    expect(impact.flagged).toEqual([
      {
        expenseId: march,
        expenseDate: '2026-03-10',
        roles: ['payer', 'participant'],
        wasActive: true,
      },
    ]);
  });

  it('refuses an unknown member and invalid periods', () => {
    const { log, ben } = withExpenses();
    expect(
      codeOf(() =>
        periodChangeImpact(log.state, uid(KIND.member, 99), [open('2026-01-01')], '2026-12-31'),
      ),
    ).toBe('UNKNOWN_MEMBER');
    expect(
      codeOf(() =>
        periodChangeImpact(log.state, ben, [closed('2026-02-01', '2026-01-01')], '2026-12-31'),
      ),
    ).toBe('LEAVE_BEFORE_JOIN');
  });

  it('is refused by the projection too: no leave before join (I10)', () => {
    const { log, ben } = flatGroup();
    expect(() =>
      log.add(
        ben,
        body('member.period_changed', { periods: [open('2026-01-01'), open('2026-02-01')] }),
      ),
    ).toThrow(/I10/);
  });
});
