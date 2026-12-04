import type { MemberPeriod } from '@balance/schema';
import { computeBalances, type BalanceSource } from '../balance/compute';
import { compareMemberIds } from '../money/allocate';
import { RosterError } from './errors';
import { isActiveIn, checkPeriods } from './periods';

/** How an expense names a member. */
export type RosterRole = 'payer' | 'participant';

/** One live expense that names a member on a date outside the member's new periods. */
export interface RosterFlag {
  readonly expenseId: string;
  readonly expenseDate: string;
  /** Lines that name the member: payer, participant (share line), or both. */
  readonly roles: readonly RosterRole[];
  /** True when the date was inside the member's periods before the change. */
  readonly wasActive: boolean;
}

/** What a period change means for the existing log. Nothing in it is changed (D14, F06-A4). */
export interface PeriodChangeImpact {
  readonly memberId: string;
  /** Balance of the member in base minor units now. A period change never changes it (6.5). */
  readonly balance: number;
  /** True when the change ends every period and the balance is not 0: the UI warns (6.5). */
  readonly leavesWithBalance: boolean;
  /**
   * Live expenses that name the member on a date outside the new periods, in expense date then
   * ID order. They stay as they are: history is never rewritten. The UI lists them, and the
   * entries with `wasActive` true are the ones this change makes inconsistent.
   */
  readonly flagged: readonly RosterFlag[];
}

/**
 * Checks a planned `member.period_changed` and reports its effect on existing expenses, for the
 * roster screen before it sends the event. Throws `UNKNOWN_MEMBER`, or a `checkPeriods` error
 * for invalid periods (I10). Existing expenses, shares and balances are never changed by a
 * period change (F06-A4); this only flags (data model section 4: entity events carry full state).
 * Settlements are not flagged: they are allowed with inactive members (6.5).
 * Cost: one pass over the expenses plus one balance computation.
 */
export function periodChangeImpact(
  state: BalanceSource,
  memberId: string,
  nextPeriods: readonly MemberPeriod[],
): PeriodChangeImpact {
  const member = state.members[memberId];
  if (member === undefined) {
    throw new RosterError('UNKNOWN_MEMBER', `unknown member ${memberId}`, memberId);
  }
  checkPeriods(nextPeriods, memberId);
  const before = member.data.periods;
  const flagged: RosterFlag[] = [];
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const date = expense.data.expense_date;
    if (isActiveIn(nextPeriods, date)) continue;
    const roles: RosterRole[] = [];
    if (expense.data.payers.some((p) => p.member_id === memberId)) roles.push('payer');
    if (expense.data.shares.some((s) => s.member_id === memberId)) roles.push('participant');
    if (roles.length === 0) continue;
    flagged.push({
      expenseId: expense.id,
      expenseDate: date,
      roles,
      wasActive: isActiveIn(before, date),
    });
  }
  flagged.sort((a, b) =>
    a.expenseDate === b.expenseDate
      ? compareMemberIds(a.expenseId, b.expenseId)
      : a.expenseDate < b.expenseDate
        ? -1
        : 1,
  );
  const balance = computeBalances(state).get(memberId) ?? 0;
  const leaves = nextPeriods.every((p) => p.leave_date !== null);
  return { memberId, balance, leavesWithBalance: leaves && balance !== 0, flagged };
}
