import { sql } from 'drizzle-orm';
import { check, date, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Cache of public exchange rates (D12). One row for each published date, base, and quote:
 * `rate` is the decimal string exactly as the provider published it, never a float. The worker
 * fills the table with idempotent upserts; `GET /v1/rates` reads it. A day with no published rate
 * has no rows. The table holds public data only: no group, member, or device reference.
 */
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
 * `source` of a rate that came from the wider, blended Frankfurter data and not from the named
 * reference provider (ECB). The worker stores such a rate once and never replaces it, and the
 * public rates answer names the reference source, not this one.
 */
export const FX_BLEND_SOURCE = 'frankfurter-blend';

/** Row read from `fx_rates`. */
export type FxRateRow = typeof fxRates.$inferSelect;
