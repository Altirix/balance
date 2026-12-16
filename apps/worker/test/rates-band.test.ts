import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { fxRates } from '@balance/api/store';
import { applyBand } from '../src/rates/band';
import { createRateJob } from '../src/rates/job';
import { type RateProvider, type RateSnapshot } from '../src/rates/provider';
import { openTestDb, type TestDb } from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

const PUBLISH = { hour: 16, minute: 30 };

function snap(date: string, rates: Record<string, string>): RateSnapshot {
  return { base: 'EUR', date, rates };
}

function logs() {
  const lines: string[] = [];
  return { lines, log: (_level: string, msg: string) => void lines.push(msg) };
}

async function seed(date: string, rates: Record<string, string>) {
  await t.db.insert(fxRates).values(
    Object.entries(rates).map(([quote, rate]) => ({
      date,
      base: 'EUR',
      quote,
      rate,
      source: 'test',
      fetchedAt: new Date('2026-12-01T00:00:00Z'),
    })),
  );
}

async function rateOf(date: string, quote: string): Promise<string | undefined> {
  const [row] = await t.db
    .select({ rate: fxRates.rate })
    .from(fxRates)
    .where(and(eq(fxRates.date, date), eq(fxRates.quote, quote)));
  return row?.rate;
}

describe('rate plausibility band (M3 security review, S12)', () => {
  it('keeps a quote that moves less than the factor, in both directions', async () => {
    await seed('2026-12-01', { USD: '1.10', GBP: '0.85' });
    const { log, lines } = logs();
    const out = await applyBand(t.db, [snap('2026-12-02', { USD: '1.60', GBP: '0.60' })], 1.5, log);
    expect(out.refused).toEqual([]);
    expect(out.snapshots[0]?.rates).toEqual({ USD: '1.60', GBP: '0.60' });
    expect(lines).toEqual([]);
  });

  it('drops a quote that moves up or down by more than the factor, and keeps the others', async () => {
    await seed('2026-12-01', { USD: '1.10', GBP: '0.85', JPY: '160' });
    const { log, lines } = logs();
    const out = await applyBand(
      t.db,
      [snap('2026-12-02', { USD: '1.70', GBP: '0.50', JPY: '161' })],
      1.5,
      log,
    );
    expect(out.snapshots[0]?.rates).toEqual({ JPY: '161' });
    expect(out.refused.map((r) => r.quote).sort()).toEqual(['GBP', 'USD']);
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).toContain('rate refused: quote USD on 2026-12-02');
    expect(lines.join('\n')).toContain('a factor of 1.55, band 1.5');
  });

  it('has no band for the first day of a currency', async () => {
    await seed('2026-12-01', { USD: '1.10' });
    const out = await applyBand(
      t.db,
      [snap('2026-12-02', { USD: '1.11', NEW: '9999' })],
      1.5,
      logs().log,
    );
    expect(out.refused).toEqual([]);
    expect(out.snapshots[0]?.rates.NEW).toBe('9999');
  });

  it('checks a range day by day, and a refused day is not the reference of the next', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const out = await applyBand(
      t.db,
      [
        snap('2026-12-02', { USD: '1.20' }),
        snap('2026-12-03', { USD: '5.00' }), // refused against 1.20
        snap('2026-12-04', { USD: '1.30' }), // checked against 1.20, not 5.00
      ],
      1.5,
      logs().log,
    );
    expect(out.snapshots.map((s) => s.rates.USD)).toEqual(['1.20', undefined, '1.30']);
    expect(out.refused).toHaveLength(1);
  });

  it('compares a corrected day with the day before it, not with itself', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    await seed('2026-12-02', { USD: '1.40' });
    const out = await applyBand(t.db, [snap('2026-12-02', { USD: '1.45' })], 1.5, logs().log);
    expect(out.refused).toEqual([]);
  });

  it('keeps the whole snapshot of a batch with nothing stored yet', async () => {
    const out = await applyBand(t.db, [snap('2026-12-02', { USD: '1.1' })], 1.5, logs().log);
    expect(out.snapshots).toEqual([snap('2026-12-02', { USD: '1.1' })]);
    expect((await applyBand(t.db, [], 1.5, logs().log)).snapshots).toEqual([]);
  });
});

describe('rate band re-anchor (review U6)', () => {
  it('accepts the third refused day in a row that agrees with the others, and logs it', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const { log, lines } = logs();
    const out = await applyBand(
      t.db,
      [
        snap('2026-12-02', { USD: '5.00' }),
        snap('2026-12-03', { USD: '5.10' }),
        snap('2026-12-04', { USD: '5.05' }),
        snap('2026-12-05', { USD: '5.20' }), // checked against the new anchor 5.05
      ],
      1.5,
      log,
    );
    expect(out.snapshots.map((s) => s.rates.USD)).toEqual([undefined, undefined, '5.05', '5.20']);
    expect(out.refused).toHaveLength(2);
    expect(lines.filter((l) => l.includes('rate band re-anchored'))).toHaveLength(1);
  });

  it('does not re-anchor when the refused days disagree with each other', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const out = await applyBand(
      t.db,
      [
        snap('2026-12-02', { USD: '5.00' }),
        snap('2026-12-03', { USD: '9.00' }),
        snap('2026-12-04', { USD: '5.00' }),
      ],
      1.5,
      logs().log,
    );
    expect(out.refused).toHaveLength(3);
    expect(out.snapshots.map((s) => s.rates.USD)).toEqual([undefined, undefined, undefined]);
  });

  it('does not re-anchor when a good day breaks the run', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const out = await applyBand(
      t.db,
      [
        snap('2026-12-02', { USD: '5.00' }),
        snap('2026-12-03', { USD: '5.00' }),
        snap('2026-12-04', { USD: '1.10' }),
        snap('2026-12-05', { USD: '5.00' }),
      ],
      1.5,
      logs().log,
    );
    expect(out.refused).toHaveLength(3);
    expect(out.snapshots.map((s) => s.rates.USD)).toEqual([
      undefined,
      undefined,
      '1.10',
      undefined,
    ]);
  });

  it('counts refused days across daily job runs', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const mk = (date: string, usd: string): RateProvider => ({
      name: 'test',
      base: 'EUR',
      async fetchRates() {
        return snap(date, { USD: usd });
      },
    });
    let provider = mk('2026-12-02', '5.00');
    const { log, lines } = logs();
    const j = createRateJob({
      db: t.db,
      provider: {
        name: 'test',
        base: 'EUR',
        fetchRates: (d) => provider.fetchRates(d),
      },
      log,
      backfillDays: 0,
      publishAt: PUBLISH,
      maxDailyMoveFactor: 1.5,
    });
    await j.run(new Date('2026-12-02T17:00:00Z'));
    provider = mk('2026-12-03', '5.10');
    await j.run(new Date('2026-12-03T17:00:00Z'));
    expect(await rateOf('2026-12-03', 'USD')).toBeUndefined();
    provider = mk('2026-12-04', '5.05');
    await j.run(new Date('2026-12-04T17:00:00Z'));
    expect(await rateOf('2026-12-04', 'USD')).toBe('5.05');
    expect(lines.filter((l) => l.includes('rate band re-anchored'))).toHaveLength(1);
  });
});

describe('rate job with the band', () => {
  function scripted(days: Record<string, Record<string, string>>) {
    const provider: RateProvider = {
      name: 'test',
      base: 'EUR',
      async fetchRates(date) {
        const keys = Object.keys(days).sort();
        const day = date === 'latest' ? keys.at(-1) : keys.filter((d) => d <= date).at(-1);
        if (day === undefined) throw new Error('none');
        return snap(day, days[day] ?? {});
      },
      async fetchRange(from, to) {
        return Object.keys(days)
          .sort()
          .filter((d) => d >= from && d <= to)
          .map((d) => snap(d, days[d] ?? {}));
      },
    };
    return provider;
  }

  it('stores a plausible day, refuses an implausible quote, keeps the previous day, and reports it', async () => {
    const { log, lines } = logs();
    const j = createRateJob({
      db: t.db,
      provider: scripted({
        '2026-12-02': { USD: '1.10', GBP: '0.85' },
        '2026-12-03': { USD: '1.11', GBP: '8.50' },
      }),
      log,
      backfillDays: 5,
      publishAt: PUBLISH,
      maxDailyMoveFactor: 1.5,
    });
    const report = await j.run(new Date('2026-12-04T09:00:00Z'));
    expect(report).toMatchObject({ failure: null, refused: 1, rows: 3 });
    expect(await rateOf('2026-12-03', 'USD')).toBe('1.11');
    expect(await rateOf('2026-12-03', 'GBP')).toBeUndefined();
    expect(await rateOf('2026-12-02', 'GBP')).toBe('0.85');
    expect(lines.filter((l) => l.startsWith('rate refused'))).toHaveLength(1);
  });

  it('refuses a latest rate against the last stored day, again on the next run', async () => {
    await seed('2026-12-02', { USD: '1.00' });
    const j = createRateJob({
      db: t.db,
      provider: scripted({ '2026-12-04': { USD: '3.00' } }),
      log: logs().log,
      backfillDays: 1,
      publishAt: PUBLISH,
    });
    const first = await j.run(new Date('2026-12-04T17:00:00Z'));
    expect(first.refused).toBeGreaterThan(0);
    const rows = await t.db.select().from(fxRates).orderBy(asc(fxRates.date));
    expect(rows.map((r) => r.date)).toEqual(['2026-12-02']);
  });

  it('uses the shipped default factor when none is given', async () => {
    await seed('2026-12-01', { USD: '1.00' });
    const j = createRateJob({
      db: t.db,
      provider: scripted({ '2026-12-02': { USD: '1.49' }, '2026-12-03': { USD: '3.00' } }),
      log: logs().log,
      backfillDays: 5,
      publishAt: PUBLISH,
    });
    const report = await j.run(new Date('2026-12-04T09:00:00Z'));
    expect(report.refused).toBe(1);
    expect(await rateOf('2026-12-02', 'USD')).toBe('1.49');
  });
});
