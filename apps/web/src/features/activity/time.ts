import { dateInZone } from '../../group/events';
import { daysBetween, formatDayHeading, formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import type { ActivityEntry } from './types';

/** Calendar day of an event in the group time zone (D28), or '' for an invalid timestamp. */
function dayOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : dateInZone(timeZone, at);
}

/** One clock formatter for each time zone: making an `Intl.DateTimeFormat` costs far more than using one. */
const clocks = new Map<string, Intl.DateTimeFormat>();

/** Clock time "10:42" of an event in the group time zone. Empty for an invalid timestamp. */
export function clockOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  let clock = clocks.get(timeZone);
  if (clock === undefined) {
    const options = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone } as const;
    clock = new Intl.DateTimeFormat('en-GB', options);
    clocks.set(timeZone, clock);
  }
  return clock.format(at);
}

/** "Today", "Yesterday", or null for any other day. */
function nearDay(day: string, today: string): 'today' | 'yesterday' | null {
  if (day === today) return 'today';
  return day !== '' && daysBetween(day, today) === 1 ? 'yesterday' : null;
}

/**
 * Time of an event for a person: "Today 10:42", "Yesterday 18:20", or "30 Nov 18:20" (with the
 * year in another year). An invalid timestamp gives an empty string.
 */
export function formatWhen(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = dayOf(iso, timeZone);
  if (day === '') return '';
  const today = dateInZone(timeZone, now);
  const time = clockOf(iso, timeZone);
  const near = nearDay(day, today);
  if (near !== null) return t.activity[near](time);
  return t.activity.dateTime(formatShortDate(day, today), time);
}

export interface DayGroup {
  /** The key of its first entry: unique in the feed, also when a day comes back further down. */
  key: string;
  /** The calendar day in the group time zone, or '' for an entry with an invalid time. */
  day: string;
  /** "Today", "Yesterday", "Sun 30 Nov", or "Sat 30 Nov 2024" in another year. */
  label: string;
  entries: ActivityEntry[];
  /** True when one or more days with no entries lie between this day and the newer one above. */
  gapBefore: boolean;
}

/** Splits a newest-first feed into consecutive day groups in the group time zone. */
export function groupByDay(
  entries: readonly ActivityEntry[],
  timeZone: string,
  now: Date = new Date(),
): DayGroup[] {
  const today = dateInZone(timeZone, now);
  const groups: DayGroup[] = [];
  for (const entry of entries) {
    const day = dayOf(entry.at, timeZone);
    const last = groups.at(-1);
    if (last?.day === day) {
      last.entries.push(entry);
      continue;
    }
    const near = nearDay(day, today);
    const label = near === null ? (day === '' ? '' : formatDayHeading(day, today)) : t.common[near];
    const gapBefore =
      last !== undefined && last.day !== '' && day !== '' && daysBetween(day, last.day) > 1;
    groups.push({ key: entry.key, day, label, entries: [entry], gapBefore });
  }
  return groups;
}
