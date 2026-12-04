import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BalanceDb } from '../../src/db/schema';
import { loadState } from '../../src/group/local';
import { loadSyncNotices } from '../../src/sync/notices';
import {
  engineFor,
  log,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let a: Device;

function settle(amount: number, id = newId()) {
  return settlementEvent(w, {
    type: 'settlement.created',
    id,
    author: w.ana,
    device: a.deviceId,
    base: 0,
    from: w.ana,
    to: w.ben,
    amount,
  });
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

describe('push', () => {
  it('online: confirms, moves events into the log with server seq, empties the outbox', async () => {
    const e1 = settle(100);
    const e2 = settle(200);
    await queue(a.db, e1);
    await queue(a.db, e2);
    const engine = engineFor(w, a);

    expect(await engine.syncNow()).toBe('done');

    expect(await outbox(a.db)).toEqual([]);
    const local = await log(a.db, w.groupId);
    expect(local).toEqual(w.server.log);
    expect(local.slice(-2).map((e) => [e.id, e.seq])).toEqual([
      [e1.id, 6],
      [e2.id, 7],
    ]);
    expect((await a.db.groups.get(w.groupId))?.cursor_seq).toBe(7);
    expect(engine.status.get()).toMatchObject({ waiting: 0, failures: 0, error: false });
  });

  it('offline, then online: nothing is sent offline, the same events go later', async () => {
    let online = false;
    const e1 = settle(100);
    await queue(a.db, e1);
    const engine = engineFor(w, a, { isOnline: () => online });

    expect(await engine.syncNow()).toBe('offline');
    expect(w.server.requests).toEqual([]);

    // The browser says online but the signal is gone.
    online = true;
    w.server.mode = 'offline';
    expect(await engine.syncNow()).toBe('failed');
    expect((await outbox(a.db)).map((r) => r.state)).toEqual(['pending']);
    expect(engine.status.get()).toMatchObject({ failures: 1, problem: 'network', waiting: 1 });

    w.server.mode = 'ok';
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(a.db)).toEqual([]);
    expect(w.server.pushedIds).toEqual([e1.id]);
    engine.stop();
  });

  it('lost response after the server stored the batch: retry gives duplicates, no double entry', async () => {
    const e1 = settle(100);
    const e2 = settle(200);
    await queue(a.db, e1);
    await queue(a.db, e2);
    const engine = engineFor(w, a);

    w.server.script = ['lose'];
    expect(await engine.syncNow()).toBe('failed');
    expect(w.server.log).toHaveLength(7);
    expect((await outbox(a.db)).map((r) => [r.state, r.attempts])).toEqual([
      ['pending', 1],
      ['pending', 1],
    ]);

    expect(await engine.syncNow()).toBe('done');
    expect(w.server.pushedIds).toEqual([e1.id, e2.id, e1.id, e2.id]);
    expect(w.server.log).toHaveLength(7);
    expect(await outbox(a.db)).toEqual([]);
    const local = await log(a.db, w.groupId);
    expect(local).toEqual(w.server.log);
    expect(new Set(local.map((e) => e.id)).size).toBe(local.length);
    engine.stop();
  });

  it('reload mid-flight: rows left in `sending` are pushed again by ID after reopen', async () => {
    const e1 = settle(100);
    await queue(a.db, e1);
    // The tab marked the row and sent it; the server stored it; then the tab died.
    await a.db.outbox.update(e1.id, { state: 'sending', attempts: 1 });
    w.server.pushDirect([e1]);
    a.db.close();

    const reopened = new BalanceDb(a.name);
    a = { ...a, db: reopened };
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    expect(await outbox(reopened)).toEqual([]);
    expect(await log(reopened, w.groupId)).toEqual(w.server.log);
    expect(w.server.log.filter((e) => e.id === e1.id)).toHaveLength(1);
    engine.stop();
  });

  it('batch with one invalid event: it is rejected and kept, the aborted ones are re-pushed', async () => {
    const good1 = settle(100);
    const bad = settlementEvent(w, {
      type: 'settlement.updated',
      id: newId(), // no such settlement: UNKNOWN_ENTITY
      author: w.ana,
      device: a.deviceId,
      base: 1,
      from: w.ana,
      to: w.ben,
      amount: 5,
    });
    const good2 = settle(300);
    for (const e of [good1, bad, good2]) await queue(a.db, e);
    const engine = engineFor(w, a);

    expect(await engine.syncNow()).toBe('done');

    const pushes = w.server.requests.filter((r) => r.kind === 'push');
    expect(pushes.map((r) => r.ids)).toEqual([
      [good1.id, bad.id, good2.id],
      [good1.id, good2.id],
    ]);
    expect(w.server.log.slice(-2).map((e) => e.id)).toEqual([good1.id, good2.id]);
    const rows = await outbox(a.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: bad.id, state: 'rejected', error_code: 'UNKNOWN_ENTITY' });
    // Kept for the member, but not part of the state.
    const notices = await loadSyncNotices(a.db, w.groupId);
    expect(notices.rejected.map((r) => r.id)).toEqual([bad.id]);
    const state = await loadState(w.groupId, a.db);
    expect(Object.keys(state.settlements).sort()).toEqual(
      [String(good1.entity_id), String(good2.entity_id)].sort(),
    );
    // Never retried.
    await engine.syncNow();
    expect(w.server.pushedIds.filter((id) => id === bad.id)).toHaveLength(1);
    expect(engine.status.get().waiting).toBe(0);
  });

  it('5xx keeps the events pending and the retry uses the same IDs', async () => {
    const e1 = settle(100);
    await queue(a.db, e1);
    const engine = engineFor(w, a);
    w.server.script = [{ status: 503 }];
    expect(await engine.syncNow()).toBe('failed');
    expect(engine.status.get().problem).toBe('server');
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.pushedIds).toEqual([e1.id]);
    engine.stop();
  });

  it('401 stops the engine and shows "link no longer valid"; the outbox is kept', async () => {
    const e1 = settle(100);
    await queue(a.db, e1);
    w.server.token = 'BBBBBBBBBBBBBBBBBBBBBA';
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('link-invalid');
    expect(engine.status.get()).toMatchObject({ linkInvalid: true, error: true });
    expect((await outbox(a.db)).map((r) => r.state)).toEqual(['pending']);
    const before = w.server.requests.length;
    expect(await engine.syncNow()).toBe('link-invalid');
    expect(w.server.requests.length).toBe(before);
  });

  it('413 halves the batch until it fits; order is kept', async () => {
    const events = [settle(1), settle(2), settle(3), settle(4), settle(5)];
    for (const e of events) await queue(a.db, e);
    w.server.maxBatch = 2;
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.log.slice(-5).map((e) => e.id)).toEqual(events.map((e) => e.id));
    expect(await outbox(a.db)).toEqual([]);
  });

  it('a 413 for a single event is a quota error: data stays, the pill shows an error', async () => {
    await queue(a.db, settle(1));
    w.server.maxBatch = 0;
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('failed');
    expect(engine.status.get()).toMatchObject({ problem: 'quota', error: true });
    expect((await outbox(a.db)).map((r) => r.state)).toEqual(['pending']);
    engine.stop();
  });

  it('an outbox row that is not a valid client event is rejected without a request', async () => {
    const e1 = settle(100);
    await queue(a.db, e1);
    await a.db.outbox.update(e1.id, { 'event.payload.amount': -5 });
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.pushedIds).toEqual([]);
    expect((await outbox(a.db))[0]).toMatchObject({
      state: 'rejected',
      error_code: 'CLIENT_INVALID',
    });
  });
});
