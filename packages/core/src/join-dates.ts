import type { MemberPeriod } from '@balance/schema';
import { compareMemberIds } from './money/allocate';
import type { ProjectionState } from './projection/state';
import { setJoinDate, sortPeriods } from './roster';

/**
 * Join dates that history says are too late. An import or an old group can hold expenses and
 * payments that name a member before their first join date, so every one of them shows "not
 * active". The fix moves the first join date back to the member's first use. A use that falls in
 * a gap between two periods is left alone: the member left on purpose.
 */

/** The parts of the projection that the first-use scan reads. */
export type JoinDateSource = Pick<
  ProjectionState,
  'members' | 'expenses' | 'settlements' | 'batches'
>;

/** One member whose first join date comes after the first expense or payment that names them. */
export interface JoinDateFix {
  readonly memberId: string;
  /** First join date now. */
  readonly from: string;
  /** Date of the first expense or payment that names the member. */
  readonly to: string;
  /** The full list of periods with the first join date moved back to `to`. */
  readonly periods: readonly MemberPeriod[];
}

/** Keeps the earliest date of each member. */
function noteUse(first: Map<string, string>, memberId: string, date: string): void {
  const known = first.get(memberId);
  if (known === undefined || date < known) first.set(memberId, date);
}

/**
 * The first date on which each member pays, shares or is part of a payment, over live expenses
 * and payments. With `batchId`, only the entities that batch created count.
 */
export function firstUseByMember(state: JoinDateSource, batchId?: string): Map<string, string> {
  const inBatch =
    batchId === undefined
      ? null
      : new Set((state.batches[batchId]?.entities ?? []).map((ref) => ref.id));
  const counts = (id: string) => inBatch === null || inBatch.has(id);
  const first = new Map<string, string>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted || !counts(expense.id)) continue;
    const { payers, shares, expense_date: date } = expense.data;
    for (const line of [...payers, ...shares]) noteUse(first, line.member_id, date);
  }
  for (const settlement of Object.values(state.settlements)) {
    if (settlement.deleted || !counts(settlement.id)) continue;
    const { from_member_id: from, to_member_id: to, settled_date: date } = settlement.data;
    noteUse(first, from, date);
    noteUse(first, to, date);
  }
  return first;
}

/**
 * Members (not archived) whose first join date is after their first use, in canonical member
 * order. With `batchId`, only that import batch's expenses and payments count.
 */
export function joinDateFixes(state: JoinDateSource, batchId?: string): JoinDateFix[] {
  const fixes: JoinDateFix[] = [];
  for (const [memberId, firstUse] of firstUseByMember(state, batchId)) {
    const member = state.members[memberId];
    if (member === undefined || member.archived) continue;
    const [earliest] = sortPeriods(member.data.periods);
    if (earliest === undefined || firstUse >= earliest.join_date) continue;
    fixes.push({
      memberId,
      from: earliest.join_date,
      to: firstUse,
      periods: setJoinDate(member.data.periods, firstUse, memberId),
    });
  }
  return fixes.sort((a, b) => compareMemberIds(a.memberId, b.memberId));
}
