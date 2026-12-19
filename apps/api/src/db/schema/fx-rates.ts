import { sql } from 'drizzle-orm';
import { check, date, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/** Public exchange rates (D12): `rate` is the decimal string as published, never a float. */
export const fxRates = pgTable(
  'fx_rates',
  {
    date: date('date', { mode: 'string' }).notNull(),
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    rate: text('rate').notNull(),
    /** Provider name, for example `frankfurter`. */
    source: text('source').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'fx_rates_pkey', columns: [t.date, t.base, t.quote] }),
    check('fx_rates_base_format', sql`${t.base} ~ '^[A-Z]{3}$'`),
    check('fx_rates_quote_format', sql`${t.quote} ~ '^[A-Z]{3}$' and ${t.quote} <> ${t.base}`),
    check(
      'fx_rates_rate_format',
      sql`length(${t.rate}) <= 32 and ${t.rate} ~ '^(0|[1-9][0-9]*)(\\.[0-9]+)?$' and ${t.rate} ~ '[1-9]'`,
    ),
    check('fx_rates_source_len', sql`length(${t.source}) between 1 and 32`),
  ],
);

/**
 * `source` of a rate from the wider, blended Frankfurter data, not the reference provider (ECB):
 * stored once, never replaced.
 */
export const FX_BLEND_SOURCE = 'frankfurter-blend';

export type FxRateRow = typeof fxRates.$inferSelect;
