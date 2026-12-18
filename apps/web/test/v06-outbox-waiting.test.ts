import 'fake-indexeddb/auto';
// Dexie made the databases of earlier app versions; the old-version test builds one with it.
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BalanceDb, DB_VERSION, type OutboxRow } from '../src/db/schema';
import { countWaiting } from '../src/sync/waiting';

/*
 * The waiting count of a group comes from the `[group_id+state]` index of version 6 (0.6
 * performance): it must count the same rows as before, also in a database made by version 5.
 */

const GROUP = '019a0000-0000-7000-8000-000000000001';
const OTHER = '019a0000-0000-7000-8000-000000000002';

let name: string;
let db: BalanceDb;
let n = 0;

beforeEach(() => {
  name = `v06-outbox-waiting-${n++}`;
  db = new BalanceDb(name);
});
afterEach(async () => {
  db.close();
  await BalanceDb.delete(name);
});

function row(id: string, group: string, order: number, state: OutboxRow['state']) {
  return { id, group_id: group, local_order: order, state, error: null };
}

const ROWS = [
  row('p1', GROUP, 1, 'pending'),
  row('s1', GROUP, 2, 'sending'),
  row('e1', GROUP, 3, 'error'),
  row('c1', GROUP, 4, 'confirmed'),
  row('r1', GROUP, 5, 'rejected'),
  row('p2', OTHER, 1, 'pending'),
];

describe('countWaiting', () => {
  it('counts the pending, sending and version 1 error rows of the group only', async () => {
    await db.outbox.bulkPut(ROWS.map((r) => ({ ...r, event: {} }) as unknown as OutboxRow));

    expect(await countWaiting(GROUP, db)).toBe(3);
    expect(await countWaiting(OTHER, db)).toBe(1);
  });

  it('counts the rows of a version 5 database once it is upgraded', async () => {
    const v5 = new Dexie(name);
    v5.version(5).stores({
      groups: 'group_id',
      meta: 'key',
      events: 'id, [group_id+seq], [group_id+entity_id]',
      outbox: 'id, [group_id+local_order], state',
      attachments: 'id, owner_id, state, group_id',
      blobs: 'attachment_id, state, group_id',
      fx_rates: '[date+quote], date',
      conflicts: 'event_id, group_id, seen',
    });
    await v5.table('outbox').bulkPut(ROWS);
    v5.close();

    await db.open();

    expect(db.verno).toBe(DB_VERSION);
    expect(await countWaiting(GROUP, db)).toBe(3);
    expect(await db.outbox.count()).toBe(ROWS.length);
  });
});
