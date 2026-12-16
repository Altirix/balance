import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asc } from 'drizzle-orm';
import { fxRates } from '@balance/api/store';
import { createFoldingStateLoader } from '@balance/api/store';
import {
  createFrankfurterProvider,
  createRateJob,
  RANGE_CHUNK_DAYS,
  silentLog,
  type RateProvider,
  type RateSnapshot,
} from '../src';
import { createWorker } from '../src/worker';
import { FIXTURE_CODES, dayBody, fakeFetch, json, rangeBody } from './rates-fixtures';
import { createBill, openTestDb, postedExpenses, seedGroup, type TestDb } from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

const PUBLISH = { hour: 16, minute: 30 };

function snapshot(date: string, usd = '1.10'): RateSnapshot {
  const rates: Record<string, string> = {};
  for (const code of FIXTURE_CODES) rates[code] = '1.5';
  rates.USD = usd;
  return { base: 'EUR', date, rates };
}

/** A scripted provider: records calls, answers from tables, can be switched to fail. */
function scripted(published: string[]) {
  const calls: string[] = [];
  const state = { fail: false, usd: '1.10' };
  const provider: RateProvider = {
    name: 'test',
    base: 'EUR',
    async fetchRates(date) {
      calls.push(`day:${date}`);
      if (state.fail) throw new Error('down');
      const days = published.filter((d) => date === 'latest' || d <= date).sort();
      const day = days.at(-1);
      if (day === undefined) throw new Error('none');
      return snapshot(day, state.usd);
    },
    async fetchRange(from, to) {
      calls.push(`range:${from}..${to}`);
      if (state.fail) throw new Error('down');
      return published
        .filter((d) => d >= from && d <= to)
        .sort()
        .map((d) => snapshot(d, state.usd));
    },
  };
  return { provider, calls, state };
}

async function stored() {
  return t.db.select().from(fxRates).orderBy(asc(fxRates.date), asc(fxRates.quote));
}

function job(provider: RateProvider, backfillDays = 10) {
  return createRateJob({ db: t.db, provider, log: silentLog, backfillDays, publishAt: PUBLISH });
}

describe('rate job', () => {
  it('backfills the window at start, with weekends and holidays absent', async () => {
    // Window 2026-11-24 .. 2026-12-04. Published: weekdays except 2026-11-26 (a holiday).
    const published = ['2026-11-24', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-01'];
    const { provider, calls } = scripted(published);
    const j = job(provider);
    const r = await j.run(new Date('2026-12-04T09:00:00Z'));
    expect(r).toMatchObject({ backfilled: true, fetchedLatest: false, failure: null });
    expect(calls).toEqual(['range:2026-11-24..2026-12-04']);
    const rows = await stored();
    expect([...new Set(rows.map((x) => x.date))]).toEqual(published);
    expect(rows[0]).toMatchObject({ base: 'EUR', source: 'test' });
    expect(rows.every((x) => x.fetchedAt.toISOString() === '2026-12-04T09:00:00.000Z')).toBe(true);
  });

  it('splits a long window into range requests of at most the chunk size', async () => {
    const { provider, calls } = scripted([]);
    await job(provider, 90).run(new Date('2026-12-04T09:00:00Z'));
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      const [from, to] = c.replace('range:', '').split('..') as [string, string];
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
      expect(days).toBeLessThanOrEqual(RANGE_CHUNK_DAYS);
    }
  });

  it('fetches the latest once a day after the publish time, with an injected clock', async () => {
    const { provider, calls } = scripted(['2026-12-03', '2026-12-04']);
    const j = job(provider);
    await j.run(new Date('2026-12-04T10:00:00Z')); // backfill only, before publish time
    expect(calls).toEqual(['range:2026-11-24..2026-12-04']);
    expect((await stored()).map((x) => x.date)).toContain('2026-12-04');

    const after = await j.run(new Date('2026-12-04T16:31:00Z'));
    expect(after.fetchedLatest).toBe(true);
    const again = await j.run(new Date('2026-12-04T17:00:00Z'));
    expect(again.fetchedLatest).toBe(false);
    expect(calls.filter((c) => c === 'day:latest')).toHaveLength(1);

    // Next day: nothing before the publish time, one fetch after it. 2026-12-05 is a Saturday.
    await j.run(new Date('2026-12-05T08:00:00Z'));
    expect(calls.filter((c) => c === 'day:latest')).toHaveLength(1);
    await j.run(new Date('2026-12-05T17:00:00Z'));
    await j.run(new Date('2026-12-05T17:15:00Z'));
    expect(calls.filter((c) => c === 'day:latest')).toHaveLength(2);
  });

  it('asks again on a weekday when the answer is older than today, then gives up after the grace', async () => {
    // Friday 2026-12-04: the provider is late and still answers Thursday.
    const { provider, calls, state } = scripted(['2026-12-03']);
    const j = job(provider);
    await j.run(new Date('2026-12-04T10:00:00Z'));
    await j.run(new Date('2026-12-04T16:45:00Z'));
    await j.run(new Date('2026-12-04T17:00:00Z'));
    expect(calls.filter((c) => c === 'day:latest')).toHaveLength(2);
    state.usd = '1.20';
    await j.run(new Date('2026-12-04T20:45:00Z')); // after the grace: taken as a holiday
    await j.run(new Date('2026-12-04T21:00:00Z'));
    expect(calls.filter((c) => c === 'day:latest')).toHaveLength(3);
  });

  it('is idempotent and a provider correction overwrites the rate', async () => {
    const { provider, state } = scripted(['2026-12-03']);
    const j1 = job(provider);
    await j1.run(new Date('2026-12-04T09:00:00Z'));
    const first = await stored();
    await job(provider).run(new Date('2026-12-04T12:00:00Z')); // a restart: backfill again
    const second = await stored();
    expect(second.map((r) => [r.date, r.quote, r.rate])).toEqual(
      first.map((r) => [r.date, r.quote, r.rate]),
    );
    // Same rate: the row is untouched, even its fetch time.
    expect(second[0]?.fetchedAt).toEqual(first[0]?.fetchedAt);

    state.usd = '1.2000';
    await job(provider).run(new Date('2026-12-04T13:00:00Z'));
    const usd = (await stored()).find((r) => r.quote === 'USD');
    expect(usd?.rate).toBe('1.2000');
  });

  it('two workers storing the same days at once leave one row for each key', async () => {
    const days = ['2026-11-30', '2026-12-01', '2026-12-02'];
    const a = scripted(days);
    const b = scripted(days);
    const now = new Date('2026-12-04T17:00:00Z');
    const reports = await Promise.all([job(a.provider).run(now), job(b.provider).run(now)]);
    expect(reports.map((r) => r.failure)).toEqual([null, null]);
    const rows = await stored();
    const perDay = Object.keys(snapshot('2026-12-01').rates).length;
    expect(rows).toHaveLength(days.length * perDay);
    expect(new Set(rows.map((r) => `${r.date}|${r.base}|${r.quote}`)).size).toBe(rows.length);
  });

  it('a failure returns a code, keeps what is stored, and the next run retries', async () => {
    const logs: string[] = [];
    const { provider, state } = scripted(['2026-12-03']);
    const j = createRateJob({
      db: t.db,
      provider,
      log: (_l, m) => logs.push(m),
      backfillDays: 10,
      publishAt: PUBLISH,
    });
    state.fail = true;
    const bad = await j.run(new Date('2026-12-04T17:00:00Z'));
    expect(bad.failure).not.toBeNull();
    expect(bad.backfilled).toBe(false);
    expect(await stored()).toHaveLength(0);
    expect(logs.join(' ')).toMatch(/rate fetch failed: /);
    state.fail = false;
    const ok = await j.run(new Date('2026-12-04T17:15:00Z'));
    expect(ok).toMatchObject({ failure: null, backfilled: true, fetchedLatest: true });
    expect((await stored()).length).toBeGreaterThan(0);
  });

  it('falls back to day by day when the provider has no range call, skipping stored days', async () => {
    const { provider, calls } = scripted(['2026-12-01', '2026-12-02']);
    const noRange: RateProvider = {
      name: provider.name,
      base: 'EUR',
      fetchRates: provider.fetchRates,
    };
    await job(noRange, 5).run(new Date('2026-12-04T09:00:00Z')); // 11-29 (Sun) .. 12-04
    const first = calls.filter((c) => c.startsWith('day:')).length;
    expect(first).toBeGreaterThan(0);
    expect(calls.some((c) => c === 'day:2026-11-29' || c === 'day:2026-12-05')).toBe(false);
    calls.length = 0;
    await job(noRange, 5).run(new Date('2026-12-04T09:00:00Z'));
    // Stored weekdays are not fetched again.
    expect(calls).not.toContain('day:2026-12-01');
    expect(calls).not.toContain('day:2026-12-02');
  });

  it('works end to end with the Frankfurter adapter on a fake fetch', async () => {
    const f = fakeFetch((url) =>
      url.includes('..')
        ? json(rangeBody(['2026-12-02', '2026-12-03']))
        : json(dayBody('2026-12-04', { USD: '1.10', JPY: '123456.7890' })),
    );
    const provider = createFrankfurterProvider({
      url: 'https://rates.test/v1',
      fetch: f.fetch,
      now: () => new Date('2026-12-04T17:00:00Z'),
      sleep: () => Promise.resolve(),
    });
    const r = await job(provider).run(new Date('2026-12-04T17:00:00Z'));
    expect(r.failure).toBeNull();
    const rows = await stored();
    expect(rows.find((x) => x.date === '2026-12-04' && x.quote === 'USD')?.rate).toBe('1.10');
    expect(rows.find((x) => x.date === '2026-12-04' && x.quote === 'JPY')?.rate).toBe(
      '123456.7890',
    );
    expect(rows.every((x) => x.source === 'frankfurter')).toBe(true);
  });
});

describe('rate job in the worker loop', () => {
  it('a provider failure does not block or fail the bill tick', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const { provider, state } = scripted([]);
    state.fail = true;
    const beats: string[] = [];
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-15T17:00:00Z'),
      log: silentLog,
      onTick: (_r, at) => void beats.push(at.toISOString()),
      rates: job(provider),
    });
    const report = await worker.tick();
    expect(report?.posted).toBe(1);
    expect(await postedExpenses(t.db, g.groupId)).toHaveLength(1);
    expect(beats).toHaveLength(1);
    expect(await stored()).toHaveLength(0);
  });

  it('a rate job that throws is contained and the bill tick still runs', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-15T17:00:00Z'),
      log: silentLog,
      rates: {
        run: () => Promise.reject(new Error('boom')),
      },
    });
    expect((await worker.tick())?.posted).toBe(1);
  });

  it('runs the rate job on each tick and stop waits for it', async () => {
    const { provider, calls } = scripted(['2027-01-14']);
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-15T17:00:00Z'),
      log: silentLog,
      rates: job(provider),
    });
    await worker.tick();
    expect(calls.length).toBeGreaterThan(0);
    expect((await stored()).length).toBeGreaterThan(0);
    await worker.stop();
  });
});
