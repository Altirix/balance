import { CURRENCIES, IsoDate, isKnownCurrency, Rate } from '@balance/schema';
import { FX_BLEND_SOURCE } from '@balance/api/store';
import { parseJsonKeepingNumbers, plainDecimal } from './json-numbers';
import { RateProviderError, type RateProvider, type RateSnapshot } from './provider';

/** Default `source` of a stored rate when the provider names none; also `RateProvider.name`. */
export const FRANKFURTER_NAME = 'frankfurter';

/**
 * Default base URL of the Frankfurter API with its version. Version 2 (`/v2`) is the current
 * one; `/v1` is deprecated. The shape of v2 is taken from the OpenAPI document of the project
 * (`lib/public/v2/openapi.json`, version 2.1.1 at the time of writing). The adapter has not been
 * run against the live service: the build container had no route to the host.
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
export const REQUEST_TIMEOUT_MS = 10_000;
/** Most attempts for one call (the first and the retries). */
export const MAX_ATTEMPTS = 3;
/** Wait before the first retry; doubles for each retry. */
export const RETRY_BASE_MS = 500;
/** Fewest known currencies in a response. ECB publishes about 30; fewer means a broken answer. */
export const MIN_CURRENCIES = 20;

/** Options of the adapter. Everything that touches the world is injectable for tests. */
export interface FrankfurterOptions {
  /** Base URL with version, no trailing slash needed. Default `DEFAULT_FRANKFURTER_URL`. */
  url?: string;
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

function isObject(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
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
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

/**
 * Frankfurter adapter (D12): ECB daily reference rates, base EUR, no key.
 *
 * Requests: `GET {url}/latest?base=EUR`, `GET {url}/{date}?base=EUR`, and the time series
 * `GET {url}/{from}..{to}?base=EUR`. The only things sent are the path date and the base: no
 * cookie, no referrer, no user data, a fixed User-Agent, and redirects are refused. Rates are
 * read as text (`parseJsonKeepingNumbers`), validated one by one with the `Rate` schema, and
 * rates the schema refuses and codes outside the known currency list are dropped.
 */
export function createFrankfurterProvider(options: FrankfurterOptions = {}): RateProvider {
  const baseUrl = (options.url ?? DEFAULT_FRANKFURTER_URL).replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  const retryBaseMs = options.retryBaseMs ?? RETRY_BASE_MS;
  const minCurrencies = options.minCurrencies ?? MIN_CURRENCIES;

  async function attempt(path: string): Promise<unknown> {
    const url = `${baseUrl}/${path}?base=${FRANKFURTER_BASE}`;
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
      const timedOut =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new RateProviderError(timedOut ? 'TIMEOUT' : 'NETWORK');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new RateProviderError('HTTP_STATUS', res.status);
    }
    let text: string;
    try {
      text = await readBounded(res, maxBytes);
    } catch (err) {
      if (err instanceof RateProviderError) throw err;
      const timedOut =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new RateProviderError(timedOut ? 'TIMEOUT' : 'NETWORK');
    }
    try {
      return parseJsonKeepingNumbers(text);
    } catch {
      throw new RateProviderError('BAD_RESPONSE');
    }
  }

  /** One call with at most `maxAttempts` tries and doubling waits. */
  async function call(path: string): Promise<unknown> {
    for (let n = 1; ; n += 1) {
      try {
        return await attempt(path);
      } catch (err) {
        if (!(err instanceof RateProviderError) || !err.retryable || n >= maxAttempts) throw err;
        await sleep(retryBaseMs * 2 ** (n - 1));
      }
    }
  }

  /** Validates the `rates` object of one day and builds the snapshot. */
  function toSnapshot(date: unknown, base: unknown, rates: unknown): RateSnapshot {
    if (base !== FRANKFURTER_BASE) throw new RateProviderError('BAD_BASE');
    const day = IsoDate.safeParse(date);
    if (!day.success || !isObject(rates)) throw new RateProviderError('BAD_RESPONSE');
    if (day.data > utcDate(now())) throw new RateProviderError('FUTURE_DATE');
    const kept: Record<string, string> = {};
    for (const [code, value] of Object.entries(rates)) {
      if (code === FRANKFURTER_BASE || !isKnownCurrency(code)) continue;
      // A rate the schema refuses (zero, an exponent, more than 10 significant digits, a
      // non-number) is dropped, never rounded or repaired. That currency has no rate for the
      // day; a broken answer as a whole is caught by the minimum currency count.
      const rate = Rate.safeParse(value);
      if (rate.success) kept[code] = rate.data;
    }
    if (Object.keys(kept).length < minCurrencies) throw new RateProviderError('TOO_FEW_CURRENCIES');
    return { base: FRANKFURTER_BASE, date: day.data, rates: kept };
  }

  return {
    name: FRANKFURTER_NAME,
    base: FRANKFURTER_BASE,

    async fetchRates(date) {
      if (date !== 'latest' && !IsoDate.safeParse(date).success) {
        throw new RateProviderError('BAD_RESPONSE');
      }
      const body = await call(date);
      if (!isObject(body)) throw new RateProviderError('BAD_RESPONSE');
      const snapshot = toSnapshot(body.date, body.base, body.rates);
      // A dated request is answered with that day or an earlier one, never a later one.
      if (date !== 'latest' && snapshot.date > date) throw new RateProviderError('BAD_RESPONSE');
      return snapshot;
    },

    async fetchRange(from, to) {
      if (!IsoDate.safeParse(from).success || !IsoDate.safeParse(to).success || from > to) {
        throw new RateProviderError('BAD_RESPONSE');
      }
      const body = await call(`${from}..${to}`);
      if (!isObject(body) || !isObject(body.rates)) throw new RateProviderError('BAD_RESPONSE');
      const days = Object.keys(body.rates).sort();
      return days.map((day) => {
        if (day < from || day > to) throw new RateProviderError('BAD_RESPONSE');
        return toSnapshot(day, body.base, (body.rates as Obj)[day]);
      });
    },
  };
}
