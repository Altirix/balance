import { and, asc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  FX_LOOKBACK_DAYS,
  FxError,
  lockRate,
  MoneyError,
  rateIsFinal,
  type RateTable,
} from '@balance/core';
import { fxRates, type Database, type Transaction } from '@balance/api/store';
import { FRANKFURTER_BASE } from './frankfurter';

/** Pivot currency of the stored rates: every `fx_rates` row is for 1 unit of it (D12). */
export const RATE_PIVOT = FRANKFURTER_BASE;

const MS_PER_DAY = 86_400_000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Reads the stored rates that a lock of any run date from `from` to `to` can use, as a core
 * `RateTable`: the days `from - FX_LOOKBACK_DAYS` to `to`, plus the first later day that
 * publishes all `quotes` (the pivot needs none). That one day is what makes the rate of `to`
 * final (`rateIsFinal`, D13); without it the table holds no day after the run. Rows of other
 * quotes are not read, so the table stays small however many currencies the provider has.
 */
export async function readRateTable(
  db: Database | Transaction,
  currencies: readonly string[],
  from: string,
  to: string,
): Promise<RateTable> {
  const quotes = [...new Set(currencies)].filter((c) => c !== RATE_PIVOT);
  if (quotes.length === 0) return { pivot: RATE_PIVOT, days: {} };
  const [later] = await db
    .select({ date: fxRates.date })
    .from(fxRates)
    .where(and(eq(fxRates.base, RATE_PIVOT), inArray(fxRates.quote, quotes), gt(fxRates.date, to)))
    .groupBy(fxRates.date)
    .having(sql`count(*) = ${quotes.length}`)
    .orderBy(asc(fxRates.date))
    .limit(1);
  const rows = await db
    .select({ date: fxRates.date, quote: fxRates.quote, rate: fxRates.rate })
    .from(fxRates)
    .where(
      and(
        eq(fxRates.base, RATE_PIVOT),
        inArray(fxRates.quote, quotes),
        gte(fxRates.date, addDays(from, -FX_LOOKBACK_DAYS)),
        lte(fxRates.date, later?.date ?? to),
      ),
    )
    .orderBy(asc(fxRates.date));
  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) (days[row.date] ??= {})[row.quote] = row.rate;
  return { pivot: RATE_PIVOT, days };
}

/** Why a run waits for a rate. Codes only, for the log. */
export type RateWaitCode = 'RATE_PENDING' | 'RATE_TABLE_INVALID';

/** The rate decision for one run of a foreign currency bill. */
export type RunRate =
  | { kind: 'rate'; rate: { rate: string; source: 'provider'; rateDate: string } }
  | { kind: 'wait'; code: RateWaitCode };

/**
 * The provider rate of one run date, or the order to wait. A run gets a rate only when it is
 * final (D13): `lockRate` finds the rate of the run date (or the latest earlier day within the
 * look-back window) and `rateIsFinal` says that a day on or after the run date publishes both
 * currencies. The rate keeps its published date (`rateDate`, the run's `rate_date`), which is
 * earlier than the run date on a weekend or holiday. Before that a later publication could still
 * give the run date its own rate, and a posted expense is never repriced by the worker. A run
 * that waits is not posted and the bill keeps its `next_due`, so the next tick asks again. Never
 * throws for a rate problem.
 */
export function lockRunRate(table: RateTable, date: string, from: string, to: string): RunRate {
  try {
    const lock = lockRate({ table, expenseDate: date, from, to });
    if (lock.status !== 'locked' || !rateIsFinal(table, date, from, to)) {
      return { kind: 'wait', code: 'RATE_PENDING' };
    }
    // A provider lock always names its published day: the run date or an earlier day (D12).
    const rateDate = lock.rateDate ?? date;
    return { kind: 'rate', rate: { rate: lock.rate, source: 'provider', rateDate } };
  } catch (err) {
    if (err instanceof FxError || err instanceof MoneyError) {
      return { kind: 'wait', code: 'RATE_TABLE_INVALID' };
    }
    throw err;
  }
}
