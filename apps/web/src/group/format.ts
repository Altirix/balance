/**
 * Short date for a `YYYY-MM-DD` calendar date: "1 Sep", or "1 Sep 2025" in another year than
 * `today`. The date has no time zone, so it is formatted as UTC to avoid a day shift.
 */
export function formatShortDate(isoDate: string, today: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return isoDate;
  const sameYear = isoDate.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' as const }),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
