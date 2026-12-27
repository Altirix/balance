import { asMemberId } from './ids';
import { at } from './lookup';
import { IsoDate, MAX_MEMBER_PERIODS, type MemberPeriod, type Split } from '@balance/schema';
import { computeBalances } from './balance';
import { countedState } from './counted';
import { compareMemberIds } from './money/allocate';
import { CodedError } from './money/errors';
import type { MemberRecord, ProjectionState } from './projection/state';

/**
 * The roster (04 Algorithms section 6, D14, D15): who is active on a date, and the periods a
 * member joins and leaves in. Dates are local dates of the group time zone (G6, D28) in
 * `YYYY-MM-DD`, so they compare as strings; both ends of a period are active days.
 */

/** Why a roster function refused. `LEAVE_BEFORE_JOIN` and `PERIODS_OVERLAP` are the halves of I10. */
export type RosterErrorCode =
  | 'DATE_INVALID'
  | 'UNKNOWN_MEMBER'
  | 'NO_PERIODS'
  | 'TOO_MANY_PERIODS'
  | 'LEAVE_BEFORE_JOIN'
  | 'PERIODS_OVERLAP'
  | 'NO_OPEN_PERIOD'
  | 'NO_CLOSED_PERIOD'
  | 'ALREADY_ACTIVE';

export class RosterError extends CodedError<RosterErrorCode> {
  override name = 'RosterError';

  constructor(
    code: RosterErrorCode,
    message: string,
    /** The member the error is about, when there is one. */
    readonly memberId: string | null = null,
  ) {
    super(code, message);
  }
}

function requireIsoDate(date: string, memberId: string | null = null): void {
  if (!IsoDate.safeParse(date).success) {
    throw new RosterError('DATE_INVALID', `${JSON.stringify(date)} is not a date`, memberId);
  }
}

/** True when `date` is in the period, both ends inclusive. */
export function isInPeriod(period: MemberPeriod, date: string): boolean {
  return period.join_date <= date && (period.leave_date === null || date <= period.leave_date);
}

/** True when `date` is in one of the periods. */
export function isActiveIn(periods: readonly MemberPeriod[], date: string): boolean {
  return periods.some((p) => isInPeriod(p, date));
}

/** Days since 1970-01-01 of a valid date. Date maths only (D28). */
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * Active days of these periods within `range`, both ends inclusive. Periods of one member never
 * overlap (I10), so their overlaps with the range add up.
 */
export function activeDaysIn(
  periods: readonly MemberPeriod[],
  range: { readonly start: string; readonly end: string },
): number {
  const start = dayNumber(range.start);
  const end = dayNumber(range.end);
  let days = 0;
  for (const p of periods) {
    const from = Math.max(start, dayNumber(p.join_date));
    const to = Math.min(end, p.leave_date === null ? end : dayNumber(p.leave_date));
    if (to >= from) days += to - from + 1;
  }
  return days;
}

/** Periods sorted by join date, as a new list. */
export function sortPeriods(periods: readonly MemberPeriod[]): MemberPeriod[] {
  return [...periods].sort((a, b) => (a.join_date < b.join_date ? -1 : 1));
}

function beforeJoin(leave: string, join: string, memberId: string | null): RosterError {
  return new RosterError('LEAVE_BEFORE_JOIN', `leave ${leave} before join ${join}`, memberId);
}

/**
 * Throws for the first problem in a full list of periods: none or too many, a bad date, a leave
 * before its join (I10) or two periods that overlap (I10). The projection checks the same I10
 * rules; this gives the screens a code for each before they send `member.period_changed`.
 */
export function checkPeriods(
  periods: readonly MemberPeriod[],
  memberId: string | null = null,
): void {
  if (periods.length === 0)
    throw new RosterError('NO_PERIODS', 'a member needs a join date', memberId);
  if (periods.length > MAX_MEMBER_PERIODS) {
    const message = `${periods.length} periods, at most ${MAX_MEMBER_PERIODS}`;
    throw new RosterError('TOO_MANY_PERIODS', message, memberId);
  }
  for (const p of periods) {
    requireIsoDate(p.join_date, memberId);
    if (p.leave_date === null) continue;
    requireIsoDate(p.leave_date, memberId);
    if (p.leave_date < p.join_date) throw beforeJoin(p.leave_date, p.join_date, memberId);
  }
  const sorted = sortPeriods(periods);
  sorted.slice(1).forEach((next, i) => {
    const p = at(sorted, i);
    if (p.leave_date === null || p.leave_date >= next.join_date) {
      const message = `period from ${p.join_date} overlaps the period from ${next.join_date}`;
      throw new RosterError('PERIODS_OVERLAP', message, memberId);
    }
  });
}

/**
 * Sets the leave date of one period: the open one (`leavePeriods`) or the last closed one
 * (`setLeaveDate`, where null clears it). Returns new checked periods sorted by join date.
 */
function closePeriod(
  periods: readonly MemberPeriod[],
  leaveDate: string | null,
  which: 'open' | 'last closed',
  memberId: string | null,
): MemberPeriod[] {
  if (leaveDate !== null) requireIsoDate(leaveDate, memberId);
  const sorted = sortPeriods(periods);
  const index =
    which === 'open' ? sorted.findIndex((p) => p.leave_date === null) : sorted.length - 1;
  const current = sorted[index];
  if (current === undefined && which === 'open') {
    throw new RosterError('NO_OPEN_PERIOD', 'the member is not active', memberId);
  }
  if (current === undefined || (which === 'last closed' && current.leave_date === null)) {
    throw new RosterError('NO_CLOSED_PERIOD', 'the member has no last day to change', memberId);
  }
  const join = current.join_date;
  if (leaveDate !== null && leaveDate < join) throw beforeJoin(leaveDate, join, memberId);
  const next = sorted.map((p, i) => (i === index ? { ...p, leave_date: leaveDate } : p));
  checkPeriods(next, memberId);
  return next;
}

/**
 * Periods after a leave: the open period ends on `leaveDate`, its last active day. A balance is
 * never a reason to refuse a leave (6.5).
 */
export const leavePeriods = (
  periods: readonly MemberPeriod[],
  leaveDate: string,
  memberId: string | null = null,
) => closePeriod(periods, leaveDate, 'open', memberId);

/** Periods after a change of the last leave date; null makes the member active again. */
export const setLeaveDate = (
  periods: readonly MemberPeriod[],
  leaveDate: string | null,
  memberId: string | null = null,
) => closePeriod(periods, leaveDate, 'last closed', memberId);

/** Periods after a change of the first join date, earlier or later. No expense changes with it. */
export function setJoinDate(
  periods: readonly MemberPeriod[],
  joinDate: string,
  memberId: string | null = null,
): MemberPeriod[] {
  const [first, ...rest] = sortPeriods(periods);
  if (first === undefined) throw new RosterError('NO_PERIODS', 'no join date to change', memberId);
  const next = [{ ...first, join_date: joinDate }, ...rest];
  checkPeriods(next, memberId);
  return next;
}

/** Periods after a rejoin (F06-A5): a new open period from `joinDate`. */
export function rejoinPeriods(
  periods: readonly MemberPeriod[],
  joinDate: string,
  memberId: string | null = null,
): MemberPeriod[] {
  requireIsoDate(joinDate, memberId);
  if (periods.some((p) => p.leave_date === null)) {
    throw new RosterError('ALREADY_ACTIVE', 'the member has an open period', memberId);
  }
  const next = sortPeriods([...periods, { join_date: joinDate, leave_date: null }]);
  checkPeriods(next, memberId);
  return next;
}

/** The part of the projection that the roster reads. */
export type RosterSource = Pick<ProjectionState, 'members'>;

/** True when the member is active on `date`. An archived member (D30) never is. */
export function isMemberActiveOn(member: MemberRecord, date: string): boolean {
  return !member.archived && isActiveIn(member.data.periods, date);
}

/** IDs of the members active on `date`, in canonical member order (G5). */
export function activeMemberIds(state: RosterSource, date: string): string[] {
  requireIsoDate(date);
  return Object.values(state.members)
    .filter((m) => isMemberActiveOn(m, date))
    .map((m) => m.id)
    .sort(compareMemberIds);
}

/** Default participants of a new expense without a preset (D15). */
export interface DefaultParticipants {
  readonly date: string;
  /** Members active on `date`, in canonical member order. */
  readonly memberIds: readonly string[];
  /** Equal split among `memberIds`, or null when nobody is active on `date`. */
  readonly split: Split | null;
}

/** The members active on `date`, split equally (D15). The person can change them before saving. */
export function defaultParticipants(state: RosterSource, date: string): DefaultParticipants {
  const memberIds = activeMemberIds(state, date);
  const participants = memberIds.map((id) => ({ member_id: asMemberId(id) }));
  const split: Split | null =
    memberIds.length === 0 ? null : { method: 'equal', inputs: { participants } };
  return { date, memberIds, split };
}

/** The parts of an expense that name members on a date. */
export interface DatedMemberLines {
  readonly expense_date: string;
  readonly payers: readonly { readonly member_id: string }[];
  readonly shares: readonly { readonly member_id: string }[];
}

/**
 * Known members that an expense names (payer or share) who are not active on its date, in
 * canonical order. Allowed: the screens warn (6.5). The projection rejects unknown IDs (I06).
 */
export function inactiveMembersIn(state: RosterSource, expense: DatedMemberLines): string[] {
  requireIsoDate(expense.expense_date);
  const ids = new Set([...expense.payers, ...expense.shares].map((l) => l.member_id));
  return [...ids]
    .filter((id) => {
      const member = state.members[id];
      return member !== undefined && !isMemberActiveOn(member, expense.expense_date);
    })
    .sort(compareMemberIds);
}

/** How an expense names a member. */
export type RosterRole = 'payer' | 'participant';

/** One live expense that names a member on a date outside the member's new periods. */
export interface RosterFlag {
  readonly expenseId: string;
  readonly expenseDate: string;
  readonly roles: readonly RosterRole[];
  /** True when the date was inside the member's periods before the change. */
  readonly wasActive: boolean;
}

/** What a period change means for the log. Nothing is changed: history is never rewritten (F06-A4). */
export interface PeriodChangeImpact {
  readonly memberId: string;
  /** Balance of the member in base minor units. A period change never changes it (6.5). */
  readonly balance: number;
  /** True when every period ends and the balance is not 0: the screens warn (6.5). */
  readonly leavesWithBalance: boolean;
  /** Live expenses outside the new periods, by date then ID. Settlements are never flagged. */
  readonly flagged: readonly RosterFlag[];
}

/**
 * Checks a planned `member.period_changed` and reports which live expenses name the member on a
 * date outside the new periods, upcoming ones too; the balance is the one on `today`. Throws `UNKNOWN_MEMBER`, or a `checkPeriods` error (I10).
 */
export function periodChangeImpact(
  state: ProjectionState,
  memberId: string,
  nextPeriods: readonly MemberPeriod[],
  today: string,
): PeriodChangeImpact {
  const member = state.members[memberId];
  if (member === undefined) {
    throw new RosterError('UNKNOWN_MEMBER', `unknown member ${memberId}`, memberId);
  }
  checkPeriods(nextPeriods, memberId);
  const flagged: RosterFlag[] = [];
  for (const expense of Object.values(state.expenses)) {
    const date = expense.data.expense_date;
    if (expense.deleted || isActiveIn(nextPeriods, date)) continue;
    const roles: RosterRole[] = [];
    if (expense.data.payers.some((p) => p.member_id === memberId)) roles.push('payer');
    if (expense.data.shares.some((s) => s.member_id === memberId)) roles.push('participant');
    if (roles.length === 0) continue;
    const wasActive = isActiveIn(member.data.periods, date);
    flagged.push({ expenseId: expense.id, expenseDate: date, roles, wasActive });
  }
  flagged.sort((a, b) =>
    a.expenseDate === b.expenseDate
      ? compareMemberIds(a.expenseId, b.expenseId)
      : a.expenseDate < b.expenseDate
        ? -1
        : 1,
  );
  const balance = computeBalances(countedState(state, today)).get(memberId) ?? 0;
  const leaves = nextPeriods.every((p) => p.leave_date !== null);
  return { memberId, balance, leavesWithBalance: leaves && balance !== 0, flagged };
}
