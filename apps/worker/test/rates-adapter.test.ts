import { describe, expect, it } from 'vitest';
import { Rate } from '@balance/schema';
import {
  createFrankfurterProvider,
  MAX_RESPONSE_BYTES,
  parseJsonKeepingNumbers,
  quoteNumbers,
  RATE_USER_AGENT,
  RateProviderError,
} from '../src/rates';
import { dayBody, FIXTURE_CODES, fakeFetch, json, rangeBody } from './rates-fixtures';

const NOW = () => new Date('2026-12-04T17:00:00Z');
const noSleep = () => Promise.resolve();

function provider(respond: Parameters<typeof fakeFetch>[0], extra = {}) {
  const f = fakeFetch(respond);
  const p = createFrankfurterProvider({
    url: 'https://rates.test/v1',
    fetch: f.fetch,
    now: NOW,
    sleep: noSleep,
    ...extra,
  });
  return { p, calls: f.calls };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof RateProviderError) return err.code;
    throw err;
  }
  return 'NO_ERROR';
}

describe('number text preservation', () => {
  it('keeps the exact digits of number tokens, outside strings only', () => {
    const text = '{"a":0.1,"b":1.10,"c":123456.789012,"d":"1.50","e":[1,2.0],"f":-0.0010}';
    expect(parseJsonKeepingNumbers(text)).toEqual({
      a: '0.1',
      b: '1.10',
      c: '123456.789012',
      d: '1.50',
      e: ['1', '2.0'],
      f: '-0.0010',
    });
    // The plain parser would lose the digits.
    expect(String(JSON.parse('1.10'))).toBe('1.1');
  });

  it('does not touch digits inside strings, even with escaped quotes', () => {
    const text = '{"k\\"1.5":"v 2.5 \\" 3.5","n":4.0}';
    expect(parseJsonKeepingNumbers(text)).toEqual({ 'k"1.5': 'v 2.5 " 3.5', n: '4.0' });
    expect(quoteNumbers('[1,{"x":2}]')).toBe('["1",{"x":"2"}]');
  });

  it('still rejects invalid JSON', () => {
    expect(() => parseJsonKeepingNumbers('{"a":1.5.3}')).toThrow();
    expect(() => parseJsonKeepingNumbers('{"a":')).toThrow();
  });

  it('reaches the snapshot as written: 0.1, 1.10, 123456.7890', async () => {
    const { p } = provider(() =>
      json(dayBody('2026-12-03', { USD: '1.10', GBP: '0.1', JPY: '123456.7890' })),
    );
    const s = await p.fetchRates('2026-12-03');
    expect(s.rates.USD).toBe('1.10');
    expect(s.rates.GBP).toBe('0.1');
    expect(s.rates.JPY).toBe('123456.7890');
    expect(s).toMatchObject({ base: 'EUR', date: '2026-12-03' });
  });
});

describe('Frankfurter adapter', () => {
  it('asks for latest, a day, and a range with the base and nothing else', async () => {
    const { p, calls } = provider((url) =>
      url.includes('..')
        ? json(rangeBody(['2026-12-01', '2026-12-02']))
        : json(dayBody('2026-12-03')),
    );
    await p.fetchRates('latest');
    await p.fetchRates('2026-12-03');
    const range = await p.fetchRange?.('2026-12-01', '2026-12-02');
    expect(range?.map((s) => s.date)).toEqual(['2026-12-01', '2026-12-02']);
    expect(calls.map((c) => c.url)).toEqual([
      'https://rates.test/v1/latest?base=EUR',
      'https://rates.test/v1/2026-12-03?base=EUR',
      'https://rates.test/v1/2026-12-01..2026-12-02?base=EUR',
    ]);
    for (const c of calls) {
      expect(c.init?.headers).toEqual({
        'User-Agent': RATE_USER_AGENT,
        Accept: 'application/json',
      });
      expect(c.init?.redirect).toBe('error');
      expect(c.init?.credentials).toBe('omit');
      expect(c.init?.signal).toBeInstanceOf(AbortSignal);
      expect(c.init?.body).toBeUndefined();
    }
    expect(RATE_USER_AGENT).not.toMatch(/@|\bhttps?:\/\/(?!github\.com\/altirix\/balance)/);
  });

  it('every kept rate passes the Rate schema; unknown codes and the base are dropped', async () => {
    const { p } = provider(() => json(dayBody('2026-12-03', { XXX: '3.5', ZZZ: '2', EUR: '1' })));
    const s = await p.fetchRates('2026-12-03');
    expect(Object.keys(s.rates).sort()).toEqual([...FIXTURE_CODES].sort());
    for (const v of Object.values(s.rates)) expect(Rate.safeParse(v).success).toBe(true);
  });

  it('drops a rate the schema rejects (zero, negative, exponent, 11 digits), never repairs it', async () => {
    for (const bad of ['0', '0.0', '-1.5', '1e-7', '123456.789012', '"abc"', 'null']) {
      const { p } = provider(() => json(dayBody('2026-12-03', { USD: bad })));
      const s = await p.fetchRates('2026-12-03');
      expect(s.rates.USD, bad).toBeUndefined();
      expect(Object.keys(s.rates)).toHaveLength(FIXTURE_CODES.length);
    }
  });

  it('refuses an answer where the schema leaves too few rates', async () => {
    const all = Object.fromEntries(FIXTURE_CODES.map((c) => [c, '0']));
    const { p } = provider(() => json(dayBody('2026-12-03', all)));
    expect(await codeOf(p.fetchRates('2026-12-03'))).toBe('TOO_FEW_CURRENCIES');
  });

  it('refuses too few currencies, a wrong base, and a date in the future', async () => {
    const few = `{"base":"EUR","date":"2026-12-03","rates":{"USD":1.1,"GBP":0.8}}`;
    expect(await codeOf(provider(() => json(few)).p.fetchRates('latest'))).toBe(
      'TOO_FEW_CURRENCIES',
    );
    // Unknown codes do not count towards the minimum.
    const filler = Array.from(
      { length: 40 },
      (_, i) =>
        `"Q${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}":1.5`,
    ).join(',');
    const unknown = `{"base":"EUR","date":"2026-12-03","rates":{"USD":1.1,${filler}}}`;
    expect(await codeOf(provider(() => json(unknown)).p.fetchRates('latest'))).toBe(
      'TOO_FEW_CURRENCIES',
    );
    expect(
      await codeOf(provider(() => json(dayBody('2026-12-03', {}, 'USD'))).p.fetchRates('latest')),
    ).toBe('BAD_BASE');
    expect(await codeOf(provider(() => json(dayBody('2026-12-05'))).p.fetchRates('latest'))).toBe(
      'FUTURE_DATE',
    );
    // The same day is fine.
    expect((await provider(() => json(dayBody('2026-12-04'))).p.fetchRates('latest')).date).toBe(
      '2026-12-04',
    );
  });

  it('accepts an earlier date for a dated request but not a later one', async () => {
    const early = provider(() => json(dayBody('2026-11-27')));
    expect((await early.p.fetchRates('2026-11-29')).date).toBe('2026-11-27');
    const late = provider(() => json(dayBody('2026-12-02')));
    expect(await codeOf(late.p.fetchRates('2026-12-01'))).toBe('BAD_RESPONSE');
  });

  it('refuses a range answer with a day outside the range or in the future', async () => {
    const out = provider(() => json(rangeBody(['2026-12-01', '2026-12-09'])));
    expect(await codeOf(out.p.fetchRange!('2026-12-01', '2026-12-04'))).toBe('BAD_RESPONSE');
    const fut = provider(() => json(rangeBody(['2026-12-01', '2026-12-09'])));
    expect(await codeOf(fut.p.fetchRange!('2026-12-01', '2026-12-31'))).toBe('FUTURE_DATE');
  });

  it('retries 5xx, 429 and network errors with doubling waits, at most 3 attempts', async () => {
    const waits: number[] = [];
    let n = 0;
    const { p, calls } = provider(
      () => {
        n += 1;
        if (n === 1) return new Response('', { status: 503 });
        if (n === 2) return new Response('', { status: 429 });
        return json(dayBody('2026-12-03'));
      },
      { sleep: (ms: number) => (waits.push(ms), Promise.resolve()), retryBaseMs: 100 },
    );
    expect((await p.fetchRates('latest')).date).toBe('2026-12-03');
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 200]);

    const down = provider(() => new Response('', { status: 500 }));
    expect(await codeOf(down.p.fetchRates('latest'))).toBe('HTTP_STATUS');
    expect(down.calls).toHaveLength(3);

    const net = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const np = createFrankfurterProvider({ fetch: net.fetch, sleep: noSleep, now: NOW });
    expect(await codeOf(np.fetchRates('latest'))).toBe('NETWORK');
    expect(net.calls).toHaveLength(3);
  });

  it('does not retry a 4xx and reports a timeout as TIMEOUT', async () => {
    const nf = provider(() => new Response('', { status: 404 }));
    expect(await codeOf(nf.p.fetchRates('2026-12-03'))).toBe('HTTP_STATUS');
    expect(nf.calls).toHaveLength(1);

    const slow = provider(
      () => {
        throw new DOMException('timed out', 'TimeoutError');
      },
      { maxAttempts: 2 },
    );
    expect(await codeOf(slow.p.fetchRates('latest'))).toBe('TIMEOUT');
    expect(slow.calls).toHaveLength(2);
  });

  it('bounds the response size by header and by streamed bytes', async () => {
    const big = provider(() =>
      json(dayBody('2026-12-03'), 200, { 'content-length': String(MAX_RESPONSE_BYTES + 1) }),
    );
    expect(await codeOf(big.p.fetchRates('latest'))).toBe('TOO_LARGE');
    const streamed = provider(() => json(`{"pad":"${'x'.repeat(2000)}"}`), { maxBytes: 1000 });
    expect(await codeOf(streamed.p.fetchRates('latest'))).toBe('TOO_LARGE');
  });

  it('refuses a body that is not the expected JSON', async () => {
    for (const body of [
      'not json',
      '[]',
      '{"base":"EUR"}',
      '{"base":"EUR","date":"soon","rates":{}}',
    ]) {
      const { p } = provider(() => json(body), { maxAttempts: 1 });
      expect(await codeOf(p.fetchRates('latest'))).toBe('BAD_RESPONSE');
    }
  });
});
