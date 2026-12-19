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
import { addDays } from '../local-date';

export const RATE_MISMATCH_REASON =
  'This rate is not the provider rate that the server has for this date.';

export const RATE_UNAVAILABLE_REASON = 'The server has no final provider rate for this date yet.';

/**
 * The lookback window plus the first later day that makes the lock final: bounded key ranges (T5).
 * No lock: the worker only adds rows.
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
 * Cached for `RATE_QUOTES_REFRESH_SECONDS` (T5): an unknown currency is refused with no window
 * read; a brand-new one is `RATE_UNAVAILABLE` until the refresh.
 */
export class RateQuoteDirectory {
  private quotes: ReadonlySet<string> | null = null;
  private readAt = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** `reader` is the push transaction, so it never waits for a second connection. */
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

export interface RateCheckOptions {
  maxLookups: number;
  /** Left out (store tests): every claim reads its window. */
  quotes?: RateQuoteDirectory;
}

/**
 * Provider rate claims (S3), under the group row lock. One read per date and pair; past
 * `maxLookups` throws `QuotaExceededError` (413 `batch_too_large`, T5).
 */
export class ServerRateCheck {
  private readonly tables = new Map<string, RateTable>();

  constructor(
    private readonly tx: Transaction,
    private readonly options: RateCheckOptions,
  ) {}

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
