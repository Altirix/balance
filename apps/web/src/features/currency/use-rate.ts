import { useLiveQuery } from 'dexie-react-hooks';
import { IsoDate } from '@balance/schema';
import { getDb } from '../../db/schema';
import { chooseCachedRate, type RateChoice, type ReadyRate } from '../expenses/rate-draft';
import { rateTextForCore } from './rate-text';

/** What a form knows about the rate of its draft. */
export type DraftRate = { status: 'same' } | { status: 'loading' } | RateChoice;

/** A saved rate that stays while the currency and the date stay the same (edit screens). */
export interface KeptRate {
  currency: string;
  date: string;
  rate: ReadyRate;
}

export interface UseDraftRateInput {
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  currency: string;
  baseCurrency: string;
  /** What the person typed in "Enter my own rate". Empty for the automatic rate. */
  manual: string;
  kept?: KeptRate;
}

/**
 * The rate for a draft in a foreign currency, resolved from the rate cache of this device with
 * `chooseCachedRate` (rate-draft.ts). It resolves again when the date, the currency, or the
 * typed rate changes, and when the cache changes (a refresh while the form is open).
 * A saved rate on an edit screen stays until the currency or the date changes.
 */
export function useDraftRate(input: UseDraftRateInput): DraftRate {
  const { date, currency, baseCurrency, kept } = input;
  const manual = rateTextForCore(input.manual);
  const foreign = currency !== baseCurrency;
  const keepKey = `${date}|${currency}|${baseCurrency}|${manual}`;
  const answer = useLiveQuery(
    async () => {
      if (!IsoDate.safeParse(date).success)
        return { key: keepKey, choice: { status: 'needs-manual' } as const };
      const choice = await chooseCachedRate(getDb(), { date, currency, baseCurrency, manual });
      return { key: keepKey, choice };
    },
    [keepKey],
    undefined,
  );
  if (!foreign) return { status: 'same' };
  if (manual === '' && kept !== undefined && kept.currency === currency && kept.date === date) {
    return kept.rate;
  }
  if (answer === undefined || answer.key !== keepKey) return { status: 'loading' };
  return answer.choice;
}
