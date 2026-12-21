import { and, asc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import { FX_LOOKBACK_DAYS, type RateTable } from '@balance/core';
import { addDays } from '../local-date';
import type { Database, Transaction } from './client';
import { fxRates } from './schema/fx-rates';

/** The only provider quotes EUR: every `fx_rates` row is for 1 EUR (D12). */
export const RATES_BASE = 'EUR';

/**
 * The stored rates that a lock of any date from `from` to `to` can use: the days
 * `from - FX_LOOKBACK_DAYS` to `to`, plus the first later day that publishes all `currencies`.
 * That one day makes the rate of `to` final (`rateIsFinal`, D13); it is looked for up to
 * `lastDay`, if given. Rows of other currencies are not read. No lock: the worker only adds rows.
 */
export async function readRateTable(
  db: Database | Transaction,
  currencies: readonly string[],
  from: string,
  to: string,
  lastDay?: string,
): Promise<RateTable> {
  const quotes = [...new Set(currencies)].filter((c) => c !== RATES_BASE);
  if (quotes.length === 0) return { pivot: RATES_BASE, days: {} };
  const ofQuotes = and(eq(fxRates.base, RATES_BASE), inArray(fxRates.quote, quotes));
  const until = lastDay === undefined ? undefined : lte(fxRates.date, lastDay);
  const [later] = await db
    .select({ date: fxRates.date })
    .from(fxRates)
    .where(and(ofQuotes, gt(fxRates.date, to), until))
    .groupBy(fxRates.date)
    .having(sql`count(*) = ${quotes.length}`)
    .orderBy(asc(fxRates.date))
    .limit(1);
  const rows = await db
    .select({ date: fxRates.date, quote: fxRates.quote, rate: fxRates.rate })
    .from(fxRates)
    .where(
      and(
        ofQuotes,
        gte(fxRates.date, addDays(from, -FX_LOOKBACK_DAYS)),
        lte(fxRates.date, later?.date ?? to),
      ),
    );
  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) (days[row.date] ??= {})[row.quote] = row.rate;
  return { pivot: RATES_BASE, days };
}
