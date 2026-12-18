import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Rate } from '@balance/schema';
import {
  createFrankfurterProvider,
  FRANKFURTER_BLEND_SOURCE,
  MAX_RESPONSE_BYTES,
  RATE_USER_AGENT,
  referenceSource,
} from '../src/rates/frankfurter';
import { parseJsonKeepingNumbers, plainDecimal, quoteNumbers } from '../src/rates/json-numbers';
import { RateProviderError } from '../src/rates/provider';
import {
  BLEND_CODES,
  dayBody,
  FIXTURE_CODES,
  fakeFetch,
  json,
  rangeBody,
  record,
} from './rates-fixtures';

const NOW = () => new Date('2026-12-04T17:00:00Z');
const noSleep = () => Promise.resolve();

function provider(respond: Parameters<typeof fakeFetch>[0], extra = {}) {
  const f = fakeFetch(respond);
  const p = createFrankfurterProvider({
    url: 'https://rates.test/v2',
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

  it('expands an exponent by moving digits, never by arithmetic', () => {
    expect(plainDecimal('3.8749e-05')).toBe('0.000038749');
    expect(plainDecimal('1E-7')).toBe('0.0000001');
    expect(plainDecimal('1.50e2')).toBe('150');
    expect(plainDecimal('2.5e+1')).toBe('25');
    expect(plainDecimal('1.2345e1')).toBe('12.345');
    expect(plainDecimal('0.5e1')).toBe('5');
    expect(plainDecimal('-1.5e-1')).toBe('-0.15');
    // Not an exponent form, or an exponent too large to expand: left as it is.
    expect(plainDecimal('1.10')).toBe('1.10');
    expect(plainDecimal('1e400')).toBe('1e400');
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

describe('Frankfurter v2 adapter', () => {
  it('reads the example of the v2 OpenAPI document as it is written', async () => {
    const text = readFileSync(
      new URL('./fixtures/frankfurter-v2-openapi-example.json', import.meta.url),
      'utf8',
    );
    const { p } = provider(() => json(text), { minCurrencies: 2 });
    const s = await p.fetchRates('2024-01-15');
    // The EUR to EUR identity record is skipped; "1.0" and "0.8623" keep their digits.
    expect(s).toEqual({ base: 'EUR', date: '2024-01-15', rates: { GBP: '0.8623', USD: '1.089' } });
  });

  it('asks the reference provider route for latest, a day, and a range, nothing else', async () => {
    const { p, calls } = provider((url) =>
      url.includes('from=')
        ? json(rangeBody(['2026-12-01', '2026-12-02']))
        : json(dayBody('2026-12-03')),
    );
    await p.fetchRates('latest');
    await p.fetchRates('2026-12-03');
    const range = await p.fetchRange?.('2026-12-01', '2026-12-02');
    expect(range?.map((s) => s.date)).toEqual(['2026-12-01', '2026-12-02']);
    expect(calls.map((c) => c.url)).toEqual([
      'https://rates.test/v2/providers/ECB/rates?base=EUR',
      'https://rates.test/v2/providers/ECB/rates?base=EUR&date=2026-12-03',
      'https://rates.test/v2/providers/ECB/rates?base=EUR&from=2026-12-01&to=2026-12-02',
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

  it('uses the configured reference provider and names its source', async () => {
    const { p, calls } = provider(() => json(dayBody('2026-12-03')), {
      referenceProvider: 'NBP.B',
    });
    await p.fetchRates('latest');
    expect(calls[0]?.url).toBe('https://rates.test/v2/providers/NBP.B/rates?base=EUR');
    expect(p.name).toBe('frankfurter-nbp.b');
    expect(referenceSource('ECB')).toBe('frankfurter-ecb');
    expect(() => createFrankfurterProvider({ referenceProvider: '../x' })).toThrow(TypeError);
    expect(() => createFrankfurterProvider({ referenceProvider: 'EC B' })).toThrow(TypeError);
  });

  it('every kept rate passes the Rate schema; unknown codes and the base are dropped', async () => {
    const { p } = provider(() => json(dayBody('2026-12-03', { XXX: '3.5', ZZZ: '2', EUR: '1' })));
    const s = await p.fetchRates('2026-12-03');
    expect(Object.keys(s.rates).sort()).toEqual([...FIXTURE_CODES].sort());
    for (const v of Object.values(s.rates)) expect(Rate.safeParse(v).success).toBe(true);
  });

  it('drops a rate the schema rejects (zero, negative, 11 digits), never repairs it', async () => {
    for (const bad of ['0', '0.0', '-1.5', '123456.789012', '"abc"', 'null', 'true', '1e400']) {
      const { p } = provider(() => json(dayBody('2026-12-03', { USD: bad })));
      const s = await p.fetchRates('2026-12-03');
      expect(s.rates.USD, bad).toBeUndefined();
      expect(Object.keys(s.rates)).toHaveLength(FIXTURE_CODES.length);
    }
  });

  it('keeps a rate written with an exponent, as the exact plain decimal', async () => {
    const { p } = provider(() => json(dayBody('2026-12-03', { USD: '3.8749e-05' })));
    expect((await p.fetchRates('2026-12-03')).rates.USD).toBe('0.000038749');
  });

  it('refuses an answer where the schema leaves too few rates', async () => {
    const all = Object.fromEntries(FIXTURE_CODES.map((c) => [c, '0']));
    const { p } = provider(() => json(dayBody('2026-12-03', all)));
    expect(await codeOf(p.fetchRates('2026-12-03'))).toBe('TOO_FEW_CURRENCIES');
  });

  it('refuses too few currencies, a wrong base, and a date in the future', async () => {
    const few = `[${record('2026-12-03', 'USD', '1.1')},${record('2026-12-03', 'GBP', '0.8')}]`;
    expect(await codeOf(provider(() => json(few)).p.fetchRates('latest'))).toBe(
      'TOO_FEW_CURRENCIES',
    );
    // Unknown codes do not count towards the minimum.
    const filler = Array.from({ length: 40 }, (_, i) =>
      record(
        '2026-12-03',
        `Q${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        '1.5',
      ),
    ).join(',');
    const unknown = `[${record('2026-12-03', 'USD', '1.1')},${filler}]`;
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

  it('leaves out the earlier day that a range starting on a non-publishing day carries', async () => {
    // Asked from Saturday 28 Nov, the live service also returns Friday 27 Nov.
    const { p } = provider(() => json(rangeBody(['2026-11-27', '2026-11-30'])));
    const days = await p.fetchRange!('2026-11-28', '2026-11-30');
    expect(days.map((d) => d.date)).toEqual(['2026-11-30']);
  });

  it('refuses a range answer with a day after the range or in the future', async () => {
    const out = provider(() => json(rangeBody(['2026-12-01', '2026-12-03'])));
    expect(await codeOf(out.p.fetchRange!('2026-12-01', '2026-12-02'))).toBe('BAD_RESPONSE');
    const fut = provider(() => json(rangeBody(['2026-12-01', '2026-12-09'])));
    expect(await codeOf(fut.p.fetchRange!('2026-12-01', '2026-12-31'))).toBe('FUTURE_DATE');
  });

  it('a range with no days is an empty list; a dated answer with none is refused', async () => {
    const { p } = provider(() => json('[]'));
    expect(await p.fetchRange!('2026-12-05', '2026-12-06')).toEqual([]);
    expect(await codeOf(p.fetchRates('2026-12-03'))).toBe('BAD_RESPONSE');
  });

  it('refuses a repeated quote on one day', async () => {
    const twice = dayBody('2026-12-03').replace(
      /\]$/,
      `,${record('2026-12-03', FIXTURE_CODES[0] as string, '1.2')}]`,
    );
    const { p } = provider(() => json(twice));
    expect(await codeOf(p.fetchRates('2026-12-03'))).toBe('BAD_RESPONSE');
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

  it('does not retry a 4xx (404 and 422 of v2 included) and reports a timeout as TIMEOUT', async () => {
    for (const status of [404, 422]) {
      const nf = provider(() => new Response('{"message":"no"}', { status }));
      expect(await codeOf(nf.p.fetchRates('2026-12-03'))).toBe('HTTP_STATUS');
      expect(nf.calls).toHaveLength(1);
    }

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
    const streamed = provider(() => json(`["${'x'.repeat(2000)}"]`), { maxBytes: 1000 });
    expect(await codeOf(streamed.p.fetchRates('latest'))).toBe('TOO_LARGE');
  });

  it('refuses a body that is not the expected JSON array of records', async () => {
    for (const body of [
      'not json',
      '{}',
      '{"base":"EUR","date":"2026-12-03","rates":{"USD":1.1}}',
      '[1]',
      '[{"date":"soon","base":"EUR","quote":"USD","rate":1.1}]',
      '[{"date":"2026-12-03","base":"EUR","quote":null,"rate":1.1}]',
    ]) {
      const { p } = provider(() => json(body), { maxAttempts: 1 });
      expect(await codeOf(p.fetchRates('latest')), body).toBe('BAD_RESPONSE');
    }
  });
});

describe('Frankfurter v2 fallback for currencies the reference lacks', () => {
  const isBlend = (url: string) => !url.includes('/providers/');
  const blendDay = (date: string) =>
    `[${[record(date, 'EUR', '1.0'), ...BLEND_CODES.map((c, i) => record(date, c, `${i + 2}.5`))].join(',')}]`;

  it('does nothing by default: one call, no blend sources', async () => {
    const { p, calls } = provider(() => json(dayBody('2026-12-03')));
    const s = await p.fetchRates('latest');
    expect(calls).toHaveLength(1);
    expect(s.sources).toBeUndefined();
    expect(p.pinnedSources).toEqual([]);
  });

  it('asks the blend for the known codes the reference lacks, with date and codes only', async () => {
    const { p, calls } = provider(
      (url) => json(isBlend(url) ? blendDay('2026-12-03') : dayBody('2026-12-03')),
      { fallback: 'blend' },
    );
    const s = await p.fetchRates('2026-12-03');
    expect(calls).toHaveLength(2);
    const blendUrl = new URL(calls[1]?.url ?? '');
    expect(blendUrl.pathname).toBe('/v2/rates');
    expect([...blendUrl.searchParams.keys()].sort()).toEqual(['base', 'date', 'quotes']);
    const asked = blendUrl.searchParams.get('quotes')?.split(',') ?? [];
    expect(asked).toEqual(expect.arrayContaining(BLEND_CODES));
    // Never a code the reference already gave, and never the base.
    for (const code of [...FIXTURE_CODES, 'EUR']) expect(asked).not.toContain(code);
    for (const code of BLEND_CODES) {
      expect(s.sources?.[code]).toBe(FRANKFURTER_BLEND_SOURCE);
      expect(s.rates[code]).toBeDefined();
    }
    for (const code of FIXTURE_CODES) expect(s.sources?.[code]).toBeUndefined();
    expect(p.pinnedSources).toEqual([FRANKFURTER_BLEND_SOURCE]);
    expect(p.name).toBe('frankfurter-ecb');
  });

  it('a reference rate is never replaced by the blend, and an older blend day is dropped', async () => {
    const odd = `[${record('2026-12-03', FIXTURE_CODES[0] as string, '9.99')},${record('2026-12-02', BLEND_CODES[0] as string, '2.5')}]`;
    const { p } = provider((url) => json(isBlend(url) ? odd : dayBody('2026-12-03')), {
      fallback: 'blend',
    });
    const s = await p.fetchRates('latest');
    expect(s.rates[FIXTURE_CODES[0] as string]).toBe('1.15');
    // The blend call never asked for USD; if it sent it anyway it still loses.
    expect(s.sources).toBeUndefined();
    expect(BLEND_CODES[0] && s.rates[BLEND_CODES[0]]).toBeUndefined();
  });

  it('a range takes blend rates on the days the reference published only', async () => {
    const blendRange = [
      ...BLEND_CODES.slice(0, 2).flatMap((c) =>
        ['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => record(d, c, '3.25')),
      ),
    ];
    const { p, calls } = provider(
      (url) =>
        isBlend(url)
          ? json(`[${blendRange.join(',')}]`)
          : json(rangeBody(['2026-12-01', '2026-12-02'])),
      { fallback: 'blend' },
    );
    const days = await p.fetchRange!('2026-12-01', '2026-12-06');
    expect(days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02']);
    const code = BLEND_CODES[0] as string;
    for (const d of days) {
      expect(d.rates[code]).toBe('3.25');
      expect(d.sources?.[code]).toBe(FRANKFURTER_BLEND_SOURCE);
    }
    const url = new URL(calls[1]?.url ?? '');
    expect(url.searchParams.get('from')).toBe('2026-12-01');
    expect(url.searchParams.get('to')).toBe('2026-12-06');
  });

  it('a failed fallback call keeps the reference rates and reports the code', async () => {
    const seen: string[] = [];
    const { p } = provider(
      (url) => (isBlend(url) ? new Response('', { status: 503 }) : json(dayBody('2026-12-03'))),
      { fallback: 'blend', onFallbackError: (c: string) => seen.push(c), maxAttempts: 1 },
    );
    const s = await p.fetchRates('latest');
    expect(Object.keys(s.rates)).toHaveLength(FIXTURE_CODES.length);
    expect(s.sources).toBeUndefined();
    expect(seen).toEqual(['HTTP_STATUS 503']);
  });

  it('a blend answer with a wrong base is a fallback failure, not stored', async () => {
    const seen: string[] = [];
    const { p } = provider(
      (url) =>
        json(
          isBlend(url)
            ? `[${record('2026-12-03', BLEND_CODES[0] as string, '4', 'USD')}]`
            : dayBody('2026-12-03'),
        ),
      { fallback: 'blend', onFallbackError: (c: string) => seen.push(c) },
    );
    const s = await p.fetchRates('latest');
    expect(s.rates[BLEND_CODES[0] as string]).toBeUndefined();
    expect(seen).toEqual(['BAD_BASE']);
  });

  it('a failed reference call fails the fetch even with the fallback on', async () => {
    const { p, calls } = provider(() => new Response('', { status: 404 }), { fallback: 'blend' });
    expect(await codeOf(p.fetchRates('latest'))).toBe('HTTP_STATUS');
    expect(calls).toHaveLength(1);
  });
});
