import type { MemberRecord, ProjectionState } from '@balance/core';

export interface MemberOption {
  id: string;
  name: string;
}

/** True when the member is active on `date`, inclusive on both ends (D14, D15). */
export function isActiveOn(member: MemberRecord, date: string): boolean {
  if (member.archived) return false;
  return member.data.periods.some(
    (p) => p.join_date <= date && (p.leave_date === null || p.leave_date >= date),
  );
}

/** Members in the order they were added. Member IDs are UUIDv7, so ID order is join order. */
function ordered(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Default participants for an expense on `date` (D15). */
export function activeMembersOn(state: ProjectionState, date: string): MemberOption[] {
  return ordered(state)
    .filter((m) => isActiveOn(m, date))
    .map((m) => ({ id: m.id, name: m.data.name }));
}

/** Every member who is not archived, for the payer picker. */
export function selectableMembers(state: ProjectionState): MemberOption[] {
  return ordered(state)
    .filter((m) => !m.archived)
    .map((m) => ({ id: m.id, name: m.data.name }));
}

/** Name of a member, or a short fallback for an unknown ID. */
export function memberName(state: ProjectionState, id: string): string {
  return state.members[id]?.data.name ?? '?';
}

/** First letter of a name, upper case, for the round avatar. */
export function initialOf(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}

/**
 * Members the split editor lists: active on `date` (D15), plus anyone already in the split
 * (for example a member who left after the expense date).
 */
export function membersForSplit(
  state: ProjectionState,
  date: string,
  alsoIds: readonly string[],
): MemberOption[] {
  return ordered(state)
    .filter((m) => isActiveOn(m, date) || (!m.archived && alsoIds.includes(m.id)))
    .map((m) => ({ id: m.id, name: m.data.name }));
}
