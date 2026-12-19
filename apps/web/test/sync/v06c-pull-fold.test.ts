import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadState, toStoredEvent } from '../../src/group/local';
import {
  engineFor,
  log,
  makeDevice,
  makeWorld,
  settlementEvent,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let a: Device;

/** A payment from `from` to Ana, written on another device. */
function payment(from: string) {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ben,
    device: 'device-b',
    base: 0,
    from,
    to: w.ana,
    amount: 100,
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

describe('a pulled event this build cannot fold (WD-1)', () => {
  it('is not stored: the events before it are, and the group still opens', async () => {
    const good = payment(w.ben);
    w.server.pushDirect([good]);
    // The server log holds an event this build's fold refuses (a payer it does not know), as
    // after a release that changed a rule. A later event follows it.
    const unknown = payment(newId());
    const later = payment(w.chloe);
    w.server.log.push(toStoredEvent(unknown, w.server.log.length + 1));
    w.server.log.push(toStoredEvent(later, w.server.log.length + 1));
    const engine = engineFor(w, a);

    expect(await engine.syncNow()).toBe('failed');

    const ids = (await log(a.db, w.groupId)).map((e) => e.id);
    expect(ids.at(-1)).toBe(good.id);
    expect(ids).not.toContain(unknown.id);
    expect((await a.db.groups.get(w.groupId))?.cursor_seq).toBe(w.server.log.length - 2);
    expect(engine.status.get()).toMatchObject({ problem: 'mismatch', error: true });
    const state = await loadState(w.groupId, a.db);
    expect(state.settlements[good.entity_id]).toBeDefined();
  });
});
