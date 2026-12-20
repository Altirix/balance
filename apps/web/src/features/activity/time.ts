import { dateInZone } from '../../group/events';
import { daysBetween, formatDayHeading, formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { type Day, groupByDay as groupDaysOf } from '../day-list';
import type { ActivityEntry } from './types';

/** Calendar day of an event in the group time zone (D28), or '' for an invalid timestamp. */
function dayOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : dateInZone(timeZone, at);
}

// One clock formatter per time zone: making an `Intl.DateTimeFormat` costs far more than using one.
const clocks = new Map<string, Intl.DateTimeFormat>();

/** "10:42" in the group time zone; '' for an invalid timestamp. */
export function clockOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const options = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone } as const;
  const clock = clocks.get(timeZone) ?? new Intl.DateTimeFormat('en-GB', options);
  clocks.set(timeZone, clock);
  return clock.format(at);
}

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
