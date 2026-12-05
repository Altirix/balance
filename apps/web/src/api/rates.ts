import { RatesResponse } from '@balance/schema';
import { API_BASE_URL, API_PREFIX } from '../config';
import { ApiError } from './client';

/**
 * Provider rates for a date range, as the rate cache stores them: `days[date][quote]` is `quote`
 * units for 1 `base` unit, the decimal string as published (D12). A day without publication has
 * no key.
 */
export interface RatesRange {
  base: string;
  days: Record<string, Record<string, string>>;
}

/** Reads provider rates for `from` to `to` (both included, `YYYY-MM-DD`). */
export type FetchRates = (
  range: { from: string; to: string },
  signal?: AbortSignal,
) => Promise<RatesRange>;

/**
 * `GET /v1/rates?from=&to=`: public provider rates from the server's cache (02 Architecture,
 * 06 Privacy). It sends no group token and no group or device information. The range must respect
 * `MAX_RATES_RANGE_DAYS`. Throws `ApiError` (`network`, `http`, or `response` for a reply that
 * fails `RatesResponse`).
 */
export const fetchRates: FetchRates = async (range, signal) => {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  const init: RequestInit = { method: 'GET', headers: { Accept: 'application/json' } };
  if (signal) init.signal = signal;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${API_PREFIX}/rates?${query}`, init);
  } catch {
    throw new ApiError('network', 0, 'network');
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  if (!response.ok) throw new ApiError('http', response.status, 'rates_unavailable');
  const parsed = RatesResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', response.status, 'invalid_response');
  return { base: parsed.data.base, days: parsed.data.rates };
};
