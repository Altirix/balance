import { dateInZone } from '../../group/events';
import { clockOf, daysBetween, formatDayHeading, formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { type Day, groupByDay as groupDaysOf } from '../day-list';
import type { ActivityEntry } from './types';

/** Calendar day of an event in the group time zone (D28), or '' for an invalid timestamp. */
function dayOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : dateInZone(timeZone, at);
}

// Rows read the clock through this module, so a test can count the rows drawn.
export { clockOf };

function nearDay(day: string, today: string): 'today' | 'yesterday' | null {
  if (day === today) return 'today';
  return day !== '' && daysBetween(day, today) === 1 ? 'yesterday' : null;
}

/** "Today 10:42", "Yesterday 18:20", or "30 Nov 18:20" (with the year in another year). */
export function formatWhen(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = dayOf(iso, timeZone);
  if (day === '') return '';
  const today = dateInZone(timeZone, now);
  const time = clockOf(iso, timeZone);
  const near = nearDay(day, today);
  if (near !== null) return t.activity[near](time);
  return t.activity.dateTime(formatShortDate(day, today), time);
}

export interface DayGroup extends Day<ActivityEntry> {
  /** The key of its first entry: unique, also when a day comes back further down. */
  key: string;
  /** "Today", "Yesterday", "Sun 30 Nov", or "Sat 30 Nov 2024" in another year. */
  label: string;
}

/** Splits a newest-first feed into consecutive day groups in the group time zone. */
export function groupByDay(
  entries: readonly ActivityEntry[],
  timeZone: string,
  now: Date = new Date(),
): DayGroup[] {
  const today = dateInZone(timeZone, now);
  return groupDaysOf(entries, (entry) => dayOf(entry.at, timeZone)).map((day) => {
    const near = nearDay(day.date, today);
    const label =
      near !== null ? t.common[near] : day.date === '' ? '' : formatDayHeading(day.date, today);
    return { ...day, key: day.rows[0]?.key ?? '', label };
  });
}
