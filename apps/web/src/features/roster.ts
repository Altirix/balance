import {
  compareMemberIds,
  computeBalances,
  isMemberActiveOn,
  leavePeriods,
  nameSkeleton,
  rejoinPeriods,
  setLeaveDate,
  sortPeriods,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { normalizeLabel, type MemberPeriod } from '@balance/schema';

/**
 * The roster on this device (F06, D30): what the list shows for each member, and the period
 * changes the member screen plans with core before it asks to confirm them.
 */

export type MemberStatus =
  | { kind: 'archived' }
  | { kind: 'active'; lastDay: string | null }
  | { kind: 'upcoming'; joins: string }
  | { kind: 'left'; lastDay: string };

/** Status of a member on `today`. The last day is the last active day, inclusive. */
export function memberStatus(member: MemberRecord, today: string): MemberStatus {
  if (member.archived) return { kind: 'archived' };
  const periods = sortPeriods(member.data.periods);
  if (isMemberActiveOn(member, today)) {
    const now = periods.find((p) => p.join_date <= today && (p.leave_date ?? today) >= today);
    return { kind: 'active', lastDay: now?.leave_date ?? null };
  }
  const next = periods.find((p) => p.join_date > today);
  if (next !== undefined) return { kind: 'upcoming', joins: next.join_date };
  const left = periods.map((p) => p.leave_date ?? '').reduce((a, b) => (b > a ? b : a), '');
  return { kind: 'left', lastDay: left };
}

/** Members in canonical order (G5): the active ones and the archived ones. */
export function rosterOf(state: ProjectionState): {
  active: MemberRecord[];
  archived: MemberRecord[];
} {
  const all = Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
  return { active: all.filter((m) => !m.archived), archived: all.filter((m) => m.archived) };
}

/** Balance of a member in base minor units. Negative means the member owes. */
export const memberBalance = (state: ProjectionState, memberId: string): number =>
  computeBalances(state).get(memberId) ?? 0;

/** The last day of the latest period, or null when it is open. */
export const lastDayOf = (periods: readonly MemberPeriod[]): string | null =>
  sortPeriods(periods).at(-1)?.leave_date ?? null;

/**
 * A planned change of the active periods:
 * - `leave`: the open period ends on `date`;
 * - `editLeave`: the latest period gets a new last day, or none (`date` null);
 * - `rejoin`: a new open period starts on `date`.
 */
export interface PeriodChange {
  kind: 'leave' | 'editLeave' | 'rejoin';
  date: string | null;
  periods: MemberPeriod[];
}

/** Plans a change with core. Throws `RosterError` with a code the screen can name. */
export function planPeriods(
  member: MemberRecord,
  kind: PeriodChange['kind'],
  date: string | null,
): PeriodChange {
  const { periods } = member.data;
  const next =
    kind === 'editLeave'
      ? setLeaveDate(periods, date, member.id)
      : kind === 'leave'
        ? leavePeriods(periods, date ?? '', member.id)
        : rejoinPeriods(periods, date ?? '', member.id);
  return { kind, date, periods: next };
}

const keyOf = (name: string): string => normalizeLabel(name).toLocaleLowerCase();

/**
 * The name of another member that `name` looks like, or null. An exact duplicate is not a
 * look-alike: the form refuses it with its own error. A warning only (T17).
 */
export function lookAlikeMember(name: string, others: readonly string[]): string | null {
  const key = keyOf(name);
  if (key === '') return null;
  const skeleton = nameSkeleton(normalizeLabel(name));
  return others.find((o) => keyOf(o) !== key && nameSkeleton(o) === skeleton) ?? null;
}

/** A name filter shows above a member list when a group has more than this many members. */
export const FILTER_FROM = 12;

/** Items whose name contains the text, ignoring case and spaces around it. */
export function filterByName<T>(
  items: readonly T[],
  query: string,
  nameOf: (item: T) => string,
): T[] {
  const wanted = query.trim().toLocaleLowerCase();
  return items.filter((item) => nameOf(item).toLocaleLowerCase().includes(wanted));
}
