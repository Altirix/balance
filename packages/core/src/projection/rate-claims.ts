import type { ClientEvent } from '@balance/schema';
import { FxError } from '../fx/errors';
import { lockRate, rateIsFinal, type RateTable } from '../fx/lock';
import { ratesEqual } from '../fx/rate';
import { MoneyError } from '../money/errors';
import { confirmationApplies } from './apply/rate';
import { CONFIRMED_RATE_SOURCE } from './constants';
import { getRecord } from './records';
import type { ProjectionState } from './state';

/**
 * A claim that a rate is the provider rate (M3 security review, S3): what the server checks
 * against its own rate table before it stores the event.
 */
export interface ProviderRateClaim {
  /** Entity date: the expense date or the settled date (D11). */
  readonly date: string;
  /** Original currency. */
  readonly from: string;
  /** Base currency of the group. */
  readonly to: string;
  /** The rate the event stores. */
  readonly rate: string;
  /** The published day the event names, or null when it names none (events before rate dates existed). */
  readonly rateDate: string | null;
}

/**
 * Result of `checkProviderRate`:
 * - `ok`: the rate is the final provider rate of the table for the date;
 * - `RATE_MISMATCH`: the table has a final rate for the date, and it is another rate, or the
 *   named published day is another day;
 * - `RATE_UNAVAILABLE`: the table has no final rate for the date (no published day in the
 *   look-back window, the day may still get its own rate, or a table value is not usable).
 */
export type ProviderRateVerdict = 'ok' | 'RATE_MISMATCH' | 'RATE_UNAVAILABLE';

type RateFields = {
  readonly currency: string;
  readonly rate: string;
  readonly rate_source?: string | undefined;
  readonly rate_date?: string | undefined;
};

function claimOf(fields: RateFields, date: string, base: string): ProviderRateClaim | null {
  if (fields.rate_source !== CONFIRMED_RATE_SOURCE || fields.currency === base) return null;
  return {
    date,
    from: fields.currency,
    to: base,
    rate: fields.rate,
    rateDate: fields.rate_date ?? null,
  };
}

/** True when an update keeps the rate fields and the date of the record as they are. */
function keepsRate(prev: RateFields, prevDate: string, next: RateFields, nextDate: string) {
  return (
    prev.currency === next.currency &&
    prevDate === nextDate &&
    prev.rate === next.rate &&
    prev.rate_source === next.rate_source &&
    prev.rate_date === next.rate_date
  );
}

/**
 * The provider rate claim of a client event on `state` (the state just before the event), or
 * null when the event claims nothing new:
 * - `expense.created`, `settlement.created`: `rate_source: provider` in a currency other than
 *   the base currency;
 * - `expense.updated`, `settlement.updated`: the same, unless the update keeps the currency,
 *   the date, and every rate field of the record (an edit of the title keeps an old rate);
 * - `expense.rate_confirmed`, `settlement.rate_confirmed`: a confirmation that applies
 *   (`confirmationApplies`: the record is provisional and the event names its version), in a
 *   currency other than the base currency. A stale confirmation changes nothing, so it claims
 *   nothing.
 * Provisional and manual rates are never claims. Same currency is never a claim (rate 1).
 */
export function providerRateClaim(
  state: ProjectionState,
  event: ClientEvent,
): ProviderRateClaim | null {
  const base = state.group?.data.base_currency;
  if (base === undefined) return null;
  switch (event.type) {
    case 'expense.created':
      return claimOf(event.payload, event.payload.expense_date, base);
    case 'settlement.created':
      return claimOf(event.payload, event.payload.settled_date, base);
    case 'expense.updated': {
      const prev = getRecord(state, 'expense', event.entity_id);
      const next = event.payload;
      if (
        prev !== undefined &&
        keepsRate(prev.data, prev.data.expense_date, next, next.expense_date)
      ) {
        return null;
      }
      return claimOf(next, next.expense_date, base);
    }
    case 'settlement.updated': {
      const prev = getRecord(state, 'settlement', event.entity_id);
      const next = event.payload;
      if (
        prev !== undefined &&
        keepsRate(prev.data, prev.data.settled_date, next, next.settled_date)
      ) {
        return null;
      }
      return claimOf(next, next.settled_date, base);
    }
    case 'expense.rate_confirmed': {
      const prev = getRecord(state, 'expense', event.entity_id);
      if (prev === undefined || !confirmationApplies(prev, event)) return null;
      const fields = { ...event.payload, currency: prev.data.currency };
      return claimOf(
        { ...fields, rate_source: CONFIRMED_RATE_SOURCE },
        prev.data.expense_date,
        base,
      );
    }
    case 'settlement.rate_confirmed': {
      const prev = getRecord(state, 'settlement', event.entity_id);
      if (prev === undefined || !confirmationApplies(prev, event)) return null;
      const fields = { ...event.payload, currency: prev.data.currency };
      return claimOf(
        { ...fields, rate_source: CONFIRMED_RATE_SOURCE },
        prev.data.settled_date,
        base,
      );
    }
    default:
      return null;
  }
}

/**
 * Checks a provider rate claim against a rate table (S3), with the rule the device uses to pick
 * a provider rate (`lockRate`, then `rateIsFinal`, D12, D13). Rates compare as exact decimals
 * (`ratesEqual`, so "0.86" equals "0.8600"). A named published day must be the day of the lock.
 * The table must hold the days from `date - FX_LOOKBACK_DAYS` to the first day on or after
 * `date` that publishes both currencies. Pure; never throws for a bad rate or table value.
 */
export function checkProviderRate(claim: ProviderRateClaim, table: RateTable): ProviderRateVerdict {
  let lock;
  try {
    lock = lockRate({ table, expenseDate: claim.date, from: claim.from, to: claim.to });
    if (lock.status !== 'locked' || !rateIsFinal(table, claim.date, claim.from, claim.to)) {
      return 'RATE_UNAVAILABLE';
    }
  } catch (error) {
    if (error instanceof FxError || error instanceof MoneyError) return 'RATE_UNAVAILABLE';
    throw error;
  }
  let same: boolean;
  try {
    same = ratesEqual(claim.rate, lock.rate);
  } catch (error) {
    if (!(error instanceof FxError)) throw error;
    same = false;
  }
  if (!same) return 'RATE_MISMATCH';
  if (claim.rateDate !== null && claim.rateDate !== lock.rateDate) return 'RATE_MISMATCH';
  return 'ok';
}
