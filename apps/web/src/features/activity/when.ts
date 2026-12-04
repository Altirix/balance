import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

function addDays(isoDate: string, days: number): string {
  const [y = 0, m = 1, d = 1] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Time of an event for a person, in the group time zone (D28): "Today 10:42", "Yesterday 18:20",
 * or "30 Nov 18:20" (with the year in another year). An invalid timestamp gives an empty string.
 */
export function formatWhen(iso: string, timeZone: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(at);
  const day = dateInZone(timeZone, at);
  const today = dateInZone(timeZone, now);
  if (day === today) return t.activity.today(time);
  if (day === addDays(today, -1)) return t.activity.yesterday(time);
  return t.activity.dateTime(formatShortDate(day, today), time);
}
