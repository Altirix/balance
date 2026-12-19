import type { ProjectionState } from '@balance/core';

/*
 * Who to offer when adding people to a split (boards AddExpenseAddPerson, AddExpenseAddMany,
 * AddExpenseMembers), and why a person in the split is not in the group on its date (board
 * AddExpenseExact).
 */

/** How many expenses each member shares with `meId` (both have a share), not counting deleted ones. */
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

/** `ids` with the members most often split with first; a tie keeps the order of `ids`. */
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

/** A person the add chips and the "Add to the split" sheet offer. */
export interface PersonChip {
  id: string;
  name: string;
  /** Avatar tone: their place in join order. */
  tone: number;
  /** How many expenses they share with you (the sheet's "Split with you N times"). */
  count: number;
}

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

/** The chips of `members`, in their order. */
export function personChips(
  members: readonly { id: string; name: string }[],
  tones: ReadonlyMap<string, number>,
  counts: ReadonlyMap<string, number> = NO_COUNTS,
): PersonChip[] {
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    tone: tones.get(m.id) ?? 0,
    count: counts.get(m.id) ?? 0,
  }));
}
