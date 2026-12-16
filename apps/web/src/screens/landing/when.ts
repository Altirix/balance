import { t } from '../../i18n';

const DAY = 86_400_000;

function localDay(at: Date): number {
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
}

/**
 * When a group last changed, as the returning start screen says it (board LandingReturning):
 * "today", a weekday within the last six days ("Thursday"), "1 week ago" up to four weeks, then
 * month and year ("Mar 2026"). Calendar days of this device.
 */
export function lastActivityText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const days = Math.round((localDay(now) - localDay(at)) / DAY);
  const s = t.screens.landing;
  if (days <= 0) return t.common.todayText;
  if (days < 7) return new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(at);
  if (days < 28) return s.weeksAgo(Math.floor(days / 7));
  return new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' }).format(at);
}
