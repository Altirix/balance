import {
  compareMemberIds,
  computeBalances,
  isMemberActiveOn,
  periodChangeImpact,
  rejoinPeriods,
  leavePeriods,
  setLeaveDate,
  type MemberRecord,
  type PeriodChangeImpact,
  type ProjectionState,
} from '@balance/core';
import type { MemberPeriod } from '@balance/schema';

/** What the roster shows for a member on a day. */
export type MemberStatus =
  | { kind: 'archived' }
  | { kind: 'active'; lastDay: string | null }
  | { kind: 'upcoming'; joins: string }
  | { kind: 'left'; lastDay: string };

/** Members in canonical order (G5). The list shows every member, archived ones included. */
export function rosterMembers(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
}

/** Status of a member on `today`. The last day is the last active day, inclusive. */
export function memberStatus(member: MemberRecord, today: string): MemberStatus {
  if (member.archived) return { kind: 'archived' };
  const periods = member.data.periods;
  if (isMemberActiveOn(member, today)) {
    const current = periods.find(
      (p) => p.join_date <= today && (p.leave_date === null || today <= p.leave_date),
    );
    return { kind: 'active', lastDay: current?.leave_date ?? null };
  }
  const next = periods
    .filter((p) => p.join_date > today)
    .sort((a, b) => (a.join_date < b.join_date ? -1 : 1))[0];
  if (next !== undefined) return { kind: 'upcoming', joins: next.join_date };
  const last = periods.reduce<string>(
    (max, p) => (p.leave_date !== null && p.leave_date > max ? p.leave_date : max),
    '',
  );
  return { kind: 'left', lastDay: last };
}

/** True when the member has a period without an end date. */
export function hasOpenPeriod(periods: readonly MemberPeriod[]): boolean {
  return periods.some((p) => p.leave_date === null);
}

/** A change the person wants to save: the new list of periods. */
export type PeriodChange =
  | { kind: 'leave'; date: string; periods: MemberPeriod[] }
  /** New last day of the latest closed period, or null to remove it. */
  | { kind: 'editLeave'; date: string | null; periods: MemberPeriod[] }
  | { kind: 'rejoin'; date: string; periods: MemberPeriod[] };

/** Plan a leave or a rejoin with core. Throws `RosterError` with a code the screen can name. */
export function planPeriodChange(
  member: MemberRecord,
  kind: 'leave' | 'rejoin',
  date: string,
): PeriodChange {
  const periods =
    kind === 'leave'
      ? leavePeriods(member.data.periods, date, member.id)
      : rejoinPeriods(member.data.periods, date, member.id);
  return { kind, date, periods };
}

/** True when the latest period is closed, so its last day can be changed or removed. */
export function hasLastDay(periods: readonly MemberPeriod[]): boolean {
  const last = [...periods].sort((a, b) => (a.join_date < b.join_date ? -1 : 1)).at(-1);
  return last !== undefined && last.leave_date !== null;
}

/** The last day of the latest period, or null. */
export function lastDayOf(periods: readonly MemberPeriod[]): string | null {
  const last = [...periods].sort((a, b) => (a.join_date < b.join_date ? -1 : 1)).at(-1);
  return last?.leave_date ?? null;
}

/** Plan a new last day (or none) for the latest closed period. Throws `RosterError`. */
export function planLeaveEdit(member: MemberRecord, date: string | null): PeriodChange {
  return {
    kind: 'editLeave',
    date,
    periods: setLeaveDate(member.data.periods, date, member.id),
  };
}

/** What the planned change means for the log (core `periodChangeImpact`). Nothing is changed. */
export function impactOf(
  state: ProjectionState,
  member: MemberRecord,
  change: PeriodChange,
): PeriodChangeImpact {
  return periodChangeImpact(state, member.id, change.periods);
}

/** "Ana", "Ana and Ben", "Ana, Ben and Chloe". */
export function joinNames(names: readonly string[]): string {
  return new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(names);
}

/** Members who are not archived, in canonical order. */
export function activeRoster(state: ProjectionState): MemberRecord[] {
  return rosterMembers(state).filter((m) => !m.archived);
}

/** Archived members, in canonical order. */
export function archivedRoster(state: ProjectionState): MemberRecord[] {
  return rosterMembers(state).filter((m) => m.archived);
}

/** Balance of a member in base minor units. Negative means the member owes. */
export function memberBalance(state: ProjectionState, memberId: string): number {
  return computeBalances(state).get(memberId) ?? 0;
}
