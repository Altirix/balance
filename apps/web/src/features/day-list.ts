import { daysBetween } from '../group/format';

/*
 * A long list of dated rows, newest first (Expenses, Activity): drawn a page at a time and
 * grouped by day, with the ··· marker above a day when days with no rows lie before the newer one.
 */

/** Rows a long list draws first, and how many more each "Show more" adds. */
export const PAGE_SIZE = 50;

export interface Day<R> {
  /** `YYYY-MM-DD`, or '' for rows with no valid date. */
  date: string;
  rows: R[];
  /** Days with no rows lie between this day and the newer one above (the ··· marker). */
  gapBefore: boolean;
}

/** Newest-first rows in runs of one day. No month heads: a day of another year says its year. */
export function groupByDay<R>(rows: readonly R[], dateOf: (row: R) => string): Day<R>[] {
  const days: Day<R>[] = [];
  for (const row of rows) {
    const date = dateOf(row);
    const last = days.at(-1);
    if (last?.date === date) {
      last.rows.push(row);
      continue;
    }
    const gapBefore =
      last !== undefined && last.date !== '' && date !== '' && daysBetween(date, last.date) > 1;
    days.push({ date, rows: [row], gapBefore });
  }
  return days;
}
