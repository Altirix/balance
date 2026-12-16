import { CURRENCIES } from '@balance/schema';

/** Codes of the fixture: 30 known currencies other than EUR. */
export const FIXTURE_CODES = CURRENCIES.map((c) => c.code)
  .filter((c) => c !== 'EUR')
  .slice(0, 30);

/** Codes that the reference answer of the fixture lacks: known currencies after the first 30. */
export const BLEND_CODES = CURRENCIES.map((c) => c.code)
  .filter((c) => c !== 'EUR')
  .slice(30, 36);

/** Text of one record of a v2 answer. `rate` is raw JSON text. */
export function record(date: string, quote: string, rate: string, base = 'EUR'): string {
  return `{"date":"${date}","base":"${base}","quote":"${quote}","rate":${rate}}`;
}

/** Raw JSON text of the records of one day for `FIXTURE_CODES`. `overrides` replaces rate text. */
function dayRecords(
  date: string,
  overrides: Record<string, string>,
  base: string,
  codes: readonly string[],
): string[] {
  const all = new Map<string, string>(
    codes.map((code, i) => [code, `${1 + i}.${i + 1}5`] as const),
  );
  for (const [k, v] of Object.entries(overrides)) all.set(k, v);
  // The identity record that v2 sends for the base itself.
  return [record(date, base, '1.0', base), ...[...all].map(([k, v]) => record(date, k, v, base))];
}

/** Raw JSON text of a single-day v2 answer: a flat array of `{date, base, quote, rate}`. */
export function dayBody(
  date: string,
  overrides: Record<string, string> = {},
  base = 'EUR',
  codes: readonly string[] = FIXTURE_CODES,
): string {
  return `[${dayRecords(date, overrides, base, codes).join(',')}]`;
}

/** Raw JSON text of an answer for `dates`, day after day. */
export function rangeBody(
  dates: string[],
  base = 'EUR',
  codes: readonly string[] = FIXTURE_CODES,
): string {
  return `[${dates.flatMap((d) => dayRecords(d, {}, base, codes)).join(',')}]`;
}

/** A recorded call of the fake fetch. */
export interface Call {
  url: string;
  init: RequestInit | undefined;
}

export type Responder = (url: string, call: number) => Response | Promise<Response>;

/** A fetch that records its calls and answers from `respond`. */
export function fakeFetch(respond: Responder): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return Promise.resolve(respond(url, calls.length));
  }) as typeof fetch;
  return { fetch: f, calls };
}

export function json(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
