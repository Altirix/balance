import { createHash } from 'node:crypto';
import { and, asc, between, eq } from 'drizzle-orm';
import { RATES_MAX_AGE_SECONDS, type RatesQuery, type RatesResponse } from '@balance/schema';
import { FX_BLEND_SOURCE, fxRates } from '../db/schema/fx-rates';
import type { Api, ApiContext } from '../http/route';

/** The only provider quotes EUR; another base (O5) needs a `base` query parameter. */
export const RATES_BASE = 'EUR';

const DEFAULT_RATES_SOURCE = 'frankfurter';

const RATES_CACHE_CONTROL = `public, max-age=${RATES_MAX_AGE_SECONDS}`;

function matches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === etag);
}

/** Clients never call a provider themselves (06 Privacy 3); nothing about the caller is logged. */
export async function rates(c: ApiContext, api: Api, query: RatesQuery): Promise<Response> {
  const { from, to } = query;
  const rows = await api.db
    .select({
      date: fxRates.date,
      quote: fxRates.quote,
      rate: fxRates.rate,
      source: fxRates.source,
    })
    .from(fxRates)
    .where(and(eq(fxRates.base, RATES_BASE), between(fxRates.date, from, to)))
    .orderBy(asc(fxRates.date), asc(fxRates.quote));

  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) (days[row.date] ??= {})[row.quote] = row.rate;
  const body: RatesResponse = {
    base: RATES_BASE,
    // The answer names the reference source, also for blended quotes.
    source:
      rows.find((r) => r.source !== FX_BLEND_SOURCE)?.source ??
      rows[0]?.source ??
      DEFAULT_RATES_SOURCE,
    from,
    to,
    rates: days,
  };
  const json = JSON.stringify(body);
  const etag = `"${createHash('sha256').update(json).digest('hex').slice(0, 32)}"`;
  c.header('ETag', etag);
  c.header('Cache-Control', RATES_CACHE_CONTROL);
  if (matches(c.req.header('if-none-match'), etag)) return c.body(null, 304);
  c.header('Content-Type', 'application/json');
  return c.body(json, 200);
}
