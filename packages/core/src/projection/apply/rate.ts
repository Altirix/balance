import { rateDateInWindow } from '../../fx/lock';
import { REPLACEABLE_RATE_SOURCE } from '../constants';
import { throwIfViolations } from '../errors';
import type { AppliedEvent, RecordMeta } from '../state';

/**
 * True when a rate confirmation (D13, 04 Algorithms section 4.5) changes the record:
 * - the record has a provisional rate (manual and provider rates are never replaced), and
 * - the device planned it on the current version of the record (`base_version` equals the
 *   version). A confirmation planned before another change (a new date, another device's edit)
 *   is stale: its rate may belong to the old date. It changes nothing, raises no conflict, and
 *   the next plan on the newer state confirms the record again.
 * Otherwise the event applies as a no-op (the version still moves), like a second confirmation.
 */
export function confirmationApplies(
  prev: RecordMeta & { readonly data: { readonly rate_source?: string | undefined } },
  event: { readonly base_version: number },
): boolean {
  return prev.data.rate_source === REPLACEABLE_RATE_SOURCE && event.base_version === prev.version;
}

/**
 * Throws `INVARIANT_VIOLATION` (RATE_DATE_IN_WINDOW) when a current rate confirmation names a
 * rate date that `lockRate` cannot give for `entityDate`: after it, or more than
 * `FX_LOOKBACK_DAYS` days before it (D12). No rate date (events from before rate dates existed) passes.
 */
export function checkConfirmationRateDate(
  rateDate: string | undefined,
  entityDate: string,
  event: AppliedEvent,
): void {
  if (rateDate === undefined || rateDateInWindow(rateDate, entityDate)) return;
  throwIfViolations(
    [
      {
        invariant: 'RATE_DATE_IN_WINDOW',
        message: `rate date ${rateDate} is not in the look-back window of ${entityDate}`,
      },
    ],
    event.id,
  );
}

/** Copy of `data` whose `rate_date` is `rateDate`, or without one when it is undefined. */
export function withRateDate<T extends { rate_date?: string | undefined }>(
  data: T,
  rateDate: string | undefined,
): T {
  const next = { ...data };
  delete next.rate_date;
  if (rateDate !== undefined) next.rate_date = rateDate;
  return next;
}
