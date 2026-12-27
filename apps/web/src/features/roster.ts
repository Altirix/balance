import {
  compareMemberIds,
  computeBalances,
  isMemberActiveOn,
  leavePeriods,
  nameSkeleton,
  rejoinPeriods,
  RosterError,
  setJoinDate,
  setLeaveDate,
  sortPeriods,
  type MemberRecord,
  type CountedState,
  type ProjectionState,
  nameProblem,
} from '@balance/core';
import {
  MAX_MEMBER_NAME_LENGTH,
  MAX_MEMBER_PERIODS,
  normalizeLabel,
  type MemberPeriod,
} from '@balance/schema';
import { setSelectedMember } from '../db/identity';
import { useLiveQuery } from '../db/live';
import { dateInZone, deviceTimeZone } from '../group/events';
import { formatShortDate } from '../group/format';
import { activeMembers, loadState } from '../group/local';
import { saveMember, type Who } from '../group/queue';
import { t } from '../i18n';

// The roster on this device (F06, D30): member status, period changes planned with core, and saves.

export { activeMembers, addMeToGroup, memberTones, type MemberChoice } from '../group/local';
export { nameKey } from '@balance/core';
export { addMember } from '../group/queue';

export type MemberStatus =
  | { kind: 'archived' }
  | { kind: 'active'; lastDay: string | null }
  | { kind: 'upcoming'; joins: string }
  | { kind: 'left'; lastDay: string };

/** The last day is the last active day, inclusive. */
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

/** The status in words, with short dates. */
export function statusText(member: MemberRecord, today: string): string {
  const s = t.members.status;
  const day = (date: string) => formatShortDate(date, today);
  const status = memberStatus(member, today);
  switch (status.kind) {
    case 'archived':
      return t.common.archived;
    case 'active':
      return status.lastDay === null ? t.common.active : s.activeUntil(day(status.lastDay));
    case 'upcoming':
      return s.upcoming(day(status.joins));
    case 'left':
      return s.left(day(status.lastDay));
  }
}

/** Canonical order (G5). */
export function rosterOf(state: ProjectionState) {
  const all = Object.values(state.members).sort((a, b) => compareMemberIds(a.id, b.id));
  return { active: all.filter((m) => !m.archived), archived: all.filter((m) => m.archived) };
}

/** Base minor units. Negative means the member owes. */
export const memberBalance = (state: CountedState, memberId: string): number =>
  computeBalances(state).get(memberId) ?? 0;

/** The last day of the latest period, or null when it is open. */
export const lastDayOf = (periods: readonly MemberPeriod[]): string | null =>
  sortPeriods(periods).at(-1)?.leave_date ?? null;

/** The day the member first joined, or null without periods. */
export const joinDateOf = (periods: readonly MemberPeriod[]): string | null =>
  sortPeriods(periods)[0]?.join_date ?? null;

/** The dates picked for a member. A last day and a rejoin are never picked together. */
export interface PeriodPicks {
  /** A new first join date. */
  join?: string;
  /** A new last day of the latest period, or null for none. */
  leave?: string | null;
  /** A new open period starts on this day. */
  rejoin?: string;
}

export interface PeriodChange {
  picks: PeriodPicks;
  periods: MemberPeriod[];
}

/** Throws `RosterError` with a code the screen can name. */
export function planPeriods(member: MemberRecord, picks: PeriodPicks): PeriodChange {
  const { join, leave, rejoin } = picks;
  let { periods } = member.data;
  if (join !== undefined) periods = setJoinDate(periods, join, member.id);
  if (leave !== undefined) {
    periods =
      leave !== null && lastDayOf(periods) === null
        ? leavePeriods(periods, leave, member.id)
        : setLeaveDate(periods, leave, member.id);
  }
  if (rejoin !== undefined) periods = rejoinPeriods(periods, rejoin, member.id);
  return { picks, periods };
}

/** A `RosterError`'s text; any other error is a change that was not saved. */
export function rosterMessage(error: unknown): string {
  const e = t.members.errors;
  if (!(error instanceof RosterError)) return t.common.changeNotSaved;
  return error.code === 'TOO_MANY_PERIODS' ? e.TOO_MANY_PERIODS(MAX_MEMBER_PERIODS) : e[error.code];
}

const keyOf = (name: string): string => normalizeLabel(name).toLocaleLowerCase();

/**
 * Another member's name that `name` looks like (T17, a warning only). An exact duplicate is not a
 * look-alike: the form refuses it.
 */
export function lookAlikeMember(name: string, others: readonly string[]): string | null {
  const key = keyOf(name);
  if (key === '') return null;
  const skeleton = nameSkeleton(normalizeLabel(name));
  return others.find((o) => keyOf(o) !== key && nameSkeleton(o) === skeleton) ?? null;
}

/** Why a member name cannot be saved (or null), and a member whose name looks the same. */
export function checkMemberName(
  name: string,
  others: readonly string[],
): { error: string | null; lookAlike: string | null } {
  const a = t.members.add;
  const problem = nameProblem(name, MAX_MEMBER_NAME_LENGTH);
  if (problem !== null) {
    const error = problem === 'chars' ? a.errorChars : a.errorName(MAX_MEMBER_NAME_LENGTH);
    return { error, lookAlike: null };
  }
  if (others.some((x) => x.toLocaleLowerCase() === keyOf(name))) {
    return { error: a.errorDuplicate, lookAlike: null };
  }
  return { error: null, lookAlike: lookAlikeMember(name, others) };
}

/** A name filter shows above a member list longer than this. */
export const FILTER_FROM = 12;

/** Items whose name contains the text, ignoring case and outer spaces. */
export function filterByName<T>(items: readonly T[], query: string, nameOf: (item: T) => string) {
  const wanted = query.trim().toLocaleLowerCase();
  return items.filter((item) => nameOf(item).toLocaleLowerCase().includes(wanted));
}

export const memberNameProblem = (name: string) => nameProblem(name, MAX_MEMBER_NAME_LENGTH);

/** The payment details stay. */
export const renameMember = (who: Who, member: MemberRecord, name: string) =>
  saveMember(who, member, {
    type: 'member.updated',
    payload: { name, payment_handles: member.data.payment_handles },
  });

export const changePeriods = (who: Who, member: MemberRecord, periods: MemberPeriod[]) =>
  saveMember(who, member, { type: 'member.period_changed', payload: { periods } });

/** A member gone for good (D30). */
export const archiveMember = (who: Who, member: MemberRecord) =>
  saveMember(who, member, { type: 'member.archived', payload: { reason: 'manual' } });

export const restoreMember = (who: Who, member: MemberRecord) =>
  saveMember(who, member, { type: 'member.restored', payload: {} });

/** This device is now `memberId` in the group. */
export const chooseMember = (groupId: string, memberId: string) =>
  setSelectedMember(groupId, memberId);

/** The members "Who are you" offers, live, with today in the group's zone. */
export function useMemberChoices(groupId: string) {
  return useLiveQuery(async () => {
    const state = await loadState(groupId);
    const today = dateInZone(state.group?.data.time_zone ?? deviceTimeZone());
    return { today, members: activeMembers(state, today) };
  }, [groupId]);
}
