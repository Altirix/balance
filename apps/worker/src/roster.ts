import {
  activeDaysIn,
  activeMemberIds,
  occurrencePeriod,
  type OccurrenceRoster,
  type ProjectionState,
} from '@balance/core';
import type { RecurringCreatedPayload } from '@balance/schema';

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
