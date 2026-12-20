import {
  GroupId,
  newId,
  type ClientEvent,
  type PushResult,
  type StoredEvent,
} from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, pushEvents, type PushOutcome } from '../../src/api/client';
import type { OutboxRow } from '../../src/db/store';
import {
  applyPushResults,
  discardRejected,
  eventBytes,
  markSending,
  pushOutbox,
  rejectLocally,
  saveEvent,
  selectBatch,
  type PushFn,
} from '../../src/sync/outbox';
import { sameClientEvent, storePulledPage } from '../../src/sync/pull';
import { syncInputs } from '../../src/state/sync-status';
import {
  anyEvent,
  engineFor,
  log,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  stopEngines,
  SYNC_TOKEN,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let a: Device;

function settle(amount: number): ClientEvent {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ana,
    device: a.deviceId,
    base: 0,
    from: w.ana,
    to: w.ben,
    amount,
  });
}

function row(event: ClientEvent, order: number, state: OutboxRow['state'] = 'pending'): OutboxRow {
  return { id: event.id, group_id: event.group_id, local_order: order, state, error: null, event };
}

function stored(event: ClientEvent, seq: number): StoredEvent {
  return {
    ...event,
    seq,
    entity_version: 1,
    conflict: false,
    server_ts: event.client_ts,
  } as StoredEvent;
}

function accepted(id: string, seq: number): PushResult {
  return {
    id,
    status: 'inserted',
    seq,
    conflict: false,
    code: null,
    reason: null,
    entity_version: 1,
    server_ts: '2026-01-06T10:00:00.000Z',
    clock_ahead: false,
  } as PushResult;
}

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

describe('selectBatch', () => {
  it('skips rows that do not wait and stops at the event cap', () => {
    const [e1, e2, e3, e4] = [settle(1), settle(2), settle(3), settle(4)];
    const rows = [
      row(e1, 1, 'rejected'),
      row(e2, 2),
      row(e3, 3, 'confirmed'),
      row(e4, 4, 'sending'),
      row(settle(5), 5),
    ];
    expect(selectBatch(rows, 2, Infinity).map((r) => r.id)).toEqual([e2.id, e4.id]);
  });

  it('stops before the byte cap, but always sends the first row alone', () => {
    const rows = [row(settle(1), 1), row(settle(2), 2), row(settle(3), 3)];
    const one = eventBytes(rows[0]!.event);
    expect(selectBatch(rows, 10, one * 2)).toHaveLength(2);
    expect(selectBatch(rows, 10, one * 2 - 1)).toHaveLength(1);
    expect(selectBatch(rows, 10, 1)).toHaveLength(1);
  });
});

describe('saveEvent', () => {
  it('counts only the waiting rows into the pill, not a rejected one', async () => {
    await a.db.outbox.put(row(settle(100), 1, 'rejected'));

    await saveEvent(settle(200), a.db);

    expect(syncInputs.get().pending).toBe(1);
  });
});

describe('outbox transitions', () => {
  it('markSending leaves out rows that a pull or another tab moved on', async () => {
    const [e1, e2] = [settle(1), settle(2)];
    await queue(a.db, e1);
    await queue(a.db, e2);
    await a.db.outbox.update(e1.id, { state: 'confirmed' });
    const events = await markSending(a.db, [e1.id, e2.id]);
    expect(events.map((e) => e.id)).toEqual([e2.id]);
    expect((await a.db.outbox.get(e1.id))?.state).toBe('confirmed');
    expect(await a.db.outbox.get(e2.id)).toMatchObject({ state: 'sending', attempts: 1 });
  });

  it('a push reply for an event that a pull already stored removes the row', async () => {
    const e1 = settle(1);
    await queue(a.db, e1);
    await markSending(a.db, [e1.id]);
    await a.db.events.put(stored(e1, 99));
    const tally = await applyPushResults(a.db, w.groupId, [e1.id], [accepted(e1.id, 99)]);
    expect(tally.confirmed).toBe(1);
    expect(await outbox(a.db)).toEqual([]);
  });

  it('rejectLocally drops a rate confirmation and keeps any other event as rejected', async () => {
    const e1 = settle(1);
    const rate = anyEvent(w, {
      type: 'settlement.rate_confirmed',
      entityType: 'settlement',
      entityId: e1.entity_id,
      author: w.ana,
      device: a.deviceId,
      base: 1,
      payload: { rate: '1', base_amount: 1 },
    });
    await queue(a.db, e1);
    await queue(a.db, rate);
    await rejectLocally(a.db, e1.id, 'X');
    await rejectLocally(a.db, rate.id, 'X');
    expect(await outbox(a.db)).toMatchObject([{ id: e1.id, state: 'rejected', error_code: 'X' }]);
  });

  it('discardRejected removes only a rejected row', async () => {
    const [e1, e2] = [settle(1), settle(2)];
    await queue(a.db, e1);
    await queue(a.db, e2);
    await a.db.outbox.update(e2.id, { state: 'rejected' });
    await discardRejected(a.db, e1.id);
    await discardRejected(a.db, e2.id);
    expect((await outbox(a.db)).map((r) => r.id)).toEqual([e1.id]);
  });
});

describe('push refusals', () => {
  it('a 400 splits the batch and rejects only the event the server cannot read', async () => {
    const [e1, bad, e3] = [settle(1), settle(2), settle(3)];
    for (const e of [e1, bad, e3]) await queue(a.db, e);
    const push: PushFn = (g, t, events) => {
      if (events.some((e) => e.id === bad.id)) {
        return Promise.reject(new ApiError('http', 400, 'invalid_request'));
      }
      return pushEvents(g, t, events);
    };
    const engine = engineFor(w, a, { push });
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toMatchObject([
      { id: bad.id, state: 'rejected', error_code: 'INVALID_REQUEST' },
    ]);
    expect((await log(a.db, w.groupId)).map((e) => e.id).slice(-2)).toEqual([e1.id, e3.id]);
  });

  it('a 403 `account_required` keeps the row and asks to sign in, not for a new link (D52)', async () => {
    const e1 = settle(1);
    await queue(a.db, e1);
    const push: PushFn = () => Promise.reject(new ApiError('http', 403, 'account_required'));
    const engine = engineFor(w, a, { push });
    expect(await engine.syncNow()).toBe('failed');
    const status = engine.status.get();
    expect(status).toMatchObject({ problem: 'account', error: true, linkInvalid: false });
    expect(await outbox(a.db)).toMatchObject([{ id: e1.id, state: 'pending' }]);
  });

  it('a PIN set on this device during a run: the old grant is refused, the run goes again', async () => {
    const e1 = settle(1);
    await queue(a.db, e1);
    // The push goes out without a grant; the PIN and this device's grant land before the answer.
    const grants: (string | null)[] = [];
    const push: PushFn = async (groupId, token, events) => {
      const row = await a.db.groups.get(groupId);
      grants.push(row?.grant ?? null);
      if (grants.length === 1) {
        await a.db.groups.update(groupId, { grant: 'grant-of-this-device', pin_set: true });
        throw new ApiError('http', 403, 'pin_required');
      }
      return pushEvents(groupId, token, events);
    };
    const engine = engineFor(w, a, { push, recover: async () => false });
    expect(await engine.syncNow()).toBe('done');
    await vi.waitFor(async () => expect(await outbox(a.db)).toEqual([]));
    expect(grants).toEqual([null, 'grant-of-this-device']);
    expect(engine.status.get()).toMatchObject({ pinRequired: false, error: false });
  });

  it('a row of another group is rejected without a request', async () => {
    const e1 = settle(1);
    await queue(a.db, e1);
    const row = (await a.db.outbox.get(e1.id))!;
    await a.db.outbox.put({ ...row, event: { ...row.event, group_id: GroupId.parse(newId()) } });
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.pushedIds).toEqual([]);
    expect((await outbox(a.db))[0]).toMatchObject({
      state: 'rejected',
      error_code: 'CLIENT_INVALID',
    });
  });

  it('a `quota` result stops the push and keeps the row pending', async () => {
    const e1 = settle(1);
    await queue(a.db, e1);
    const push: PushFn = async (_g, _t, events): Promise<PushOutcome> => ({
      kind: 'rejected',
      headSeq: 5,
      results: events.map((e) => ({ ...accepted(e.id, 0), status: 'quota', seq: null })),
    });
    await expect(pushOutbox(a.db, w.groupId, SYNC_TOKEN, push)).rejects.toMatchObject({
      reason: 'quota',
    });
    expect((await outbox(a.db))[0]?.state).toBe('pending');
  });

  it('a reply that leaves out a sent event is a bad reply; the row waits again', async () => {
    const [e1, e2] = [settle(1), settle(2)];
    await queue(a.db, e1);
    await queue(a.db, e2);
    const push: PushFn = async (): Promise<PushOutcome> => ({
      kind: 'accepted',
      headSeq: 6,
      results: [accepted(e1.id, 6)],
    });
    await expect(pushOutbox(a.db, w.groupId, SYNC_TOKEN, push)).rejects.toMatchObject({
      kind: 'response',
      code: 'invalid_response',
    });
    expect((await outbox(a.db)).map((r) => r.state)).toEqual(['confirmed', 'pending']);
  });
});

describe('storePulledPage checks', () => {
  const next = () => w.seed.length + 1;

  it('keeps a local event whose ID came back with other content as rejected ID_REUSE', async () => {
    const mine = settle(100);
    await queue(a.db, mine);
    const theirs = stored(
      { ...mine, payload: { ...mine.payload, amount: 999 } } as ClientEvent,
      next(),
    );
    await storePulledPage(a.db, w.groupId, w.seed.length, [theirs]);
    expect(await outbox(a.db)).toMatchObject([
      { id: mine.id, state: 'rejected', error_code: 'ID_REUSE' },
    ]);
    expect((await log(a.db, w.groupId)).at(-1)?.payload).toMatchObject({ amount: 999 });
  });

  it('refuses an event of another group', async () => {
    const e = { ...stored(settle(1), next()), group_id: newId() } as StoredEvent;
    await expect(storePulledPage(a.db, w.groupId, w.seed.length, [e])).rejects.toMatchObject({
      reason: 'mismatch',
    });
  });

  it('refuses a page that disagrees with the stored log, and stores nothing', async () => {
    const e = stored(settle(1), next());
    // Another event already holds this seq on the device.
    await a.db.events.put(stored(settle(2), next()));
    await expect(storePulledPage(a.db, w.groupId, w.seed.length, [e])).rejects.toMatchObject({
      reason: 'mismatch',
    });
    // The same event is already stored under another seq.
    await a.db.events.clear();
    await a.db.events.put({ ...e, seq: 50 });
    await expect(storePulledPage(a.db, w.groupId, w.seed.length, [e])).rejects.toMatchObject({
      reason: 'mismatch',
    });
    expect((await a.db.groups.get(w.groupId))?.cursor_seq).toBe(w.seed.length);
  });
});

describe('sameClientEvent', () => {
  it('ignores server fields and key order, and sees any client difference', () => {
    const e = settle(100);
    const reordered = Object.fromEntries(Object.entries(e).reverse()) as ClientEvent;
    expect(sameClientEvent(stored(e, 7), reordered)).toBe(true);
    expect(sameClientEvent(stored(e, 7), { ...e, client_ts: '2020-01-01T00:00:00.000Z' })).toBe(
      false,
    );
    expect(sameClientEvent(e, { ...e, payload: { ...e.payload, note: 'x' } } as ClientEvent)).toBe(
      false,
    );
  });
});
