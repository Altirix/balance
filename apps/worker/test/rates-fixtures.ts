import { CURRENCIES } from '@balance/schema';

/** Codes of the fixture: 30 known currencies other than EUR. */
export const FIXTURE_CODES = CURRENCIES.map((c) => c.code)
  .filter((c) => c !== 'EUR')
  .slice(0, 30);

/** Raw JSON text of a rates object. `overrides` replaces the text of single rates. */
export function ratesText(overrides: Record<string, string> = {}): string {
  const entries = FIXTURE_CODES.map((code, i) => [code, `${1 + i}.${i + 1}5`] as const);
  const all = new Map<string, string>(entries);
  for (const [k, v] of Object.entries(overrides)) all.set(k, v);
  return `{${[...all].map(([k, v]) => `"${k}":${v}`).join(',')}}`;
}

/** Raw JSON text of a single-day Frankfurter answer. */
export function dayBody(
  date: string,
  overrides: Record<string, string> = {},
  base = 'EUR',
): string {
  return `{"amount":1.0,"base":"${base}","date":"${date}","rates":${ratesText(overrides)}}`;
}

/** Raw JSON text of a time series answer for `dates`. */
export function rangeBody(dates: string[], base = 'EUR'): string {
  const days = dates.map((d) => `"${d}":${ratesText()}`).join(',');
  const first = dates[0] ?? '';
  const last = dates.at(-1) ?? '';
  return `{"amount":1.0,"base":"${base}","start_date":"${first}","end_date":"${last}","rates":{${days}}}`;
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
