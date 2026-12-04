import {
  compareMemberIds,
  defaultParticipants,
  inactiveMembersIn,
  isMemberActiveOn,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { IsoDate } from '@balance/schema';

export interface MemberOption {
  id: string;
  name: string;
}

/** Members in canonical order (G5, same order as core). */
function ordered(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
}

/** True for a date that core accepts. The date field gives "" while a date is half typed. */
function isDate(date: string): boolean {
  return IsoDate.safeParse(date).success;
}

/**
 * IDs of the default participants of an expense on `date` (D15): the members active that day.
 * Core `defaultParticipants`. An invalid date gives an empty list instead of an error.
 */
export function defaultParticipantIds(state: ProjectionState, date: string): string[] {
  return isDate(date) ? [...defaultParticipants(state, date).memberIds] : [];
}

/**
 * Members of the expense who are not active on its date (core `inactiveMembersIn`, D15). The
 * expense is still allowed: the form shows a soft warning.
 */
export function inactiveOnDate(
  state: ProjectionState,
  date: string,
  memberIds: readonly string[],
): string[] {
  if (!isDate(date)) return [];
  const lines = memberIds.map((member_id) => ({ member_id }));
  return inactiveMembersIn(state, { expense_date: date, payers: lines, shares: [] });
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
    .filter((m) => isMemberActiveOn(m, date) || (!m.archived && alsoIds.includes(m.id)))
    .map((m) => ({ id: m.id, name: m.data.name }));
}
