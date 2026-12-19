import type { ProjectionState } from '@balance/core';
import { formatShortDate } from '../../group/format';
import { inactiveOnDate } from './members';

/*
 * Who to offer when adding people to a split (boards AddExpenseAddPerson, AddExpenseAddMany,
 * AddExpenseMembers), and why a person in the split is not in the group on its date (board
 * AddExpenseExact).
 */

/** How many live expenses each member shares with `meId`. */
export function splitCounts(
  state: Pick<ProjectionState, 'expenses'>,
  meId: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const ids: string[] = expense.data.shares.filter((s) => s.amount !== 0).map((s) => s.member_id);
    if (!ids.includes(meId)) continue;
    for (const id of ids) if (id !== meId) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Most often split with first; a tie keeps the order of `ids`. */
export function byOftenSplit(
  ids: readonly string[],
  counts: ReadonlyMap<string, number>,
): string[] {
  return ids
    .map((id, at) => ({ id, at, n: counts.get(id) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.at - b.at)
    .map((x) => x.id);
}

/** The members not in the split yet, most often split with first: the "Add a member" chips. */
export function addableMembers<T extends { id: string }>(
  members: readonly T[],
  included: readonly string[],
  counts: ReadonlyMap<string, number>,
): T[] {
  const out = members.filter((m) => !included.includes(m.id));
  const order = byOftenSplit(
    out.map((m) => m.id),
    counts,
  );
  return order.flatMap((id) => out.filter((m) => m.id === id));
}

/** Why a member is not in the group on `date`: the day they left before it, or null. */
export function leftBefore(
  state: Pick<ProjectionState, 'members'>,
  memberId: string,
  date: string,
): string | null {
  const member = Object.hasOwn(state.members, memberId) ? state.members[memberId] : undefined;
  if (member === undefined) return null;
  const periods = member.data.periods;
  if (periods.some((p) => p.join_date <= date && (p.leave_date === null || p.leave_date >= date))) {
    return null;
  }
  const ends = periods
    .map((p) => p.leave_date)
    .filter((d): d is string => d !== null && d < date)
    .sort();
  return ends.at(-1) ?? null;
}

/**
 * Of `ids`, those not in the group on `date`: the day they left ("5 Jun"), or null when they
 * had not joined yet. The split and the Paid by card show it as a red line under the name.
 */
export function absentOn(
  state: ProjectionState,
  date: string,
  ids: readonly string[],
  today: string,
): ReadonlyMap<string, string | null> {
  return new Map(
    inactiveOnDate(state, date, ids).map((id) => {
      const left = leftBefore(state, id, date);
      return [id, left === null ? null : formatShortDate(left, today)] as const;
    }),
  );
}
