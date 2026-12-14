import type { ProjectionState } from '@balance/core';
import { inactiveOnDate } from '../../features/expenses/members';
import { leftBefore } from '../../features/expenses/split-people';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

/**
 * Of `ids`, those not in the group on `date`: the day they left ("5 Jun"), or null when they
 * had not joined yet. The split and the Paid by card show it as a red line under the name.
 */
export function absentOn(
  state: ProjectionState,
  date: string,
  ids: readonly string[],
  today: string,
): ReadonlyMap<string, string | null> {
  return new Map(
    inactiveOnDate(state, date, ids).map((id) => {
      const left = leftBefore(state, id, date);
      return [id, left === null ? null : formatShortDate(left, today)] as const;
    }),
  );
}

/** The red line under a name: "Left 5 Jun" or "Not in the group on this date". */
export function absentLine(left: string | null): string {
  return left === null ? t.sheets.split.notInGroup : t.sheets.split.leftOn(left);
}
