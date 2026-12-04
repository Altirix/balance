import {
  MAX_RATE_LOOKBACK_DAYS,
  MAX_RATES_RANGE_DAYS,
  RATES_MAX_AGE_SECONDS,
} from '@balance/schema';

/**
 * Days of provider rates that a routine refresh asks for, ending today. A device that goes
 * offline holds the latest rates of this window for provisional rates (D13).
 */
export const RATE_CACHE_DAYS = 31;

/**
 * Days that cached rates are kept, counted back from today. Older rows are pruned after each
 * refresh. One `GET /v1/rates` request can span the whole window.
 */
export const RATE_CACHE_KEEP_DAYS = MAX_RATES_RANGE_DAYS;

/** Most days of one rates request (the server limit). */
export const RATE_REQUEST_MAX_DAYS = MAX_RATES_RANGE_DAYS;

/** Days before a date that a lock may use (D12). A fetch for a record covers them. */
export const RATE_LOOKBACK_DAYS = MAX_RATE_LOOKBACK_DAYS;

/** Wait between two routine refreshes of the rate cache, in milliseconds. */
export const RATE_REFRESH_MS = 6 * 60 * 60_000;

/**
 * Wait between refreshes while a provisional rate waits for its final rate, in milliseconds.
 * Equal to the server's `Cache-Control: max-age` on rates, so no refresh reads a stale reply.
 */
export const RATE_PENDING_REFRESH_MS = RATES_MAX_AGE_SECONDS * 1000;

/** Most rates requests in one refresh: the routine window plus older provisional dates. */
export const RATE_MAX_REQUESTS_PER_REFRESH = 3;

/** Key in `meta` of the time (ms since epoch) of the last rate refresh attempt. */
export const RATE_REFRESHED_AT_KEY = 'fx_rates_refreshed_at';
