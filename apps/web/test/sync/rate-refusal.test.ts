import { ClientEvent, newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchRates, RatesRange } from '../../src/api/rates';
import { storeRates } from '../../src/fx/cache';
import { RATE_REFUSED_BACKOFF_MS } from '../../src/sync/constants';
import { loadSyncNotices } from '../../src/sync/notices';
import { loadRateRefused } from '../../src/sync/outbox';
import { createRateHook, runRateHook } from '../../src/sync/rates';
import {
  engineFor,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

const NOW = Date.parse('2026-01-07T12:00:00Z');
const CATEGORY = newId();

const RATES: RatesRange = {
  base: 'EUR',
  days: {
    '2026-01-02': { GBP: '0.8600', USD: '1.1' },
    '2026-01-05': { GBP: '0.8550', USD: '1.2' },
    '2026-01-06': { GBP: '0.8560', USD: '1.25' },
  },
};

function fakeRates(reply: RatesRange = RATES) {
  const calls: { from: string; to: string }[] = [];
  const fetchRates: FetchRates = (range) => {
    calls.push(range);
    return Promise.resolve(reply);
  };
  return { calls, fetchRates };
}

/** EUR 40.00 in the GBP group with a provisional rate, so the hook confirms it. */
function provisional(w: World, device: string, id: string): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: w.groupId,
    entity_id: id,
    base_version: 0,
    author_kind: 'member',
    author_member_id: w.ana,
    device_id: device,
    batch_id: null,
    client_ts: '2026-01-05T10:00:00.000Z',
    schema_version: 1,
    type: 'expense.created',
    entity_type: 'expense',
    payload: {
      title: 'Museum',
      expense_date: '2026-01-05',
      category_id: CATEGORY,
      amount: 4000,
      currency: 'EUR',
      rate: '0.86',
      rate_source: 'provisional',
      rate_date: '2026-01-02',
      base_amount: 3440,
      payers: [{ member_id: w.ana, amount: 4000, base_amount: 3440 }],
      split: {
        method: 'exact',
        inputs: {
          participants: [
            { member_id: w.ana, amount: 2000 },
            { member_id: w.ben, amount: 2000 },
          ],
        },
      },
      shares: [
        { member_id: w.ana, amount: 2000, base_amount: 1720 },
        { member_id: w.ben, amount: 2000, base_amount: 1720 },
      ],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  });
}

describe('server refusal of a rate (RATE_MISMATCH, RATE_UNAVAILABLE)', () => {
  let w: World;
  let a: Device;

  beforeEach(async () => {
    // The refusal note is stamped with the clock: keep it on the time of the rate tests.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    w = makeWorld();
    a = await makeDevice(w, w.ana, 'device-a');
    useServer(w.server);
  });

  afterEach(() => {
    stopEngines();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    a.db.close();
  });

  for (const code of ['RATE_MISMATCH', 'RATE_UNAVAILABLE'] as const) {
    it(`drops a confirmation refused with ${code} without a notice, and waits`, async () => {
      const id = newId();
      w.server.pushDirect([provisional(w, 'device-b', id)]);
      w.server.rejectWhen = (e) => (e.type === 'expense.rate_confirmed' ? code : null);
      const rates = fakeRates();
      let now = NOW;
      const engine = engineFor(w, a, {
        afterPull: createRateHook({ fetchRates: rates.fetchRates, now: () => now }),
      });

      expect(await engine.syncNow()).toBe('done');
      expect((await outbox(a.db)).map((r) => r.event.type)).toEqual(['expense.rate_confirmed']);
      // The push of the next run is refused: the row is dropped, no notice, one note is kept.
      expect(await engine.syncNow()).toBe('done');
      expect(await outbox(a.db)).toEqual([]);
      expect((await loadSyncNotices(a.db, w.groupId)).rejected).toEqual([]);
      expect(await loadRateRefused(a.db, w.groupId)).not.toBeNull();

      // More runs with the same rates plan nothing: no tight loop.
      const seen = w.server.requests.length;
      for (let i = 0; i < 3; i += 1) expect(await engine.syncNow()).toBe('done');
      expect(await outbox(a.db)).toEqual([]);
      expect(w.server.requests.slice(seen).every((r) => r.kind === 'pull')).toBe(true);

      // After the back-off the confirmation is planned again.
      now += RATE_REFUSED_BACKOFF_MS;
      expect(await engine.syncNow()).toBe('done');
      expect((await outbox(a.db)).map((r) => r.event.type)).toEqual(['expense.rate_confirmed']);
    });
  }

  it('plans again at once when a refresh brings different rates', async () => {
    w.server.pushDirect([provisional(w, 'device-b', newId())]);
    w.server.rejectWhen = (e) => (e.type === 'expense.rate_confirmed' ? 'RATE_MISMATCH' : null);
    const ctx = { db: a.db, groupId: w.groupId, auth: 'token' };
    const first = fakeRates();
    await engineFor(w, a, {}).syncNow();
    expect(await runRateHook(ctx, { fetchRates: first.fetchRates, now: () => NOW })).toMatchObject({
      queued: 1,
    });
    const engine = engineFor(w, a, {});
    await engine.syncNow();
    expect(await outbox(a.db)).toEqual([]);
    expect(await loadRateRefused(a.db, w.groupId)).not.toBeNull();

    // Same cache, a little later: nothing is planned.
    expect(
      await runRateHook(ctx, { fetchRates: first.fetchRates, now: () => NOW + 1 }),
    ).toMatchObject({ queued: 0 });
    // The cache changes (the server published a different rate for the day): plan again.
    await storeRates(a.db, { base: 'EUR', days: { '2026-01-05': { GBP: '0.8570' } } });
    expect(
      await runRateHook(ctx, { fetchRates: first.fetchRates, now: () => NOW + 2 }),
    ).toMatchObject({ queued: 1 });
    expect(await loadRateRefused(a.db, w.groupId)).toBeNull();
  });
});
