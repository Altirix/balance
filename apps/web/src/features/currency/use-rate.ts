import { useLiveQuery } from '../../db/live';
import { IsoDate } from '@balance/schema';
import { getDb } from '../../db/store';
import { chooseCachedRate, type RateChoice, type ReadyRate } from '../expenses/rate-draft';
import { rateTextForCore } from '../../components/rate-text';

export type DraftRate = { status: 'same' } | { status: 'loading' } | RateChoice;

/** A saved rate that stays while the currency and the date stay the same (edit screens). */
export interface KeptRate {
  currency: string;
  date: string;
  rate: ReadyRate;
}

/**
 * The rate of a foreign draft from this device's rate cache (`chooseCachedRate`). It resolves
 * again when the date, currency or typed rate change, and when the cache changes while the form
 * is open. `manual` is the typed own rate, '' for the automatic one.
 */
export function useDraftRate(input: {
  date: string;
  currency: string;
  baseCurrency: string;
  manual: string;
  kept?: KeptRate;
}): DraftRate {
  const { date, currency, baseCurrency, kept } = input;
  const manual = rateTextForCore(input.manual);
  const key = `${date}|${currency}|${baseCurrency}|${manual}`;
  const answer = useLiveQuery(
    async () => ({
      key,
      choice: IsoDate.safeParse(date).success
        ? await chooseCachedRate(getDb(), { date, currency, baseCurrency, manual })
        : ({ status: 'needs-manual' } as const),
    }),
    [key],
    undefined,
  );
  if (currency === baseCurrency) return { status: 'same' };
  if (manual === '' && kept !== undefined && kept.currency === currency && kept.date === date) {
    return kept.rate;
  }
  if (answer === undefined || answer.key !== key) return { status: 'loading' };
  return answer.choice;
}
