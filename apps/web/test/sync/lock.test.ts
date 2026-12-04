import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BalanceDb } from '../../src/db/schema';
import { LOCK_LEASE_MS } from '../../src/sync/constants';
import { createGroupLock, LockLostError } from '../../src/sync/lock';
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

describe('one sync per group across tabs', () => {
  it('two engine instances on one database do not double-send', async () => {
    for (let i = 0; i < 5; i++) {
      await queue(
        a.db,
        settlementEvent(w, {
          type: 'settlement.created',
          id: newId(),
          author: w.ana,
          device: a.deviceId,
          base: 0,
          from: w.ana,
          to: w.ben,
          amount: i + 1,
        }),
      );
    }
    // A second tab: another connection to the same database.
    const tab2 = { ...a, db: new BalanceDb(a.name) };
    const one = engineFor(w, a);
    const two = engineFor(w, tab2);

    const results = await Promise.all([one.syncNow(), two.syncNow(), one.syncNow()]);
    expect(results).toContain('done');
    expect(new Set(w.server.pushedIds).size).toBe(w.server.pushedIds.length);
    expect(w.server.pushedIds).toHaveLength(5);
    // The busy one runs later and finds nothing to send.
    await two.syncNow();
    expect(w.server.pushedIds).toHaveLength(5);
    expect(await outbox(a.db)).toEqual([]);
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    tab2.db.close();
  });

  it('lease: busy while held, free after release, taken over after expiry, and lost on renew', async () => {
    let now = 1_000;
    const first = createGroupLock(a.db, w.groupId, { mode: 'lease', now: () => now });
    const second = createGroupLock(a.db, w.groupId, { mode: 'lease', now: () => now });

    const held = await first.run(async () => {
      expect(await second.run(async () => 'x')).toEqual({ acquired: false });
      return 'ran';
    });
    expect(held).toEqual({ acquired: true, value: 'ran' });
    expect(await second.run(async () => 'free')).toEqual({ acquired: true, value: 'free' });

    await expect(
      first.run(async (renew) => {
        now += LOCK_LEASE_MS + 1; // this holder stalled; its lease expired
        expect(await second.run(async () => 'taken')).toEqual({ acquired: true, value: 'taken' });
        await second.run(async () => {
          await renew(); // the old holder sees the new lease and stops
        });
      }),
    ).rejects.toBeInstanceOf(LockLostError);
  });
});
