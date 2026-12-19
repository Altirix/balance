import 'fake-indexeddb/auto';
// Dexie made the databases of earlier app versions; the old-version tests build them with it.
import { Dexie } from 'dexie';
import { isUuidV7 } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDeviceId, setSelectedMember } from '../src/db/identity';
import { BalanceDb, DB_VERSION } from '../src/db/schema';
import { groupRange } from '../src/group/local';

let name: string;
let n = 0;
let db: BalanceDb;

beforeEach(() => {
  name = `balance-test-${n++}`;
  db = new BalanceDb(name);
});

afterEach(async () => {
  db.close();
  await BalanceDb.delete(name);
});

const GROUP = '019a0000-0000-7000-8000-000000000001';

describe('schema', () => {
  it('opens at the declared version with all stores from the data model', async () => {
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(db.tables.map((t) => t.name).sort()).toEqual(
      [
        'attachments',
        'blobs',
        'conflicts',
        'events',
        'groups',
        'meta',
        'outbox',
        'fx_rates',
      ].sort(),
    );
  });

  it('round-trips a record in every store', async () => {
    const rows: [string, Record<string, unknown>, IDBValidKey][] = [
      [
        'groups',
        {
          group_id: GROUP,
          token: 't',
          name: 'Flat',
          base_currency: 'GBP',
          selected_member_id: null,
          cursor_seq: 0,
        },
        GROUP,
      ],
      ['meta', { key: 'k', value: 'v' }, 'k'],
      ['events', { id: 'e1', group_id: GROUP, seq: 1, entity_id: 'x', type: 'test' }, 'e1'],
      [
        'outbox',
        { id: 'o1', group_id: GROUP, local_order: 1, state: 'pending', error: null },
        'o1',
      ],
      [
        'attachments',
        { id: 'a1', group_id: GROUP, owner_id: 'x1', state: 'local', data: null },
        'a1',
      ],
      [
        'blobs',
        { attachment_id: 'a1', group_id: GROUP, state: 'queued', blob: new Blob(['hi']) },
        'a1',
      ],
      [
        'fx_rates',
        { date: '2026-01-02', quote: 'GBP', base: 'EUR', rate: '0.8571' },
        ['2026-01-02', 'GBP'],
      ],
      ['conflicts', { event_id: 'e1', group_id: GROUP, seen: 0, data: null }, 'e1'],
    ];
    expect(rows).toHaveLength(db.tables.length);
    for (const [store, row, key] of rows) {
      const table = db.table(store);
      await table.put(row);
      const back = (await table.get(key)) as Record<string, unknown>;
      expect(back, store).toBeDefined();
      // A Blob does not compare by value in this environment, so its fields are left out.
      const plain = Object.entries(row).filter(([, v]) => !(v instanceof Blob));
      const kept = plain.map(([k]) => [k, back[k]]);
      expect(Object.fromEntries(kept), store).toEqual(Object.fromEntries(plain));
    }
  });

  it('answers compound index queries', async () => {
    await db.events.bulkPut([
      { id: 'e1', group_id: GROUP, seq: 1, entity_id: 'x' },
      { id: 'e2', group_id: GROUP, seq: 2, entity_id: 'y' },
    ] as never);
    const found = await db.events.where('[group_id+seq]').between([GROUP, 2], [GROUP, 9]).toArray();
    expect(found.map((e) => e.id)).toEqual(['e2']);
  });
});

describe('identity', () => {
  it('device ID is a UUIDv7 and stays stable across reloads', async () => {
    const first = await getDeviceId(db);
    expect(isUuidV7(first)).toBe(true);
    expect(await getDeviceId(db)).toBe(first);

    db.close();
    const reopened = new BalanceDb(name);
    expect(await getDeviceId(reopened)).toBe(first);
    reopened.close();
  });

  it('concurrent first calls agree on one ID', async () => {
    const ids = await Promise.all([getDeviceId(db), getDeviceId(db), getDeviceId(db)]);
    expect(new Set(ids).size).toBe(1);
  });

  it('remembers the selected member of a known group only', async () => {
    await db.groups.put({
      group_id: GROUP,
      token: 'tok-1',
      name: '',
      base_currency: '',
      selected_member_id: null,
      cursor_seq: 0,
    });
    await setSelectedMember(GROUP, 'm1', db);
    expect((await db.groups.get(GROUP))?.selected_member_id).toBe('m1');
    await expect(setSelectedMember('missing', 'm1', db)).rejects.toThrow();
  });
});

describe('schema version 3 (review R6)', () => {
  it('gives old attachments and blobs the group of their expense, indexed', async () => {
    const OTHER = '019a0000-0000-7000-8000-000000000002';
    const v2 = new Dexie(name);
    v2.version(2).stores({
      expenses: 'id, [group_id+expense_date], category_id',
      attachments: 'id, owner_id, state',
      blobs: 'attachment_id, state',
    });
    await v2.table('expenses').bulkAdd([
      { id: 'x1', group_id: GROUP, expense_date: '2026-01-02', category_id: null, data: null },
      { id: 'x2', group_id: OTHER, expense_date: '2026-01-02', category_id: null, data: null },
    ]);
    await v2.table('attachments').bulkAdd([
      { id: 'a1', owner_id: 'x1', state: 'local', data: null },
      { id: 'a2', owner_id: 'x2', state: 'local', data: null },
      { id: 'a3', owner_id: 'gone', state: 'local', data: null },
    ]);
    await v2.table('blobs').bulkAdd([
      { attachment_id: 'a1', state: 'queued', blob: new Blob(['1']) },
      { attachment_id: 'a2', state: 'queued', blob: new Blob(['2']) },
    ]);
    v2.close();

    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.attachments.where('group_id').equals(GROUP).primaryKeys()).toEqual(['a1']);
    expect(await db.attachments.where('group_id').equals(OTHER).primaryKeys()).toEqual(['a2']);
    expect((await db.attachments.get('a3'))?.group_id).toBeUndefined();
    expect(await db.blobs.where('group_id').equals(GROUP).primaryKeys()).toEqual(['a1']);
    expect(await db.blobs.where('group_id').equals(OTHER).primaryKeys()).toEqual(['a2']);
  });
});

describe('schema version 5 (projection stores dropped)', () => {
  it('upgrades a version 4 database and keeps the rows of the stores that stay', async () => {
    const v4 = new Dexie(name);
    v4.version(4).stores({
      groups: 'group_id',
      meta: 'key',
      events: 'id, [group_id+seq], [group_id+entity_id]',
      outbox: 'id, [group_id+local_order], state',
      members: 'id, group_id',
      expenses: 'id, [group_id+expense_date], category_id',
      settlements: 'id, [group_id+settled_date]',
      presets: 'id, group_id',
      recurring: 'id, group_id',
      categories: 'id, group_id',
      attachments: 'id, owner_id, state, group_id',
      blobs: 'attachment_id, state, group_id',
      fx_rates: '[date+quote], date',
      conflicts: 'event_id, group_id, seen',
    });
    await v4.table('groups').put({
      group_id: GROUP,
      token: 'tok',
      name: 'Flat',
      base_currency: 'GBP',
      selected_member_id: 'm1',
      cursor_seq: 7,
    });
    await v4.table('meta').put({ key: 'k', value: 'v' });
    await v4.table('events').bulkPut([
      { id: 'e1', group_id: GROUP, seq: 1, entity_id: 'x' },
      { id: 'e2', group_id: GROUP, seq: 2, entity_id: 'y' },
    ]);
    await v4.table('outbox').put({
      id: 'o1',
      group_id: GROUP,
      local_order: 1,
      state: 'pending',
      error: null,
    });
    await v4.table('attachments').put({
      id: 'a1',
      group_id: GROUP,
      owner_id: 'x1',
      state: 'local',
      data: null,
    });
    await v4.table('blobs').put({
      attachment_id: 'a1',
      group_id: GROUP,
      state: 'queued',
      blob: new Blob(['hi']),
    });
    await v4.table('fx_rates').put({ date: '2026-01-02', quote: 'GBP', base: 'EUR', rate: '0.85' });
    await v4.table('conflicts').put({ event_id: 'e1', group_id: GROUP, seen: 0, data: null });
    await v4.table('members').put({ id: 'm1', group_id: GROUP, data: null });
    await v4.table('expenses').put({
      id: 'x1',
      group_id: GROUP,
      expense_date: '2026-01-02',
      category_id: null,
      data: null,
    });
    v4.close();

    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    for (const dropped of [
      'members',
      'expenses',
      'settlements',
      'presets',
      'recurring',
      'categories',
    ]) {
      expect(
        db.tables.map((t) => t.name),
        dropped,
      ).not.toContain(dropped);
    }
    expect((await db.groups.get(GROUP))?.cursor_seq).toBe(7);
    expect((await db.meta.get('k'))?.value).toBe('v');
    expect(
      await db.events
        .where('[group_id+seq]')
        .between(...groupRange(GROUP))
        .primaryKeys(),
    ).toEqual(['e1', 'e2']);
    expect(await db.outbox.get('o1')).toMatchObject({ state: 'pending' });
    expect((await db.attachments.get('a1'))?.owner_id).toBe('x1');
    expect(await db.blobs.get('a1')).toMatchObject({ state: 'queued' });
    expect(await db.fx_rates.get(['2026-01-02', 'GBP'])).toMatchObject({ rate: '0.85' });
    expect(await db.conflicts.get('e1')).toMatchObject({ seen: 0 });

    // The old stores are gone from the real database, not only hidden by the class.
    db.close();
    const raw = await new Dexie(name).open();
    expect(raw.tables.map((t) => t.name)).not.toContain('expenses');
    expect(raw.verno).toBe(DB_VERSION);
    raw.close();
  });
});
