import {
  compareMemberIds,
  defaultParticipants,
  inactiveMembersIn,
  isMemberActiveOn,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { IsoDate } from '@balance/schema';
import { nameKey } from '../../group/name-check';

/** Avatar tones of the members: each one's place in join order. */
export { memberTones } from '../../group/local';

export interface MemberOption {
  id: string;
  name: string;
}

/** Canonical order (G5), as core. */
function ordered(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
}

/** The date field gives "" while a date is half typed. */
function isDate(date: string): boolean {
  return IsoDate.safeParse(date).success;
}

/** The members active on `date` (D15); none for an invalid date. */
export function defaultParticipantIds(state: ProjectionState, date: string): string[] {
  return isDate(date) ? [...defaultParticipants(state, date).memberIds] : [];
}

/** Members not active on the date (D15): allowed, with a soft warning. */
export function inactiveOnDate(
  state: ProjectionState,
  date: string,
  memberIds: readonly string[],
): string[] {
  if (!isDate(date)) return [];
  const lines = memberIds.map((member_id) => ({ member_id }));
  return inactiveMembersIn(state, { expense_date: date, payers: lines, shares: [] });
}

export function selectableMembers(state: ProjectionState): MemberOption[] {
  return ordered(state)
    .filter((m) => !m.archived)
    .map((m) => ({ id: m.id, name: m.data.name }));
}

export function memberName(state: ProjectionState, id: string): string {
  return state.members[id]?.data.name ?? '?';
}

/** Active on `date` (D15), plus anyone already in the split (who left after the date). */
export function membersForSplit(
  state: ProjectionState,
  date: string,
  alsoIds: readonly string[],
): MemberOption[] {
  return ordered(state)
    .filter((m) => isMemberActiveOn(m, date) || (!m.archived && alsoIds.includes(m.id)))
    .map((m) => ({ id: m.id, name: m.data.name }));
}

/** The members whose name holds the search, case and accents ignored; all while it is empty. */
export function membersMatching<M extends { name: string }>(
  members: readonly M[],
  query: string,
): { searching: boolean; shown: M[] } {
  const needle = nameKey(query.trim());
  return {
    searching: needle !== '',
    shown: members.filter((m) => needle === '' || nameKey(m.name).includes(needle)),
  };
}
