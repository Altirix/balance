import { t } from '../../i18n';

/** "about 20 seconds", "about 3 minutes", "about 12 hours" for a `Retry-After`, or null when unknown. */
export function retryText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const r = t.scan.retry;
  // Seconds under 90 seconds, minutes under 90 minutes, else hours.
  if (seconds < 90) return r.seconds(Math.max(1, Math.ceil(seconds)));
  if (seconds < 90 * 60) return r.minutes(Math.ceil(seconds / 60));
  return r.hours(Math.ceil(seconds / 3_600));
}
