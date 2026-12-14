import { RatesResponse } from '@balance/schema';
import { apiFetch, ApiError, invalidResponse, readJson } from './client';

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
 * `GET /v1/rates?from=&to=`: public provider rates from the server's cache (06 Privacy). It sends
 * no group token, no account session, and no group or device information. The range must respect
 * `MAX_RATES_RANGE_DAYS`.
 */
export const fetchRates: FetchRates = async (range, signal) => {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  const response = await apiFetch(`/rates?${query}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    auth: null,
    ...(signal ? { signal } : {}),
  });
  const json = await readJson(response);
  if (!response.ok) throw new ApiError('http', response.status, 'rates_unavailable');
  const reply = RatesResponse.safeParse(json).data ?? invalidResponse(response.status);
  return { base: reply.base, days: reply.rates };
};
