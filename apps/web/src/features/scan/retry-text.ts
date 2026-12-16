import { t } from '../../i18n';
import {
  RETRY_MINUTES_LIMIT,
  RETRY_SECONDS_LIMIT,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from './constants';

/** "about 20 seconds", "about 3 minutes", "about 12 hours" for a `Retry-After`, or null when unknown. */
export function retryText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const r = t.scan.retry;
  if (seconds < RETRY_SECONDS_LIMIT) return r.seconds(Math.max(1, Math.ceil(seconds)));
  if (seconds < RETRY_MINUTES_LIMIT) return r.minutes(Math.ceil(seconds / SECONDS_PER_MINUTE));
  return r.hours(Math.ceil(seconds / SECONDS_PER_HOUR));
}
