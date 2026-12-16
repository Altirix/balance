import {
  activeMemberIds,
  occurrencePeriod,
  type OccurrencePeriod,
  type OccurrenceRoster,
  type ProjectionState,
} from '@balance/core';
import type { RecurringCreatedPayload } from '@balance/schema';

const MS_PER_DAY = 86_400_000;

/** Day number (days since 1970-01-01) of a valid `YYYY-MM-DD` date. Date maths only (D28). */
function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

/**
 * Days of `period` (both ends inclusive) on which a member with these active periods is active
 * (04 Algorithms sections 6.1 and 6.4). Periods of one member do not overlap (I10), so the
 * overlaps add up. Interval maths, not a loop over days: a last run has a period to the end of
 * the date range.
 */
export function activeDaysIn(
  periods: readonly { join_date: string; leave_date: string | null }[],
  period: OccurrencePeriod,
): number {
  const start = dayNumber(period.start);
  const end = dayNumber(period.end);
  let days = 0;
  for (const p of periods) {
    const from = Math.max(start, dayNumber(p.join_date));
    const to = Math.min(end, p.leave_date === null ? end : dayNumber(p.leave_date));
    if (to >= from) days += to - from + 1;
  }
  return days;
}

/**
 * Roster facts of one run for `buildOccurrenceExpense`: the members active on the run date
 * (D15), and for a pro-rata bill the active days of each member in the billing period of the
 * run (section 6.4). Archived members are never active (D30). Members with 0 days are left out.
 */
export function occurrenceRoster(
  state: ProjectionState,
  bill: RecurringCreatedPayload,
  occurrenceDate: string,
): OccurrenceRoster {
  const active = activeMemberIds(state, occurrenceDate);
  if (!bill.pro_rata) return { activeMemberIds: active };
  const period = occurrencePeriod(bill, occurrenceDate);
  const activeDays = new Map<string, number>();
  for (const member of Object.values(state.members)) {
    if (member.archived) continue;
    const days = activeDaysIn(member.data.periods, period);
    if (days > 0) activeDays.set(member.id, days);
  }
  return { activeMemberIds: active, activeDays };
}
