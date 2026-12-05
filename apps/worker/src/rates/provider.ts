/**
 * Rate provider interface (D12). A provider turns a date into the published rates against its
 * own base currency. Rates are decimal strings exactly as published, never floats (D11, I12).
 * A second provider (O5) implements the same interface; the job and the cache table do not change.
 */

/** Rates of one published day. `rates` maps a quote code to its decimal string. */
export interface RateSnapshot {
  /** Base currency of every rate: 1 unit of `base` is `rates[quote]` units of `quote`. */
  base: string;
  /** The day the provider published the rates for. It can be before the day asked for. */
  date: string;
  rates: Record<string, string>;
  /**
   * Source of the quotes that did not come from the provider's own reference source, by quote
   * code. A quote not named here has the `source` of the provider. Stored with each rate so
   * that a day can be traced to where each of its rates came from.
   */
  sources?: Record<string, string>;
}

/** A source of daily rates. */
export interface RateProvider {
  /** Short stable name, stored in `fx_rates.source`. */
  readonly name: string;
  /** Base currency of every rate the provider returns. */
  readonly base: string;
  /**
   * Sources whose rates are kept as first stored: a later answer never replaces a stored rate of
   * the day, because the source can change its answer for a past day (a blend of many providers
   * moves when one of them is late). Optional; none by default.
   */
  readonly pinnedSources?: readonly string[];
  /**
   * Rates of a day, or the latest published ones. For a day with no publication (weekend,
   * holiday) a provider may answer with the last earlier day: `date` of the result says which.
   */
  fetchRates(date: string | 'latest'): Promise<RateSnapshot>;
  /**
   * All published days from `from` to `to`, both included, in date order. Days with no
   * publication are absent. Optional: without it the job fetches day by day.
   */
  fetchRange?(from: string, to: string): Promise<RateSnapshot[]>;
}

/** Why a provider call failed. Codes only; a message never holds response data. */
export type RateProviderErrorCode =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP_STATUS'
  | 'TOO_LARGE'
  | 'BAD_RESPONSE'
  | 'BAD_BASE'
  | 'FUTURE_DATE'
  | 'TOO_FEW_CURRENCIES';

/** A failed provider call. The message is the code, so logging it leaks nothing. */
export class RateProviderError extends Error {
  constructor(
    readonly code: RateProviderErrorCode,
    /** HTTP status for `HTTP_STATUS`. */
    readonly status?: number,
  ) {
    super(status === undefined ? code : `${code} ${status}`);
    this.name = 'RateProviderError';
  }

  /** True when trying again can help: network, timeout, 429, and 5xx. */
  get retryable(): boolean {
    if (this.code === 'NETWORK' || this.code === 'TIMEOUT') return true;
    return this.code === 'HTTP_STATUS' && (this.status === 429 || (this.status ?? 0) >= 500);
  }
}
