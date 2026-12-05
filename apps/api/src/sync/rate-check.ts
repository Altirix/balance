import { and, asc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import { RATE_FINAL_SEARCH_DAYS, RATE_QUOTES_REFRESH_SECONDS } from '@balance/schema';
import {
  checkProviderRate,
  FX_LOOKBACK_DAYS,
  type ProviderRateClaim,
  type ProviderRateVerdict,
  type RateTable,
} from '@balance/core';
import type { Database, Transaction } from '../db/client';
import { fxRates } from '../db/schema/fx-rates';
import { RATES_BASE } from '../routes/rates';
import { QuotaExceededError } from '../security/quota';

/** Fixed reason of a push result for a provider rate that is not the server rate (S3). */
export const RATE_MISMATCH_REASON =
  'This rate is not the provider rate that the server has for this date.';

/** Fixed reason of a push result for a provider rate that the server cannot give yet (S3). */
export const RATE_UNAVAILABLE_REASON = 'The server has no final provider rate for this date yet.';

const MS_PER_DAY = 86_400_000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Reads the part of `fx_rates` that a lock of `date` for `from` and `to` uses, as a core
 * `RateTable`: the days `date - FX_LOOKBACK_DAYS` to `date`, plus the first later day up to
 * `date + RATE_FINAL_SEARCH_DAYS` that publishes both currencies (what makes the lock final,
 * `rateIsFinal`). Both reads are bounded date ranges of the primary key (M4 security review,
 * T5). Rows of other currencies are not read. Takes no lock: `fx_rates` holds public data that
 * the worker only adds.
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
      and(
        eq(fxRates.base, RATES_BASE),
        inArray(fxRates.quote, quotes),
        gt(fxRates.date, date),
        lte(fxRates.date, addDays(date, RATE_FINAL_SEARCH_DAYS)),
      ),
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
 * The currencies that `fx_rates` has ever held for the base, kept in memory for
 * `RATE_QUOTES_REFRESH_SECONDS` (M4 security review, T5). A claim in any other currency can
 * never pass, so it is refused with no window read. The worker only adds rows, so a list that is
 * a little old can only miss a currency that is brand new; such a claim gets `RATE_UNAVAILABLE`
 * until the next refresh, and the device asks again later.
 */
export class RateQuoteDirectory {
  private quotes: ReadonlySet<string> | null = null;
  private readAt = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * True when the table has held `currency` (the base always counts). `reader` is the open
   * transaction of the push, so the read never waits for a second connection.
   */
  async has(reader: Pick<Database, 'selectDistinct'>, currency: string): Promise<boolean> {
    if (currency === RATES_BASE) return true;
    const t = this.now();
    if (this.quotes === null || t - this.readAt > RATE_QUOTES_REFRESH_SECONDS * 1000) {
      const rows = await reader
        .selectDistinct({ quote: fxRates.quote })
        .from(fxRates)
        .where(eq(fxRates.base, RATES_BASE));
      this.quotes = new Set(rows.map((r) => r.quote));
      this.readAt = t;
    }
    return this.quotes.has(currency);
  }
}

/** Options of a `ServerRateCheck`. */
export interface RateCheckOptions {
  /** Most window reads for one push (`sync.maxRateLookupsPerPush`). */
  maxLookups: number;
  /** Currencies the table ever held. Left out (store tests), every claim reads its window. */
  quotes?: RateQuoteDirectory;
}

/**
 * Checks provider rate claims of one push against the server rate table (security review
 * M3 review, S3). One table read for each date and currency pair, kept for the rest of the push.
 * The decision needs the projected record (its date, its version, whether it is provisional),
 * which is current only under the group row lock, so the append path calls it there.
 *
 * Cost bounds (M4 review, T5): a currency the table never had is refused with no window read; a push
 * may need at most `maxLookups` window reads, and one more throws `QuotaExceededError`
 * (`batch_bytes`, so 413 `batch_too_large`: the client sends fewer events at a time).
 */
export class ServerRateCheck {
  private readonly tables = new Map<string, RateTable>();

  constructor(
    private readonly tx: Transaction,
    private readonly options: RateCheckOptions,
  ) {}

  /** `ok`, `RATE_MISMATCH`, or `RATE_UNAVAILABLE` for one claim (`checkProviderRate`). */
  async verdict(claim: ProviderRateClaim): Promise<ProviderRateVerdict> {
    const key = `${claim.date}|${claim.from}|${claim.to}`;
    let table = this.tables.get(key);
    if (table === undefined) {
      const quotes = this.options.quotes;
      if (quotes !== undefined) {
        const known =
          (await quotes.has(this.tx, claim.from)) && (await quotes.has(this.tx, claim.to));
        if (!known) return 'RATE_UNAVAILABLE';
      }
      if (this.tables.size >= this.options.maxLookups) throw new QuotaExceededError('batch_bytes');
      table = await readLockWindow(this.tx, claim.date, claim.from, claim.to);
      this.tables.set(key, table);
    }
    return checkProviderRate(claim, table);
  }
}
