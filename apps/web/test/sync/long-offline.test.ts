import { computeBalances, project } from '@balance/core';
import { MAX_PUSH_EVENTS, newId, type ClientEvent } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
let b: Device;

beforeEach(async () => {
  w = makeWorld();
  useServer(w.server);
  a = await makeDevice(w, w.ana, 'device-a');
  b = await makeDevice(w, w.ben, 'device-b');
});

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
  a.db.close();
  b.db.close();
});

const OUTBOX_SIZE = 500;

function settle(device: Device, o: { id?: string; base?: number; to?: string; amount: number }) {
  return settlementEvent(w, {
    type: (o.base ?? 0) === 0 ? 'settlement.created' : 'settlement.updated',
    id: o.id ?? newId(),
    author: device.memberId,
    device: device.deviceId,
    base: o.base ?? 0,
    from: device.memberId,
    to: o.to ?? w.chloe,
    amount: o.amount,
  });
}

/** Queues `OUTBOX_SIZE` events on A. Event 250 is refused by the server; 251 depends on it. */
async function fillOutbox(): Promise<{ events: ClientEvent[]; bad: ClientEvent[] }> {
  const events: ClientEvent[] = [];
  const badId = newId();
  for (let i = 0; i < OUTBOX_SIZE; i++) {
    let e: ClientEvent;
    if (i === 250) {
      // A payment to a member the server does not know: UNKNOWN_REFERENCE.
      e = settle(a, { id: badId, to: newId(), amount: 100 });
    } else if (i === 251) {
      e = settle(a, { id: badId, base: 1, to: newId(), amount: 200 });
    } else {
      e = settle(a, { amount: 1 + i });
    }
    events.push(e);
    await queue(a.db, e);
  }
  return { events, bad: events.slice(250, 252) };
}

function sumOf(state: ReturnType<typeof project>): number {
  return [...computeBalances(state).values()].reduce((x, y) => x + y, 0);
}

describe('long offline: a large outbox reconnects', () => {
  it(
    '500 events: batches, a lost answer, a refused event in the middle and its dependant',
    async () => {
      const { events, bad } = await fillOutbox();
      const remote = settle(b, { amount: 777 });
      await queue(b.db, remote);
      expect(await engineFor(w, b).syncNow()).toBe('done');

      // The first answer is lost after the server stored the batch; then a server error.
      w.server.script = ['lose', { status: 503 }];
      const engine = engineFor(w, a);
      expect(await engine.syncNow()).toBe('failed');
      expect(await engine.syncNow()).toBe('failed');
      expect(await engine.syncNow()).toBe('done');

      const good = events.filter((e) => !bad.includes(e));
      const serverIds = w.server.log.map((e) => e.id);
      // Every acknowledged event is stored exactly once, in local order, after B's payment.
      expect(new Set(serverIds).size).toBe(serverIds.length);
      expect(serverIds.slice(-good.length)).toEqual(good.map((e) => e.id));
      expect(serverIds).toContain(remote.id);
      // No request holds more than the server limit.
      for (const r of w.server.requests) expect(r.ids.length).toBeLessThanOrEqual(MAX_PUSH_EVENTS);

      // The refused event and the one that depends on it stay as rejected, one notice for both.
      const rows = await outbox(a.db);
      expect(rows.map((r) => [r.id, r.state])).toEqual(bad.map((e) => [e.id, 'rejected']));
      const notices = await loadSyncNotices(a.db, w.groupId);
      expect(notices.rejected).toHaveLength(1);
      expect(notices.rejected[0]?.ids).toEqual(bad.map((e) => e.id));
      expect(engine.status.get().waiting).toBe(0);

      expect(await engineFor(w, b).syncNow()).toBe('done');
      const server = project(w.server.log, w.groupId);
      for (const d of [a, b]) {
        expect(await log(d.db, w.groupId)).toEqual(w.server.log);
      }
      expect(await loadState(w.groupId, b.db)).toEqual(server);
      expect(sumOf(server)).toBe(0);
    },
    60_000,
  );

  it(
    'a link rotation in the middle of the push: Held, the rest is kept and sent after the new link',
    async () => {
      const { events, bad } = await fillOutbox();
      const engine = engineFor(w, a);
      // The token changes after the first push request reaches the server.
      const inner = w.server.fetch;
      let pushes = 0;
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await inner(input, init);
        if ((init?.method ?? 'GET') === 'POST' && ++pushes === 1) w.server.token = 'C'.repeat(22);
        return res;
      });
      expect(await engine.syncNow()).toBe('link-invalid');
      expect(engine.status.get()).toMatchObject({ linkInvalid: true });
      const held = await outbox(a.db);
      expect(held).toHaveLength(OUTBOX_SIZE);
      // The first batch is stored; the rest waits. Nothing is lost.
      expect(held.filter((r) => r.state === 'confirmed')).toHaveLength(MAX_PUSH_EVENTS);
      expect(held.filter((r) => r.state === 'pending')).toHaveLength(
        OUTBOX_SIZE - MAX_PUSH_EVENTS,
      );

      // The member pastes the new link: a new token on the group row, a new engine run.
      await a.db.groups.update(w.groupId, { token: w.server.token });
      const again = engineFor(w, a);
      expect(await again.syncNow()).toBe('done');
      const good = events.filter((e) => !bad.includes(e));
      const ids = w.server.log.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.slice(-good.length)).toEqual(good.map((e) => e.id));
      expect((await outbox(a.db)).map((r) => r.state)).toEqual(['rejected', 'rejected']);
      expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    },
    60_000,
  );

  it('duplicate delivery and clock skew: the same events stored once, the clock notice once', async () => {
    const e1 = settle(a, { amount: 10 });
    const e2 = settle(a, { amount: 20 });
    await queue(a.db, e1);
    await queue(a.db, e2);
    // Another tab of the same device, or a replayed request, already delivered them.
    w.server.pushDirect([e1, e2]);
    w.server.clockAhead = true;
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    expect(w.server.log.filter((e) => e.id === e1.id || e.id === e2.id)).toHaveLength(2);
    expect(await outbox(a.db)).toEqual([]);
    // Duplicates report the stored answer; the fake server only flags new inserts.
    const e3 = settle(a, { amount: 30 });
    await queue(a.db, e3);
    expect(await engine.syncNow()).toBe('done');
    expect(engine.status.get().clockAhead).toBe(true);
    await engine.dismissClockNotice();
    expect(engine.status.get().clockAhead).toBe(false);
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
  });
});
