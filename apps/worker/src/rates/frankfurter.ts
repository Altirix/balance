import { FxError, parseRate } from '@balance/core';
import { CURRENCIES, IsoDate, isKnownCurrency } from '@balance/schema';
import { FX_BLEND_SOURCE, utcDate } from '@balance/api/store';
import { parseJsonKeepingNumbers, plainDecimal } from './json-numbers';
import { RateProviderError, type RateProvider, type RateSnapshot } from './provider';

/** Default `source` of a stored rate when the provider names none; also `RateProvider.name`. */
const FRANKFURTER_NAME = 'frankfurter';

/**
 * Default base URL of the Frankfurter API with its version. Version 2 (`/v2`) is the current
 * one; `/v1` is deprecated. The shape of v2 is taken from the OpenAPI document of the project
 * (`lib/public/v2/openapi.json`, version 2.1.1 at the time of writing) and was checked against
 * the live service on 18 Dec 2026.
 */
export const DEFAULT_FRANKFURTER_URL = 'https://api.frankfurter.dev/v2';

/** Base currency of every stored rate. */
export const FRANKFURTER_BASE = 'EUR';

/** Key of the default reference provider (European Central Bank). */
export const DEFAULT_REFERENCE_PROVIDER = 'ECB';

/** Pattern of a provider or dataset key (`ECB`, `NBP.B`). It goes into the request path. */
export const PROVIDER_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{0,15}$/;

/**
 * What the adapter does for the currencies that the reference provider does not publish:
 * `none` leaves them out (clients use a manual rate); `blend` asks the blended Frankfurter data
 * for them and stores them with the source `frankfurter-blend`.
 */
export type RatesFallback = 'none' | 'blend';

/** `source` stored with the rates of a reference provider: `frankfurter-ecb` for key `ECB`. */
export function referenceSource(key: string): string {
  return `${FRANKFURTER_NAME}-${key.toLowerCase()}`;
}

/** `source` stored with a rate from the blended data. */
export const FRANKFURTER_BLEND_SOURCE = FX_BLEND_SOURCE;

/** Fixed User-Agent: names the software, never the operator, a user, or a group. */
export const RATE_USER_AGENT = 'balance-rate-fetch/1 (+https://github.com/altirix/balance)';

/**
 * Most bytes of a response body. A v2 answer is a flat array with one object (about 70 bytes)
 * for each day and quote: 60 days of the ECB is about 130 KB, 60 days of every known currency
 * about 600 KB.
 */
export const MAX_RESPONSE_BYTES = 4_194_304;
/** Milliseconds until one request is aborted. */
const REQUEST_TIMEOUT_MS = 10_000;
/** Most attempts for one call (the first and the retries). */
const MAX_ATTEMPTS = 3;
/** Wait before the first retry; doubles for each retry. */
const RETRY_BASE_MS = 500;
/** Fewest known currencies in a response. ECB publishes about 30; fewer means a broken answer. */
const MIN_CURRENCIES = 20;

/** Options of the adapter. Everything that touches the world is injectable for tests. */
export interface FrankfurterOptions {
  /** Base URL with version, no trailing slash needed. Default `DEFAULT_FRANKFURTER_URL`. */
  url?: string;
  /** Key of the reference provider (`/providers/{key}/rates`). Default `ECB`. */
  referenceProvider?: string;
  /** What to do for currencies that the reference provider does not publish. Default `none`. */
  fallback?: RatesFallback;
  /** Told the error code when the fallback call fails; the reference rates are still returned. */
  onFallbackError?: (code: string) => void;
  fetch?: typeof fetch;
  /** The clock: a response dated after `now` is refused. */
  now?: () => Date;
  /** Waits between retries. Default `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxBytes?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  minCurrencies?: number;
}

type Obj = Record<string, unknown>;

/** A failed fetch or body read as a provider error: TIMEOUT when the abort signal fired. */
function transportError(err: unknown): RateProviderError {
  const timedOut =
    err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
  return new RateProviderError(timedOut ? 'TIMEOUT' : 'NETWORK');
}

function isObject(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads a body as text, at most `max` bytes. Throws TOO_LARGE past that. */
async function readBounded(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new RateProviderError('TOO_LARGE');
  }
  if (res.body === null) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new RateProviderError('TOO_LARGE');
    }
    chunks.push(value);
  }
  return decodeUtf8(Buffer.concat(chunks));
}

/** The body as UTF-8 text. Bytes that are not UTF-8 are a broken answer, not a network fault. */
function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new RateProviderError('BAD_RESPONSE');
  }
}

/** Rates of days, by day: `day[date][quote]`. */
type Days = Map<string, Map<string, string>>;

/** Every known currency code except the base, sorted: the candidates of the fallback call. */
const KNOWN_QUOTES = CURRENCIES.map((c) => c.code)
  .filter((c) => c !== FRANKFURTER_BASE)
  .sort();

/** What `fetchRates` and `fetchRange` ask: a day, the latest, or a range. */
type When = { latest: true } | { date: string } | { from: string; to: string };

/**
 * One record of an answer: checks the base, the date (not after `today`) and the shape. Throws
 * `RateProviderError` for a broken record.
 */
function checkedRecord(
  record: unknown,
  today: string,
): { date: string; quote: string; rate: unknown } {
  if (!isObject(record)) throw new RateProviderError('BAD_RESPONSE');
  if (record.base !== FRANKFURTER_BASE) throw new RateProviderError('BAD_BASE');
  const day = IsoDate.safeParse(record.date);
  if (!day.success || typeof record.quote !== 'string') {
    throw new RateProviderError('BAD_RESPONSE');
  }
  if (day.data > today) throw new RateProviderError('FUTURE_DATE');
  return { date: day.data, quote: record.quote, rate: record.rate };
}

/**
 * The rate text of a record when core can use it, else null: the `Rate` schema shape (a plain
 * positive decimal of at most 10 significant digits) and the range of every usable rate (from
 * 1e-10 to below 1e10, `parseRate`). A stored rate outside that range would make every lock of
 * its day fail (`RATE_TABLE_INVALID`), so bills in that currency would wait for ever.
 */
function usableRate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = plainDecimal(raw);
  try {
    parseRate(text);
    return text;
  } catch (err) {
    if (err instanceof FxError) return null;
    throw err;
  }
}

/** Adds a quote of a day when it is a known currency and its rate is usable (`usableRate`). */
function addQuote(quotes: Map<string, string>, code: string, raw: unknown): void {
  if (code === FRANKFURTER_BASE || !isKnownCurrency(code)) return;
  if (quotes.has(code)) throw new RateProviderError('BAD_RESPONSE');
  // A rate that is refused (zero, negative, more than 10 significant digits, out of range, a
  // non-number) is dropped, never rounded or repaired. That currency has no rate for the
  // day; a broken answer as a whole is caught by the minimum currency count.
  const rate = usableRate(raw);
  if (rate !== null) quotes.set(code, rate);
}

/**
 * Frankfurter v2 adapter (D12). The base is EUR, no key.
 *
 * Reference rates come from one named provider (default `ECB`) through
 * `GET {url}/providers/{key}/rates?base=EUR`, which returns that provider's rates as published,
 * not blended with others. The only things sent are the provider key, the base, a date or
 * range, and for the fallback a list of currency codes: no cookie, no referrer, no user data, a
 * fixed User-Agent, and redirects are refused. The `date`, `from` and `to` parameters pick the
 * day or range; none means the latest day.
 *
 * With `fallback: 'blend'` a second call `GET {url}/rates?base=EUR&quotes=...` asks the blended
 * data (many central banks) for the known currencies that the reference provider did not
 * publish. Those rates are stored with the source `frankfurter-blend`, only for the days that
 * the reference provider published, and are pinned (`pinnedSources`): a blend can change for a
 * past day when a source is late, so the first stored value stays. A failed fallback call is
 * reported to `onFallbackError` and does not fail the reference rates.
 *
 * The answer is a flat JSON array of `{date, base, quote, rate}`. Rates are read as text
 * (`parseJsonKeepingNumbers`; an exponent form is expanded by moving digits, `plainDecimal`),
 * validated one by one (`usableRate`: the `Rate` schema and the range of core), and refused rates and codes outside
 * the known currency list are dropped. The base to base record (rate 1) is skipped.
 */
export function createFrankfurterProvider(options: FrankfurterOptions = {}): RateProvider {
  const baseUrl = (options.url ?? DEFAULT_FRANKFURTER_URL).replace(/\/+$/, '');
  const referenceKey = options.referenceProvider ?? DEFAULT_REFERENCE_PROVIDER;
  if (!PROVIDER_KEY_PATTERN.test(referenceKey)) throw new TypeError('invalid provider key');
  const fallback = options.fallback ?? 'none';
  const referenceName = referenceSource(referenceKey);
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  const retryBaseMs = options.retryBaseMs ?? RETRY_BASE_MS;
  const minCurrencies = options.minCurrencies ?? MIN_CURRENCIES;

  async function attempt(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'GET',
        headers: { 'User-Agent': RATE_USER_AGENT, Accept: 'application/json' },
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw transportError(err);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new RateProviderError('HTTP_STATUS', res.status);
    }
    let text: string;
    try {
      text = await readBounded(res, maxBytes);
    } catch (err) {
      throw err instanceof RateProviderError ? err : transportError(err);
    }
    try {
      return parseJsonKeepingNumbers(text);
    } catch {
      throw new RateProviderError('BAD_RESPONSE');
    }
  }

  /** One call with at most `maxAttempts` tries and doubling waits. */
  async function call(url: string): Promise<unknown> {
    for (let n = 1; ; n += 1) {
      try {
        return await attempt(url);
      } catch (err) {
        if (!(err instanceof RateProviderError) || !err.retryable || n >= maxAttempts) throw err;
        await sleep(retryBaseMs * 2 ** (n - 1));
      }
    }
  }

  function query(when: When, quotes?: readonly string[]): string {
    const parts = [`base=${FRANKFURTER_BASE}`];
    if (quotes !== undefined) parts.push(`quotes=${quotes.join(',')}`);
    if ('date' in when) parts.push(`date=${when.date}`);
    if ('from' in when) parts.push(`from=${when.from}`, `to=${when.to}`);
    return parts.join('&');
  }

  /**
   * Reads an answer array into days. Checks the base, the dates and the shape of every record;
   * keeps a quote only when it is a known currency and its rate is usable (`usableRate`).
   */
  function toDays(body: unknown): Days {
    if (!Array.isArray(body)) throw new RateProviderError('BAD_RESPONSE');
    const today = utcDate(now());
    const days: Days = new Map();
    for (const raw of body as unknown[]) {
      const record = checkedRecord(raw, today);
      const quotes = days.get(record.date) ?? new Map<string, string>();
      days.set(record.date, quotes);
      addQuote(quotes, record.quote, record.rate);
    }
    return days;
  }

  /** The reference answer as days; each day needs `minCurrencies` rates. */
  async function reference(when: When): Promise<Days> {
    const path = `${baseUrl}/providers/${encodeURIComponent(referenceKey)}/rates?${query(when)}`;
    const days = toDays(await call(path));
    for (const [date, quotes] of days) {
      if (quotes.size < minCurrencies) {
        // A day with no usable rate at all is an absent day, not a broken one.
        if (quotes.size === 0 && days.size > 1) days.delete(date);
        else throw new RateProviderError('TOO_FEW_CURRENCIES');
      }
    }
    return days;
  }

  /**
   * Blended rates for the known currencies that the reference days lack, for the dates of
   * `days` only. Never throws for a provider problem: the error code goes to `onFallbackError`.
   */
  async function blended(when: When, days: Days): Promise<Days> {
    const have = new Set<string>();
    for (const quotes of days.values()) for (const code of quotes.keys()) have.add(code);
    const missing = KNOWN_QUOTES.filter((c) => !have.has(c));
    if (fallback !== 'blend' || missing.length === 0 || days.size === 0) return new Map();
    try {
      const url = `${baseUrl}/rates?${query(when, missing)}`;
      const out = toDays(await call(url));
      for (const date of [...out.keys()]) if (!days.has(date)) out.delete(date);
      return out;
    } catch (err) {
      if (!(err instanceof RateProviderError)) throw err;
      options.onFallbackError?.(err.message);
      return new Map();
    }
  }

  function snapshotOf(date: string, quotes: Map<string, string>, extra?: Map<string, string>) {
    const rates = Object.fromEntries(quotes);
    const snapshot: RateSnapshot = { base: FRANKFURTER_BASE, date, rates };
    if (extra !== undefined && extra.size > 0) {
      const sources: Record<string, string> = {};
      for (const [code, rate] of extra) {
        if (code in rates) continue;
        rates[code] = rate;
        sources[code] = FRANKFURTER_BLEND_SOURCE;
      }
      if (Object.keys(sources).length > 0) snapshot.sources = sources;
    }
    return snapshot;
  }

  return {
    name: referenceName,
    base: FRANKFURTER_BASE,
    pinnedSources: fallback === 'blend' ? [FRANKFURTER_BLEND_SOURCE] : [],

    async fetchRates(date) {
      if (date !== 'latest' && !IsoDate.safeParse(date).success) {
        throw new RateProviderError('BAD_RESPONSE');
      }
      const when: When = date === 'latest' ? { latest: true } : { date };
      const days = await reference(when);
      // One day is wanted: the newest the answer holds.
      const newest = [...days.keys()].sort().at(-1);
      if (newest === undefined) throw new RateProviderError('BAD_RESPONSE');
      // A dated request is answered with that day or an earlier one, never a later one.
      if (date !== 'latest' && newest > date) throw new RateProviderError('BAD_RESPONSE');
      const quotes = days.get(newest) as Map<string, string>;
      const extra = (await blended(when, new Map([[newest, quotes]]))).get(newest);
      return snapshotOf(newest, quotes, extra);
    },

    async fetchRange(from, to) {
      if (!IsoDate.safeParse(from).success || !IsoDate.safeParse(to).success || from > to) {
        throw new RateProviderError('BAD_RESPONSE');
      }
      const when: When = { from, to };
      const days = await reference(when);
      for (const date of [...days.keys()]) {
        // When `from` is a day with no publication (a weekend or holiday), Frankfurter also
        // returns the last published day before it. That day is real but was not asked for.
        if (date < from) days.delete(date);
        else if (date > to) throw new RateProviderError('BAD_RESPONSE');
      }
      const extra = await blended(when, days);
      return [...days.keys()].sort().map((date) => {
        return snapshotOf(date, days.get(date) as Map<string, string>, extra.get(date));
      });
    },
  };
}
