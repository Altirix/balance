import type { SummaryRange } from '@balance/core';

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The month that a summary range covers, as `YYYY-MM`, when the range is exactly one calendar
 * month from its first to its last day. Else null: a budget is monthly, so only a whole month
 * compares with it.
 */
export function wholeMonthOf(range: SummaryRange): string | null {
  const { from, to } = range;
  if (from === null || to === null || from.slice(0, 7) !== to.slice(0, 7)) return null;
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  if (from.slice(8) !== '01' || Number(to.slice(8)) !== lastDay(year, month)) return null;
  return from.slice(0, 7);
}

/** The whole calendar month `YYYY-MM` as a summary range, from its first to its last day. */
export function monthRange(month: string): SummaryRange {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  return { from: `${month}-01`, to: `${month}-${String(lastDay(year, mon)).padStart(2, '0')}` };
}
