import { ACCOUNT_REQUIRED_CODE, newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

/** A payment written on this device as `author`. */
function payment(author: string, amount: number) {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author,
    device: a.deviceId,
    base: 0,
    from: author,
    to: w.chloe,
    amount,
  });
}

/** Another member's device stores an event on the server. */
function otherDeviceWrites() {
  const e = settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.chloe,
    device: 'device-c',
    base: 0,
    from: w.chloe,
    to: w.ana,
    amount: 300,
  });
  w.server.pushDirect([e]);
  return e;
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

describe('a failed push does not stop the pull (WD-2)', () => {
  it('still pulls when the server answers the push with an error', async () => {
    await queue(a.db, payment(w.ana, 100));
    const theirs = otherDeviceWrites();
    w.server.script = [{ status: 500 }];
    const engine = engineFor(w, a);

    expect(await engine.syncNow()).toBe('failed');

    expect((await log(a.db, w.groupId)).map((e) => e.id)).toContain(theirs.id);
    expect(engine.status.get().problem).toBe('server');
    expect((await outbox(a.db)).map((r) => r.state)).toEqual(['pending']);
  });

  it('does not pull when the push says the link is refused', async () => {
    await queue(a.db, payment(w.ana, 100));
    w.server.script = [{ status: 401, code: 'unauthorized' }];
    const engine = engineFor(w, a, { recover: async () => false });

    expect(await engine.syncNow()).toBe('link-invalid');
    expect(w.server.requests.filter((r) => r.kind === 'pull')).toEqual([]);
  });

  it('holds the events of a member linked to another account, and sends and pulls the rest', async () => {
    const mine = payment(w.ana, 100);
    const benOnThisDevice = payment(w.ben, 200);
    await queue(a.db, mine);
    await queue(a.db, benOnThisDevice);
    const theirs = otherDeviceWrites();
    // The server refuses any push with an event written as Ana: her member is linked to an
    // account this device is not signed in to (D52).
    const serve = w.server.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.method === 'POST' ? String(init.body) : '';
      if (body.includes(`"author_member_id":"${w.ana}"`)) {
        const error = { error: { code: ACCOUNT_REQUIRED_CODE, message: 'x' } };
        return new Response(JSON.stringify(error), { status: 403 });
      }
      return serve(input, init);
    });
    const engine = engineFor(w, a);

    expect(await engine.syncNow()).toBe('failed');

    const ids = (await log(a.db, w.groupId)).map((e) => e.id);
    expect(ids).toContain(theirs.id);
    expect(ids).toContain(benOnThisDevice.id);
    expect(ids).not.toContain(mine.id);
    const rows = await outbox(a.db);
    expect(rows.map((r) => [r.id, r.state])).toEqual([[mine.id, 'pending']]);
    expect(engine.status.get()).toMatchObject({ problem: 'account', error: true });
  });
});
