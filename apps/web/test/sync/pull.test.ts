import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storePulledPage } from '../../src/sync/pull';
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

/** Events from another device, stored on the server directly. */
function remote(n: number) {
  const events = Array.from({ length: n }, (_, i) =>
    settlementEvent(w, {
      type: 'settlement.created',
      id: newId(),
      author: w.ben,
      device: 'device-b',
      base: 0,
      from: w.ben,
      to: w.ana,
      amount: 10 + i,
    }),
  );
  w.server.pushDirect(events);
  return events;
}

beforeEach(async () => {
  w = makeWorld();
  a = await makeDevice(w, w.ana, 'device-a');
  useServer(w.server);
});

afterEach(() => {
  vi.restoreAllMocks();
  stopEngines();
  vi.unstubAllGlobals();
  a.db.close();
});

describe('pull', () => {
  it('keeps the pulled events and reports a conflict review that fails', async () => {
    remote(2);
    const reported = vi.spyOn(globalThis, 'reportError').mockImplementation(() => undefined);
    // IndexedDB fails to read the conflict notices (the browser storage is the edge).
    const index = IDBObjectStore.prototype.index;
    vi.spyOn(IDBObjectStore.prototype, 'index').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['index']>
    ) {
      if (this.name === 'conflicts') throw new DOMException('The read failed.', 'UnknownError');
      return index.apply(this, args);
    });
    const engine = engineFor(w, a);

    const outcome = await engine.syncNow();

    expect(outcome).toBe('done');
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    expect(reported.mock.calls.map(([error]) => (error as Error).name)).toEqual(['UnknownError']);
  });

  it('follows has_more page by page and stores the cursor with each page', async () => {
    remote(7);
    const engine = engineFor(w, a, { pullLimit: 3 });
    expect(await engine.syncNow()).toBe('done');
    const pulls = w.server.requests.filter((r) => r.kind === 'pull');
    expect(pulls.map((r) => r.after)).toEqual([5, 8, 11]);
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    expect((await a.db.groups.get(w.groupId))?.cursor_seq).toBe(12);
  });

  it('a gap stops the pull, marks an error, and the next run pulls again from the last good seq', async () => {
    remote(4); // seq 6 to 9
    w.server.dropFromNextPull = 7;
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('failed');
    expect(engine.status.get()).toMatchObject({ problem: 'gap', error: true });
    expect((await log(a.db, w.groupId)).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await a.db.groups.get(w.groupId))?.cursor_seq).toBe(6);

    expect(await engine.syncNow()).toBe('done');
    expect(w.server.requests.filter((r) => r.kind === 'pull').map((r) => r.after)).toEqual([5, 6]);
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    expect(engine.status.get()).toMatchObject({ problem: null, error: false, failures: 0 });
  });

  it('interleaves own and remote events in server order, each event once', async () => {
    const own = settlementEvent(w, {
      type: 'settlement.created',
      id: newId(),
      author: w.ana,
      device: a.deviceId,
      base: 0,
      from: w.ana,
      to: w.chloe,
      amount: 99,
    });
    remote(2); // seq 6, 7
    await queue(a.db, own);
    const engine = engineFor(w, a);
    expect(await engine.syncNow()).toBe('done');
    const local = await log(a.db, w.groupId);
    expect(local).toEqual(w.server.log);
    expect(local.at(-1)?.id).toBe(own.id);
    expect(local.at(-1)?.seq).toBe(8);
    expect(await outbox(a.db)).toEqual([]);
  });

  it('a page whose cursor moved meanwhile is not stored', async () => {
    const [first] = w.server.log;
    const result = await storePulledPage(a.db, w.groupId, 0, first ? [first] : []);
    expect(result).toMatchObject({ stale: true, stored: 0 });
    expect(await log(a.db, w.groupId)).toHaveLength(5);
  });
});
