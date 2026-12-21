import { eq } from 'drizzle-orm';
import { RATE_FINAL_SEARCH_DAYS, RATE_QUOTES_REFRESH_SECONDS } from '@balance/schema';
import {
  checkProviderRate,
  type ProviderRateClaim,
  type ProviderRateVerdict,
  type RateTable,
} from '@balance/core';
import type { Database, Transaction } from '../db/client';
import { RATES_BASE, readRateTable } from '../db/rate-table';
import { fxRates } from '../db/schema/fx-rates';
import { QuotaExceededError } from '../security/quota';
import { addDays } from '../local-date';

export const RATE_MISMATCH_REASON =
  'This rate is not the provider rate that the server has for this date.';

export const RATE_UNAVAILABLE_REASON = 'The server has no final provider rate for this date yet.';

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
      const { date } = claim;
      const lastDay = addDays(date, RATE_FINAL_SEARCH_DAYS);
      table = await readRateTable(this.tx, [claim.from, claim.to], date, date, lastDay);
      this.tables.set(key, table);
    }
    return checkProviderRate(claim, table);
  }
}
