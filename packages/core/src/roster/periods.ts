import type { MemberPeriod } from '@balance/schema';
import { requireIsoDate } from './dates';
import { RosterError } from './errors';
import { ROSTER_MAX_PERIODS, ROSTER_MIN_PERIODS } from './limits';

/** True when `date` is in the period, both ends inclusive (04 Algorithms section 6.1). */
export function isInPeriod(period: MemberPeriod, date: string): boolean {
  return period.join_date <= date && (period.leave_date === null || date <= period.leave_date);
}

/** True when `date` is in one of the periods (04 Algorithms section 6.1, D14). */
export function isActiveIn(periods: readonly MemberPeriod[], date: string): boolean {
  return periods.some((p) => isInPeriod(p, date));
}

const MS_PER_DAY = 86_400_000;

/** Day number (days since 1970-01-01) of a valid `YYYY-MM-DD` date. Date maths only (D28). */
function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

/**
 * Days of `range` (both ends inclusive) on which a member with these periods is active
 * (04 Algorithms sections 6.1 and 6.4). Periods of one member do not overlap (I10), so the
 * overlaps add up. Interval maths, not a loop over days: a last run has a period to the end of
 * the date range. Dates are valid `YYYY-MM-DD` strings.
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

/**
 * Throws a `RosterError` for the first problem in a full list of periods: count
 * (`NO_PERIODS`, `TOO_MANY_PERIODS`), dates (`DATE_INVALID`), a leave date before its join date
 * (`LEAVE_BEFORE_JOIN`, I10) or overlapping periods (`PERIODS_OVERLAP`, I10).
 * The projection checks the same I10 rules with `validateMemberPeriods`; this gives the UI a
 * code for each one before it sends `member.period_changed`.
 */
export function checkPeriods(
  periods: readonly MemberPeriod[],
  memberId: string | null = null,
): void {
  if (periods.length < ROSTER_MIN_PERIODS) {
    throw new RosterError('NO_PERIODS', 'a member needs a join date', memberId);
  }
  if (periods.length > ROSTER_MAX_PERIODS) {
    throw new RosterError(
      'TOO_MANY_PERIODS',
      `${periods.length} periods, at most ${ROSTER_MAX_PERIODS}`,
      memberId,
    );
  }
  for (const p of periods) {
    requireIsoDate(p.join_date, memberId);
    if (p.leave_date !== null) requireIsoDate(p.leave_date, memberId);
    if (p.leave_date !== null && p.leave_date < p.join_date) {
      throw new RosterError(
        'LEAVE_BEFORE_JOIN',
        `leave ${p.leave_date} before join ${p.join_date}`,
        memberId,
      );
    }
  }
  const sorted = sortPeriods(periods);
  for (let i = 0; i + 1 < sorted.length; i++) {
    const p = sorted[i] as MemberPeriod;
    const next = sorted[i + 1] as MemberPeriod;
    if (p.leave_date === null || p.leave_date >= next.join_date) {
      throw new RosterError(
        'PERIODS_OVERLAP',
        `period from ${p.join_date} overlaps the period from ${next.join_date}`,
        memberId,
      );
    }
  }
}

/**
 * New periods after a leave: the open period ends on `leaveDate`, its last active day
 * (inclusive, glossary "Active period"). Throws `NO_OPEN_PERIOD` when the member has already
 * left and `LEAVE_BEFORE_JOIN` when `leaveDate` is before the join date of the open period.
 * A balance is never a reason to refuse a leave (04 Algorithms section 6.5). The input is not
 * changed; the result is sorted by join date.
 */
export function leavePeriods(
  periods: readonly MemberPeriod[],
  leaveDate: string,
  memberId: string | null = null,
): MemberPeriod[] {
  requireIsoDate(leaveDate, memberId);
  const sorted = sortPeriods(periods);
  const open = sorted.findIndex((p) => p.leave_date === null);
  const current = sorted[open];
  if (current === undefined) {
    throw new RosterError('NO_OPEN_PERIOD', 'the member is not active', memberId);
  }
  if (leaveDate < current.join_date) {
    throw new RosterError(
      'LEAVE_BEFORE_JOIN',
      `leave ${leaveDate} before join ${current.join_date}`,
      memberId,
    );
  }
  const next = sorted.map((p, i) => (i === open ? { ...p, leave_date: leaveDate } : p));
  checkPeriods(next, memberId);
  return next;
}

/**
 * New periods after a change of the leave date (the last active day, inclusive) of the latest
 * period, which must be closed. `leaveDate` null clears it, so the member is active again from
 * the join date of that period. Throws `NO_CLOSED_PERIOD` when the latest period has no leave
 * date (use `leavePeriods` then), `DATE_INVALID` for a bad date, `LEAVE_BEFORE_JOIN` when
 * `leaveDate` is before the join date. The input is not changed; the result is sorted by join
 * date.
 */
export function setLeaveDate(
  periods: readonly MemberPeriod[],
  leaveDate: string | null,
  memberId: string | null = null,
): MemberPeriod[] {
  if (leaveDate !== null) requireIsoDate(leaveDate, memberId);
  const sorted = sortPeriods(periods);
  const last = sorted.length - 1;
  const current = sorted[last];
  if (current === undefined || current.leave_date === null) {
    throw new RosterError('NO_CLOSED_PERIOD', 'the member has no last day to change', memberId);
  }
  if (leaveDate !== null && leaveDate < current.join_date) {
    throw new RosterError(
      'LEAVE_BEFORE_JOIN',
      `leave ${leaveDate} before join ${current.join_date}`,
      memberId,
    );
  }
  const next = sorted.map((p, i) => (i === last ? { ...p, leave_date: leaveDate } : p));
  checkPeriods(next, memberId);
  return next;
}

/**
 * New periods after a rejoin (F06-A5): a new open period from `joinDate`. Throws
 * `ALREADY_ACTIVE` when a period is still open, `PERIODS_OVERLAP` when `joinDate` is on or
 * before the last leave date, and `TOO_MANY_PERIODS` at the limit. The input is not changed.
 */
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
