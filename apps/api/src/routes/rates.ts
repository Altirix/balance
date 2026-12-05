import { createHash } from 'node:crypto';
import { and, asc, between, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { RATES_MAX_AGE_SECONDS, RatesQuery, type RatesResponse } from '@balance/schema';
import type { Database } from '../db/client';
import { FX_BLEND_SOURCE, fxRates } from '../db/schema/fx-rates';
import { errorBody } from '../http/errors';
import { toIssues } from '../http/request';
import type { RateLimits } from '../security/rate-limit';

/** Path of the public rate table, under the API prefix. */
export const RATES_PATH = '/rates';

/**
 * Base currency of the stored rates. The only provider so far (Frankfurter, ECB) quotes EUR; a
 * second provider with another base (O5) needs a `base` query parameter and a source choice.
 */
export const RATES_BASE = 'EUR';

/** Provider name reported when the range holds no rows yet. */
const DEFAULT_RATES_SOURCE = 'frankfurter';

/** `Cache-Control` of a rates answer. The table changes once a day at most. */
export const RATES_CACHE_CONTROL = `public, max-age=${RATES_MAX_AGE_SECONDS}`;

/** True when an `If-None-Match` header holds `etag` (weak comparison, list, or `*`). */
function matches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === etag);
}

/**
 * `GET /v1/rates?from=YYYY-MM-DD&to=YYYY-MM-DD`: the cached public rates of the worker, so that
 * clients never call a provider themselves (06 Privacy section 3). Public data: no group token.
 * It has an IP budget, a bounded range (`MAX_RATES_RANGE_DAYS`), and it is cacheable: a strong
 * `ETag` of the body, `Cache-Control: public, max-age`, and `304` for a matching `If-None-Match`.
 * The request carries no group or device information, and nothing is logged.
 */
export function rateRoutes(db: Database, limits: Pick<RateLimits, 'rates'>): Hono {
  const routes = new Hono();

  routes.get(RATES_PATH, limits.rates, async (c) => {
    const query = RatesQuery.safeParse(c.req.query());
    if (!query.success) {
      return c.json(errorBody('invalid_request', 'Query is invalid.', toIssues(query.error)), 400);
    }
    const { from, to } = query.data;
    const rows = await db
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
      // One name for the answer: the reference source. A quote that came from the blend has its
      // own source in the table, but the answer names the reference one.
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
  });

  return routes;
}
