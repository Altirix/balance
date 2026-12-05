import { and, asc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  checkProviderRate,
  FX_LOOKBACK_DAYS,
  type ProviderRateClaim,
  type ProviderRateVerdict,
  type RateTable,
} from '@balance/core';
import type { Transaction } from '../db/client';
import { fxRates } from '../db/schema/fx-rates';
import { RATES_BASE } from '../routes/rates';

/** Fixed reason of a push result for a provider rate that is not the server rate (S3). */
export const RATE_MISMATCH_REASON =
  'This rate is not the provider rate that the server has for this date.';

/** Fixed reason of a push result for a provider rate that the server cannot give yet (S3). */
export const RATE_UNAVAILABLE_REASON =
  'The server has no final provider rate for this date yet.';

const MS_PER_DAY = 86_400_000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Reads the part of `fx_rates` that a lock of `date` for `from` and `to` uses, as a core
 * `RateTable`: the days `date - FX_LOOKBACK_DAYS` to `date`, plus the first later day that
 * publishes both currencies (what makes the lock final, `rateIsFinal`). Rows of other
 * currencies are not read. Takes no lock: `fx_rates` holds public data that the worker only adds.
 */
async function readLockWindow(
  tx: Transaction,
  date: string,
  from: string,
  to: string,
): Promise<RateTable> {
  const quotes = [...new Set([from, to])].filter((c) => c !== RATES_BASE);
  if (quotes.length === 0) return { pivot: RATES_BASE, days: {} };
  const [later] = await tx
    .select({ date: fxRates.date })
    .from(fxRates)
    .where(
      and(eq(fxRates.base, RATES_BASE), inArray(fxRates.quote, quotes), gt(fxRates.date, date)),
    )
    .groupBy(fxRates.date)
    .having(sql`count(*) = ${quotes.length}`)
    .orderBy(asc(fxRates.date))
    .limit(1);
  const rows = await tx
    .select({ date: fxRates.date, quote: fxRates.quote, rate: fxRates.rate })
    .from(fxRates)
    .where(
      and(
        eq(fxRates.base, RATES_BASE),
        inArray(fxRates.quote, quotes),
        gte(fxRates.date, addDays(date, -FX_LOOKBACK_DAYS)),
        lte(fxRates.date, later?.date ?? date),
      ),
    );
  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) (days[row.date] ??= {})[row.quote] = row.rate;
  return { pivot: RATES_BASE, days };
}

/**
 * Checks provider rate claims of one push against the server rate table (security review
 * M3-14, S3). One table read for each date and currency pair, kept for the rest of the push.
 * The decision needs the projected record (its date, its version, whether it is provisional),
 * which is current only under the group row lock, so the append path calls it there.
 */
export class ServerRateCheck {
  private readonly tables = new Map<string, RateTable>();

  constructor(private readonly tx: Transaction) {}

  /** `ok`, `RATE_MISMATCH`, or `RATE_UNAVAILABLE` for one claim (`checkProviderRate`). */
  async verdict(claim: ProviderRateClaim): Promise<ProviderRateVerdict> {
    const key = `${claim.date}|${claim.from}|${claim.to}`;
    let table = this.tables.get(key);
    if (table === undefined) {
      table = await readLockWindow(this.tx, claim.date, claim.from, claim.to);
      this.tables.set(key, table);
    }
    return checkProviderRate(claim, table);
  }
}
