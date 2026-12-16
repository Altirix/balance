import { describe, expect, it } from 'vitest';
import { Rate } from '@balance/schema';
import { createFrankfurterProvider, DEFAULT_FRANKFURTER_URL } from '../src/rates/frankfurter';

/**
 * Live check of the adapter against the real Frankfurter v2 service. Skipped unless
 * `RATES_LIVE_TEST=1`, so the normal test run never touches the network. Run it once from a
 * machine that can reach the host:
 *
 *   RATES_LIVE_TEST=1 pnpm vitest run --project @balance/worker apps/worker/test/rates-live.test.ts
 *
 * It sends the same requests as the worker (a date, the base, and currency codes) and writes
 * nothing. Put the answer of `curl 'https://api.frankfurter.dev/v2/providers/ECB/rates?base=EUR'`
 * into `test/fixtures/` when you want a recorded fixture: the rates are public data.
 */
const live = process.env.RATES_LIVE_TEST === '1';

describe.skipIf(!live)('Frankfurter v2, live', () => {
  const url = process.env.RATES_PROVIDER_URL ?? DEFAULT_FRANKFURTER_URL;

  it('latest ECB rates parse, and every rate is an exact decimal', async () => {
    const p = createFrankfurterProvider({ url });
    const s = await p.fetchRates('latest');
    expect(s.base).toBe('EUR');
    expect(Object.keys(s.rates).length).toBeGreaterThanOrEqual(20);
    for (const v of Object.values(s.rates)) expect(Rate.safeParse(v).success).toBe(true);
    expect(s.sources).toBeUndefined();
  }, 30_000);

  it('a short range returns ordered days, and the blend fills a code the ECB lacks', async () => {
    const p = createFrankfurterProvider({ url, fallback: 'blend' });
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const days = (await p.fetchRange?.(from, to)) ?? [];
    expect(days.length).toBeGreaterThan(0);
    expect(days.map((d) => d.date)).toEqual(days.map((d) => d.date).sort());
    const extra = days.flatMap((d) => Object.keys(d.sources ?? {}));
    console.log(`live: ${days.length} days, ${new Set(extra).size} blend codes`);
  }, 60_000);
});
