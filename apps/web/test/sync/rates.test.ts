import { ClientEvent, newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchRates, RatesRange } from '../../src/api/rates';
import { BalanceDb } from '../../src/db/schema';
import {
  buildExpensePayload,
  newExpenseDraft,
  type ExpenseContext,
} from '../../src/features/expenses/expense-draft';
import { chooseDraftRate, type ReadyRate } from '../../src/features/expenses/rate-draft';
import { addDays, loadRateTable, mergeRanges, pruneRates, storeRates } from '../../src/fx/cache';
import {
  RATE_CACHE_KEEP_DAYS,
  RATE_PENDING_REFRESH_MS,
  RATE_REQUEST_MAX_DAYS,
} from '../../src/fx/constants';
import { loadState } from '../../src/group/local';
import { loadSyncNotices } from '../../src/sync/notices';
import { loadRateNotice, dismissRateNotice } from '../../src/sync/rate-notice';
import { createRateHook, refreshRanges, runRateHook } from '../../src/sync/rates';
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

const CATEGORY = newId();
const NOW = Date.parse('2026-01-07T12:00:00Z');

/** EUR per GBP and USD by day, as `GET /v1/rates` gives them (EUR pivot). */
const RATES: RatesRange = {
  base: 'EUR',
  days: {
    '2026-01-02': { GBP: '0.8600', USD: '1.1' },
    '2026-01-05': { GBP: '0.8550', USD: '1.2' },
    '2026-01-06': { GBP: '0.8560', USD: '1.25' },
  },
};

/** A fake rates client that records its calls. */
function fakeRates(reply: RatesRange | Error = RATES) {
  const calls: { from: string; to: string }[] = [];
  const fetchRates: FetchRates = (range) => {
    calls.push(range);
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  };
  return { calls, fetchRates };
}

/** EUR 40.00 in the GBP group, paid by `payer`, split half and half with `other`. */
function eurExpense(
  w: World,
  o: { id: string; author: string; device: string; payer: string; other: string },
  rate: string,
  source: 'provisional' | 'manual',
  base: { total: number; half: number },
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: w.groupId,
    entity_id: o.id,
    base_version: 0,
    author_kind: 'member',
    author_member_id: o.author,
    device_id: o.device,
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
      rate,
      rate_source: source,
      rate_date: '2026-01-02',
      base_amount: base.total,
      payers: [{ member_id: o.payer, amount: 4000, base_amount: base.total }],
      split: {
        method: 'exact',
        inputs: {
          participants: [
            { member_id: o.payer, amount: 2000 },
            { member_id: o.other, amount: 2000 },
          ],
        },
      },
      shares: [
        { member_id: o.payer, amount: 2000, base_amount: base.half },
        { member_id: o.other, amount: 2000, base_amount: base.half },
      ],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  });
}

describe('rate cache (fx/cache.ts)', () => {
  let db: BalanceDb;
  beforeEach(() => {
    db = new BalanceDb(`rates-cache-${newId()}`);
  });
  afterEach(() => db.close());

  it('stores a reply as a core rate table and replaces a day as published', async () => {
    await storeRates(db, RATES);
    await storeRates(db, { base: 'EUR', days: { '2026-01-06': { GBP: '0.857' } } });
    const table = await loadRateTable(db);
    expect(table.pivot).toBe('EUR');
    expect(table.days['2026-01-05']).toEqual({ GBP: '0.8550', USD: '1.2' });
    expect(table.days['2026-01-06']).toEqual({ GBP: '0.857' });
  });

  it('keeps one pivot: a reply with another base drops the old rows', async () => {
    await storeRates(db, RATES);
    await storeRates(db, { base: 'USD', days: { '2026-01-06': { EUR: '0.8' } } });
    expect(await loadRateTable(db)).toEqual({
      pivot: 'USD',
      days: { '2026-01-06': { EUR: '0.8' } },
    });
  });

  it('prunes rows older than the keep window, and an empty cache is an empty EUR table', async () => {
    expect(await loadRateTable(db)).toEqual({ pivot: 'EUR', days: {} });
    const today = '2026-06-01';
    const old = addDays(today, -RATE_CACHE_KEEP_DAYS - 1);
    const kept = addDays(today, -RATE_CACHE_KEEP_DAYS);
    await storeRates(db, { base: 'EUR', days: { [old]: { GBP: '0.8' }, [kept]: { GBP: '0.9' } } });
    await pruneRates(db, today);
    expect(Object.keys((await loadRateTable(db)).days)).toEqual([kept]);
  });

  it('merges ranges and never asks for more days than the server allows', () => {
    expect(
      mergeRanges([
        { from: '2026-01-10', to: '2026-01-20' },
        { from: '2026-01-21', to: '2026-01-25' },
        { from: '2026-01-01', to: '2026-01-03' },
      ]),
    ).toEqual([
      { from: '2026-01-01', to: '2026-01-03' },
      { from: '2026-01-10', to: '2026-01-25' },
    ]);
    const long = mergeRanges([{ from: '2025-01-01', to: '2025-12-31' }]);
    expect(long).toHaveLength(Math.ceil(365 / RATE_REQUEST_MAX_DAYS));
    expect(long[0]?.from).toBe('2025-01-01');
    expect(long.at(-1)?.to).toBe('2025-12-31');
  });

  it('refreshes the window and the dates that wait for a final rate', () => {
    const ranges = refreshRanges('2026-06-01', ['2025-11-10', '2026-05-30']);
    expect(ranges[0]).toEqual({ from: '2026-05-02', to: '2026-06-01' });
    expect(ranges[1]).toEqual({ from: '2025-11-03', to: '2025-11-17' });
  });
});

describe('draft rate choice (D11, D12, D13)', () => {
  const table = { pivot: 'EUR', days: RATES.days };
  const pick = (date: string, manual: string | null = null) =>
    chooseDraftRate({ table, date, currency: 'EUR', baseCurrency: 'GBP', manual });

  it('manual always wins, and a bad manual rate is reported', () => {
    expect(pick('2026-01-05', '0.9000')).toEqual({
      status: 'ready',
      rate: '0.9',
      source: 'manual',
      rateDate: null,
    });
    expect(pick('2026-01-05', '0')).toEqual({ status: 'manual-invalid', code: 'RATE_INVALID' });
  });

  it('uses the cached provider rate when the date is final', () => {
    expect(pick('2026-01-05')).toEqual({
      status: 'ready',
      rate: '0.855',
      source: 'provider',
      rateDate: '2026-01-05',
    });
    // Sunday 4 January: Monday 5 is published, so Friday 2's rate is final.
    expect(pick('2026-01-04')).toMatchObject({ source: 'provider', rateDate: '2026-01-02' });
  });

  it('is provisional before the rate of the date exists (offline or early today)', () => {
    expect(pick('2026-01-07')).toEqual({
      status: 'ready',
      rate: '0.856',
      source: 'provisional',
      rateDate: '2026-01-06',
    });
  });

  it('asks for a manual rate when the cache has nothing for the pair', () => {
    const empty = { pivot: 'EUR', days: {} };
    expect(
      chooseDraftRate({ table: empty, date: '2026-01-07', currency: 'EUR', baseCurrency: 'GBP' }),
    ).toEqual({ status: 'needs-manual' });
    expect(
      chooseDraftRate({ table, date: '2026-01-07', currency: 'GBP', baseCurrency: 'GBP' }),
    ).toMatchObject({ status: 'ready', rate: '1', source: 'provider' });
  });

  it('builds a foreign payload whose base values follow from the chosen rate', () => {
    const ana = newId();
    const ben = newId();
    const draft = {
      ...newExpenseDraft({ date: '2026-01-07', payerId: ana, participantIds: [ana, ben] }),
      amount: '40.01',
      title: 'Museum',
    };
    const rate = pick('2026-01-07') as ReadyRate;
    const ctx: ExpenseContext = {
      currency: 'EUR',
      groupMemberIds: [ana, ben],
      foreign: { baseCurrency: 'GBP', rate },
    };
    const payload = buildExpensePayload(draft, ctx);
    expect(payload).toMatchObject({
      amount: 4001,
      currency: 'EUR',
      rate: '0.856',
      rate_source: 'provisional',
      rate_date: '2026-01-06',
      base_amount: 3425,
    });
    expect(payload.shares.reduce((a, s) => a + s.base_amount, 0)).toBe(3425);
    expect(payload.payers.map((p) => p.base_amount)).toEqual([3425]);
  });
});

describe('rate hook in the sync engine', () => {
  let w: World;
  let a: Device;

  beforeEach(async () => {
    w = makeWorld();
    a = await makeDevice(w, w.ana, 'device-a');
    useServer(w.server);
  });

  afterEach(() => {
    stopEngines();
    vi.unstubAllGlobals();
    a.db.close();
  });

  function provisional(id = newId()) {
    const o = { id, author: w.ana, device: a.deviceId, payer: w.ana, other: w.ben };
    return eurExpense(w, o, '0.86', 'provisional', { total: 3440, half: 1720 });
  }

  it('queues the confirmation after a pull; balances change and the notice says so', async () => {
    const id = newId();
    await queue(a.db, provisional(id));
    const rates = fakeRates();
    const hook = createRateHook({ fetchRates: rates.fetchRates, now: () => NOW });
    const engine = engineFor(w, a, { afterPull: hook });

    expect(await engine.syncNow()).toBe('done');
    expect(rates.calls[0]).toEqual({ from: '2025-12-08', to: '2026-01-07' });
    const queued = (await outbox(a.db)).map((r) => r.event);
    expect(queued.map((e) => e.type)).toEqual(['expense.rate_confirmed']);
    expect(queued[0]).toMatchObject({
      entity_id: id,
      author_member_id: w.ana,
      device_id: a.deviceId,
      payload: {
        rate: '0.855',
        rate_date: '2026-01-05',
        base_amount: 3420,
        shares: [
          { member_id: w.ana, base_amount: 1710 },
          { member_id: w.ben, base_amount: 1710 },
        ],
      },
    });
    expect(await loadRateNotice(a.db, w.groupId)).toBe(0);

    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
    const data = (await loadState(w.groupId, a.db)).expenses[id]?.data;
    expect(data).toMatchObject({ amount: 4000, rate_source: 'provider', base_amount: 3420 });
    expect(w.server.state.expenses[id]?.data.rate_source).toBe('provider');
    expect(await loadRateNotice(a.db, w.groupId)).toBe(1);
    await dismissRateNotice(a.db, w.groupId);
    expect(await loadRateNotice(a.db, w.groupId)).toBe(0);
    // Nothing waits any more: a third run queues nothing.
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
  });

  /** B's offline edit of the expense: same provisional rate, other values. */
  function editByBen(created: ClientEvent, change: Record<string, unknown>): ClientEvent {
    return ClientEvent.parse({
      ...created,
      id: newId(),
      type: 'expense.updated',
      base_version: 1,
      author_member_id: w.ben,
      device_id: 'device-b',
      payload: { ...created.payload, ...change },
    });
  }

  it('a confirmation made stale by an edit is dropped without a notice and planned again', async () => {
    const id = newId();
    const created = provisional(id);
    w.server.pushDirect([created]);
    const rates = fakeRates();
    const engine = engineFor(w, a, {
      afterPull: createRateHook({ fetchRates: rates.fetchRates, now: () => NOW }),
    });
    expect(await engine.syncNow()).toBe('done');
    expect((await outbox(a.db)).map((r) => r.event.type)).toEqual(['expense.rate_confirmed']);

    // B doubles the amount first. A's confirmation carries base values of the old amount.
    const edit = editByBen(created, {
      amount: 8000,
      base_amount: 6880,
      payers: [{ member_id: w.ana, amount: 8000, base_amount: 6880 }],
      split: {
        method: 'exact',
        inputs: {
          participants: [
            { member_id: w.ana, amount: 4000 },
            { member_id: w.ben, amount: 4000 },
          ],
        },
      },
      shares: [
        { member_id: w.ana, amount: 4000, base_amount: 3440 },
        { member_id: w.ben, amount: 4000, base_amount: 3440 },
      ],
    });
    expect(w.server.pushDirect([edit])[0]?.status).toBe('inserted');

    expect(await engine.syncNow()).toBe('done');
    // Ignored as stale by the fold, and planned again on the new version: no rejected notice.
    expect((await loadSyncNotices(a.db, w.groupId)).rejected).toEqual([]);
    const again = (await outbox(a.db)).map((r) => r.event);
    expect(again).toEqual([
      expect.objectContaining({
        type: 'expense.rate_confirmed',
        base_version: 3,
        payload: expect.objectContaining({ base_amount: 6840 }),
      }),
    ]);
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
    expect(w.server.state.expenses[id]?.data).toMatchObject({
      amount: 8000,
      rate: '0.855',
      rate_source: 'provider',
      base_amount: 6840,
    });
  });

  it('an edit that replaced a confirmation keeps a provisional rate: no notice, confirmed again', async () => {
    const id = newId();
    const created = provisional(id);
    w.server.pushDirect([created]);
    const rates = fakeRates();
    const engine = engineFor(w, a, {
      afterPull: createRateHook({ fetchRates: rates.fetchRates, now: () => NOW }),
    });
    expect(await engine.syncNow()).toBe('done');
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.state.expenses[id]?.data.rate_source).toBe('provider');

    // B was offline: its title edit still carries the provisional rate and wins by seq.
    expect(w.server.pushDirect([editByBen(created, { title: 'Gallery' })])[0]).toMatchObject({
      status: 'inserted',
      conflict: true,
    });
    expect(await engine.syncNow()).toBe('done');
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
    expect(w.server.state.expenses[id]?.data).toMatchObject({
      title: 'Gallery',
      rate_source: 'provider',
      base_amount: 3420,
    });
    expect(w.server.log.at(-1)).toMatchObject({ type: 'expense.rate_confirmed', conflict: false });
  });

  it('never replaces a manual rate and plans nothing without a final rate', async () => {
    const o = { id: newId(), author: w.ana, device: a.deviceId, payer: w.ana, other: w.ben };
    await queue(a.db, eurExpense(w, o, '0.86', 'manual', { total: 3440, half: 1720 }));
    const rates = fakeRates({ base: 'EUR', days: {} });
    const engine = engineFor(w, a, {
      afterPull: createRateHook({ fetchRates: rates.fetchRates, now: () => NOW }),
    });
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);

    await queue(a.db, provisional());
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
  });

  it('refreshes at most every pending interval and survives a failing rates server', async () => {
    await queue(a.db, provisional());
    const failing = fakeRates(new Error('offline'));
    let now = NOW;
    const ctx = { db: a.db, groupId: w.groupId, auth: 'token' };
    const deps = { fetchRates: failing.fetchRates, now: () => now };
    expect(await runRateHook(ctx, deps)).toEqual({ fetched: 0, queued: 0 });
    expect(failing.calls).toHaveLength(1);
    expect(await runRateHook(ctx, deps)).toEqual({ fetched: 0, queued: 0 });
    expect(failing.calls).toHaveLength(1);
    now += RATE_PENDING_REFRESH_MS;
    const ok = fakeRates();
    const result = await runRateHook(ctx, { fetchRates: ok.fetchRates, now: () => now });
    expect(result).toEqual({ fetched: 1, queued: 1 });
  });

  it('a device without a selected member queues nothing', async () => {
    await queue(a.db, provisional());
    await a.db.groups.update(w.groupId, { selected_member_id: null });
    const ok = fakeRates();
    const ctx = { db: a.db, groupId: w.groupId, auth: 'token' };
    expect(await runRateHook(ctx, { fetchRates: ok.fetchRates, now: () => NOW })).toEqual({
      fetched: 1,
      queued: 0,
    });
  });
});
