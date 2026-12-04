import { RATE_LOOKBACK_DAYS, REPLACEABLE_RATE_SOURCE } from '../constants';
import { throwIfViolations } from '../errors';
import type { AppliedEvent } from '../state';

const DAY_MS = 86_400_000;

function utcDay(date: string): number | null {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms / DAY_MS;
}

/** A rate confirmation changes a provisional record, and only from its current version. */
export function confirmationApplies(
  prev: { readonly version: number; readonly data: { readonly rate_source?: string | undefined } },
  event: AppliedEvent,
): boolean {
  if (prev.data.rate_source !== REPLACEABLE_RATE_SOURCE) return false;
  return event.base_version === prev.version;
}

/** RATE_DATE_IN_WINDOW: the rate date is the entity date or up to the look-back days before it. */
export function checkConfirmationRateDate(
  rateDate: string | undefined,
  entityDate: string,
  event: AppliedEvent,
): void {
  if (rateDate === undefined) return;
  const rate = utcDay(rateDate);
  const entity = utcDay(entityDate);
  const back = rate === null || entity === null ? -1 : entity - rate;
  if (back >= 0 && back <= RATE_LOOKBACK_DAYS) return;
  throwIfViolations(
    [{ invariant: 'RATE_DATE_IN_WINDOW', message: `rate date ${rateDate} for ${entityDate}` }],
    event.id,
  );
}
