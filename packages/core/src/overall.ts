import { convertMinor, nearestCachedRate, type RateTable } from './fx';
import { CodedError } from './money/errors';

/** A balance in minor units of its currency. */
export interface CurrencyAmount {
  readonly amount: number;
  readonly currency: string;
}

/**
 * What several balances come to as one amount, for display only: nothing is stored or settled with
 * it. The currency is the one most balances have; on a tie, the one that comes first. The others
 * convert at the latest cached rate of `today` (`nearestCachedRate`). Null when there are fewer
 * than two balances, or when one has no usable rate: a total that leaves money out would be wrong.
 */
export function overallBalance(
  balances: readonly CurrencyAmount[],
  table: RateTable,
  today: string,
): CurrencyAmount | null {
  if (balances.length < 2) return null;
  const counts = new Map<string, number>();
  for (const { currency } of balances) counts.set(currency, (counts.get(currency) ?? 0) + 1);
  let currency = '';
  // A Map keeps the order of the balances, so a later currency has to beat the first one.
  for (const [code, n] of counts) if (n > (counts.get(currency) ?? 0)) currency = code;
  try {
    let amount = 0;
    for (const balance of balances) {
      if (balance.amount === 0) continue;
      const rate = nearestCachedRate(table, today, balance.currency, currency)?.rate;
      if (rate === undefined) return null;
      amount += convertMinor(balance.amount, rate, balance.currency, currency);
    }
    return { amount, currency };
  } catch (error) {
    // A currency this version does not know, or an amount past the money range.
    if (error instanceof CodedError) return null;
    throw error;
  }
}
