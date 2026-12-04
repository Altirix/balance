import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { project } from '@balance/core';
import { MAX_PUSH_EVENTS, type ClientEvent } from '@balance/schema';
import {
  appendEvents,
  MAX_READ_LIMIT,
  readEvents,
  rowToStoredEvent,
  SERVER_CALLER,
} from '../../src/db/event-store';
import { createFoldingStateLoader, type FoldReport } from '../../src/sync/state-loader';
import { CREATOR, expenseEvent, openTestDb, seedGroup, type TestDb } from '../db/helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await t.client.close();
});

const expense = (groupId: string): ClientEvent =>
  expenseEvent(groupId, 'expense.created', { payers: [[CREATOR, 100]], shares: [[CREATOR, 100]] });

/** Seeds a group and appends `count` expenses in full pushes, through a loader of its own. */
async function bigGroup(count: number): Promise<string> {
  const loader = createFoldingStateLoader();
  const groupId = await seedGroup(t.db, loader);
  for (let done = 0; done < count; done += MAX_PUSH_EVENTS) {
    const batch = Array.from({ length: Math.min(MAX_PUSH_EVENTS, count - done) }, () =>
      expense(groupId),
    );
    const out = await appendEvents(t.db, groupId, batch, { loader, caller: SERVER_CALLER });
    expect(out.accepted).toBe(true);
  }
  return groupId;
}

async function fullLog(groupId: string) {
  const out = [];
  for (let after = 0, more = true; more;) {
    const page = await readEvents(t.db, groupId, after, MAX_READ_LIMIT);
    out.push(...page.events.map(rowToStoredEvent));
    after = page.next;
    more = page.hasMore;
  }
  return out;
}

/** Loads a group's state in its own transaction, as a push does. */
async function load(loader: ReturnType<typeof createFoldingStateLoader>, groupId: string) {
  const page = await readEvents(t.db, groupId, 0, 1);
  return t.db.transaction((tx) => loader.load(tx, groupId, page.headSeq));
}

describe('state loader cache (security review F2)', () => {
  it('folds a large group once, then advances it by each push without refolding', async () => {
    const groupId = await bigGroup(2_000);
    const folds: FoldReport[] = [];
    // A fresh loader, as after an API restart.
    const loader = createFoldingStateLoader({ onFold: (r) => folds.push(r) });
    for (let i = 0; i < 300; i++) {
      const out = await appendEvents(t.db, groupId, [expense(groupId)], {
        loader,
        caller: SERVER_CALLER,
      });
      expect(out.accepted).toBe(true);
    }
    // Only the first push folded the stored log; the other 299 used the cached state.
    expect(folds).toEqual([{ groupId, fromSeq: 0, toSeq: 2_002 }]);
    const log = await fullLog(groupId);
    expect(log).toHaveLength(2_302);
    const loaded = await load(loader, groupId);
    expect(folds).toHaveLength(1);
    expect(loaded.state).toEqual(project(log, groupId));
  }, 60_000);

  it('folds only the events after a cached state that another instance appended to', async () => {
    const groupId = await bigGroup(50);
    const folds: FoldReport[] = [];
    const loader = createFoldingStateLoader({ onFold: (r) => folds.push(r) });
    await load(loader, groupId);
    // Another API instance (its own loader) appends 3 events.
    await appendEvents(t.db, groupId, [expense(groupId), expense(groupId), expense(groupId)], {
      loader: createFoldingStateLoader(),
      caller: SERVER_CALLER,
    });
    const loaded = await load(loader, groupId);
    expect(folds).toEqual([
      { groupId, fromSeq: 0, toSeq: 52 },
      { groupId, fromSeq: 52, toSeq: 55 },
    ]);
    expect(loaded.state).toEqual(project(await fullLog(groupId), groupId));
  });

  it('never reuses a state ahead of the stored head (a transaction that did not commit)', async () => {
    const groupId = await bigGroup(10);
    const folds: FoldReport[] = [];
    const loader = createFoldingStateLoader({ onFold: (r) => folds.push(r) });
    const loaded = await load(loader, groupId);
    const ahead = project([...(await fullLog(groupId))], groupId);
    loader.remember(groupId, { state: { ...ahead, lastSeq: 99 }, headEventId: 'x' });
    expect((await load(loader, groupId)).state).toEqual(loaded.state);
    expect(folds.map((f) => f.fromSeq)).toEqual([0, 0]);
  });

  it('folds in pages and gives the same state as one fold', async () => {
    const groupId = await bigGroup(120);
    const loader = createFoldingStateLoader({ pageEvents: 7 });
    expect((await load(loader, groupId)).state).toEqual(project(await fullLog(groupId), groupId));
  });

  it('evicts the least recently used group past the group cap', async () => {
    const [a, b, c] = [await bigGroup(5), await bigGroup(5), await bigGroup(5)];
    const folds: string[] = [];
    const loader = createFoldingStateLoader({
      maxGroups: 2,
      onFold: (r) => folds.push(r.groupId),
    });
    await load(loader, a!);
    await load(loader, b!);
    await load(loader, a!); // a is now the most recent
    await load(loader, c!); // evicts b
    await load(loader, a!);
    await load(loader, b!);
    expect(folds).toEqual([a, b, c, b]);
  });

  it('evicts by approximate bytes but keeps the newest entry even when it is over the cap', async () => {
    const [a, b] = [await bigGroup(20), await bigGroup(20)];
    const folds: string[] = [];
    const loader = createFoldingStateLoader({ maxBytes: 1, onFold: (r) => folds.push(r.groupId) });
    await load(loader, a!);
    await load(loader, a!); // kept alone although above 1 byte
    await load(loader, b!); // evicts a
    await load(loader, b!);
    await load(loader, a!);
    expect(folds).toEqual([a, b, a]);
  });
});
