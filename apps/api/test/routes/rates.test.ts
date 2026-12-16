import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_RATES_RANGE_DAYS, RatesResponse } from '@balance/schema';
import type { Hono } from 'hono';
import { createApp } from '../../src/app';
import type { LimitsConfig } from '../../src/config';
import { FX_BLEND_SOURCE, fxRates } from '../../src/db/schema/fx-rates';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { openTestDb, type TestDb } from '../db/helpers';

let t: TestDb;
let clock = 0;

function limits(max: number): LimitsConfig {
  return {
    ...PERMISSIVE_TEST_LIMITS,
    rate: { ...PERMISSIVE_TEST_LIMITS.rate, ratesPerIp: { max, windowSeconds: 60 } },
  };
}

function appWith(max = 1_000_000): Hono {
  return createApp({
    config: { maxBodyBytes: 1_048_576, version: 'test' },
    db: t.db,
    limits: limits(max),
    now: () => clock,
  });
}

const FETCHED = new Date('2026-12-04T17:00:00Z');

async function seed(): Promise<void> {
  const row = (date: string, quote: string, rate: string, base = 'EUR') => ({
    date,
    base,
    quote,
    rate,
    source: 'frankfurter',
    fetchedAt: FETCHED,
  });
  await t.db.insert(fxRates).values([
    row('2026-12-01', 'USD', '1.10'),
    row('2026-12-01', 'JPY', '123456.7890'),
    row('2026-12-03', 'USD', '0.1'),
    row('2026-12-03', 'GBP', '0.8456'),
    row('2026-11-01', 'USD', '1.05'),
    row('2026-12-02', 'CHF', '0.93', 'USD'), // another base: never served as EUR rates
  ]);
}

beforeEach(async () => {
  t = await openTestDb();
  clock = 0;
});
afterEach(async () => {
  await t.client.close();
});

const url = (from: string, to: string) => `/v1/rates?from=${from}&to=${to}`;

describe('GET /v1/rates', () => {
  it('returns the stored rates as exact strings, by date, without a token', async () => {
    await seed();
    const res = await appWith().request(url('2026-12-01', '2026-12-04'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const text = await res.text();
    expect(text).toContain('"USD":"1.10"');
    expect(RatesResponse.parse(JSON.parse(text))).toEqual({
      base: 'EUR',
      source: 'frankfurter',
      from: '2026-12-01',
      to: '2026-12-04',
      rates: {
        '2026-12-01': { JPY: '123456.7890', USD: '1.10' },
        '2026-12-03': { GBP: '0.8456', USD: '0.1' },
      },
    });
  });

  it('names the reference source when blend rates come first in the order of the answer', async () => {
    const row = (quote: string, source: string) => ({
      date: '2026-12-01',
      base: 'EUR',
      quote,
      rate: '1.5',
      source,
      fetchedAt: FETCHED,
    });
    await t.db.insert(fxRates).values([row('AED', FX_BLEND_SOURCE), row('USD', 'frankfurter-ecb')]);
    const res = await appWith().request(url('2026-12-01', '2026-12-04'));
    const body = RatesResponse.parse(await res.json());
    expect(body.source).toBe('frankfurter-ecb');
    expect(body.rates['2026-12-01']).toEqual({ AED: '1.5', USD: '1.5' });
  });

  it('answers an empty table or range with an empty rates object', async () => {
    const res = await appWith().request(url('2026-12-01', '2026-12-04'));
    expect(res.status).toBe(200);
    expect(RatesResponse.parse(await res.json()).rates).toEqual({});
  });

  it('bounds the range and checks the query', async () => {
    const app = appWith();
    // Exactly the maximum is allowed: 2026-01-01 plus 119 days is 2026-04-30.
    expect(MAX_RATES_RANGE_DAYS).toBe(120);
    expect((await app.request(url('2026-01-01', '2026-04-30'))).status).toBe(200);
    const long = await app.request(url('2026-01-01', '2026-05-01'));
    expect(long.status).toBe(400);
    const err = (await long.json()) as { error: { code: string } };
    expect(err.error.code).toBe('invalid_request');
    for (const q of [
      '',
      '?from=2026-12-01',
      '?to=2026-12-01',
      '?from=2026-12-05&to=2026-12-01',
      '?from=2026-13-01&to=2026-13-02',
      '?from=2026-12-01&to=2026-12-02&base=USD',
      '?from=yesterday&to=today',
      '?from=1999-12-01&to=1999-12-02',
    ]) {
      const res = await app.request(`/v1/rates${q}`);
      expect(res.status, q).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('is cacheable: ETag, max-age, and 304 for a matching If-None-Match', async () => {
    await seed();
    const app = appWith();
    const first = await app.request(url('2026-12-01', '2026-12-04'));
    expect(first.headers.get('cache-control')).toBe('public, max-age=900');
    const etag = first.headers.get('etag') ?? '';
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);

    const again = await app.request(url('2026-12-01', '2026-12-04'));
    expect(again.headers.get('etag')).toBe(etag);

    for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const cached = await app.request(url('2026-12-01', '2026-12-04'), {
        headers: { 'if-none-match': header },
      });
      expect(cached.status, header).toBe(304);
      expect(await cached.text()).toBe('');
      expect(cached.headers.get('etag')).toBe(etag);
      expect(cached.headers.get('cache-control')).toBe('public, max-age=900');
    }
    const stale = await app.request(url('2026-12-01', '2026-12-04'), {
      headers: { 'if-none-match': '"0000"' },
    });
    expect(stale.status).toBe(200);

    // New data changes the ETag.
    await t.db.insert(fxRates).values({
      date: '2026-12-04',
      base: 'EUR',
      quote: 'USD',
      rate: '1.2',
      source: 'frankfurter',
      fetchedAt: FETCHED,
    });
    const changed = await app.request(url('2026-12-01', '2026-12-04'), {
      headers: { 'if-none-match': etag },
    });
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(etag);
  });

  it('keeps the usual security headers and sets no cookie', async () => {
    const res = await appWith().request(url('2026-12-01', '2026-12-04'));
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('has its own IP budget and answers 429 with Retry-After', async () => {
    const app = appWith(3);
    const socket = { incoming: { socket: { remoteAddress: '203.0.113.7' } } };
    const other = { incoming: { socket: { remoteAddress: '203.0.113.8' } } };
    for (let i = 0; i < 3; i += 1) {
      expect((await app.request(url('2026-12-01', '2026-12-02'), {}, socket)).status).toBe(200);
    }
    const limited = await app.request(url('2026-12-01', '2026-12-02'), {}, socket);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get('cache-control')).toBe('no-store');
    // Another address has its own budget; the budget refills with time.
    expect((await app.request(url('2026-12-01', '2026-12-02'), {}, other)).status).toBe(200);
    clock += 60_000;
    expect((await app.request(url('2026-12-01', '2026-12-02'), {}, socket)).status).toBe(200);
  });
});
