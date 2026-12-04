import { z } from 'zod';
import { CurrencyCode, IsoDate, Rate } from './primitives';

/**
 * Most calendar days that one `GET /v1/rates` request may span, both ends included. The backfill
 * window of the worker is smaller, so a client can read all the server holds in one request.
 */
export const MAX_RATES_RANGE_DAYS = 120;

/** Most currencies one day of the rate table can hold. A guard for the response schema. */
export const MAX_RATES_PER_DAY = 200;

/** Seconds that a client or a shared cache may reuse a rates response (`Cache-Control: max-age`). */
export const RATES_MAX_AGE_SECONDS = 900;

/** Whole days from `a` to `b` (both `YYYY-MM-DD`), counting no time zone. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * Query of `GET /v1/rates?from=YYYY-MM-DD&to=YYYY-MM-DD`. Both ends are included. `from` must not
 * be after `to`, and the range must not span more than `MAX_RATES_RANGE_DAYS` days.
 */
export const RatesQuery = z
  .strictObject({ from: IsoDate, to: IsoDate })
  .refine((q) => q.from <= q.to, { message: '`from` must not be after `to`', path: ['from'] })
  .refine((q) => daysBetween(q.from, q.to) + 1 <= MAX_RATES_RANGE_DAYS, {
    message: `Range is longer than ${MAX_RATES_RANGE_DAYS} days`,
    path: ['to'],
  });
/** Rates query type. */
export type RatesQuery = z.infer<typeof RatesQuery>;

/** Rates of one published day against the provider base: quote code to decimal string. */
export const DayRates = z
  .record(CurrencyCode, Rate)
  .refine((r) => Object.keys(r).length <= MAX_RATES_PER_DAY, 'Too many currencies in one day');
/** Rates of one day type. */
export type DayRates = z.infer<typeof DayRates>;

/**
 * Response of `GET /v1/rates`. `rates` maps each published date in the range to its quotes:
 * `rates[date][quote]` is the price of 1 unit of `base` in `quote` as the decimal string exactly as
 * the provider published it. A day with no
 * published rate (weekend, holiday, not fetched yet) is absent; the client falls back to the last
 * earlier date (D12, at most `MAX_RATE_LOOKBACK_DAYS` back). `base` itself has no entry: its rate
 * is 1. `source` names the provider.
 */
export const RatesResponse = z.strictObject({
  base: CurrencyCode,
  source: z.string().min(1).max(32),
  from: IsoDate,
  to: IsoDate,
  rates: z.record(IsoDate, DayRates),
});
/** Rates response type. */
export type RatesResponse = z.infer<typeof RatesResponse>;
