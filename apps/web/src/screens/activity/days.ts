import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { daysBetween, formatDayHeading } from '../../group/format';
import type { ActivityEntry } from '../../features/activity';

function addDays(isoDate: string, days: number): string {
  const [y = 0, m = 1, d = 1] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export interface DayGroup {
  /** The calendar day in the group time zone, or '' for an entry with an invalid time. */
  day: string;
  /** "Today", "Yesterday", "Sun 30 Nov", or "Sat 30 Nov 2024" in another year. */
  label: string;
  entries: ActivityEntry[];
  /** True when one or more days with no entries lie between this day and the newer one above. */
  gapBefore: boolean;
}

/** Day header text for a `YYYY-MM-DD` day, as seen on `now`. */
function dayLabel(day: string, timeZone: string, now: Date = new Date()): string {
  const today = dateInZone(timeZone, now);
  if (day === today) return t.activity.todayHeading;
  if (day === addDays(today, -1)) return t.activity.yesterdayHeading;
  return day === '' ? '' : formatDayHeading(day, today);
}

/** Clock time "10:42" of an event in the group time zone. Empty for an invalid timestamp. */
export function clockOf(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(at);
}

/** Splits a newest-first feed into consecutive day groups in the group time zone. */
export function groupByDay(
  entries: readonly ActivityEntry[],
  timeZone: string,
  now: Date = new Date(),
): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const entry of entries) {
    const at = new Date(entry.at);
    const day = Number.isNaN(at.getTime()) ? '' : dateInZone(timeZone, at);
    let g = groups[groups.length - 1];
    if (g === undefined || g.day !== day) {
      const gapBefore =
        g !== undefined && g.day !== '' && day !== '' && daysBetween(day, g.day) > 1;
      g = { day, label: dayLabel(day, timeZone, now), entries: [], gapBefore };
      groups.push(g);
    }
    g.entries.push(entry);
  }
  return groups;
}
