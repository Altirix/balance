import 'fake-indexeddb/auto';
import { Dexie, type IndexableType } from 'dexie';
import { isUuidV7 } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getDeviceId,
  getGroupToken,
  getSelectedMember,
  saveGroupToken,
  setSelectedMember,
} from '../src/db/identity';
import { BalanceDb, DB_VERSION } from '../src/db/schema';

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
        'categories',
        'conflicts',
        'events',
        'expenses',
        'groups',
        'members',
        'meta',
        'outbox',
        'presets',
        'rates',
        'recurring',
        'settlements',
      ].sort(),
    );
  });

  it('round-trips a record in every store', async () => {
    const proj = { group_id: GROUP, data: { x: 1 } };
    const rows: [string, Record<string, unknown>, IndexableType][] = [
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
      ['members', { id: 'm1', ...proj }, 'm1'],
      ['expenses', { id: 'x1', ...proj, expense_date: '2026-01-02', category_id: 'c1' }, 'x1'],
      ['settlements', { id: 's1', ...proj, settled_date: '2026-01-03' }, 's1'],
      ['presets', { id: 'p1', ...proj }, 'p1'],
      ['recurring', { id: 'r1', ...proj }, 'r1'],
      ['categories', { id: 'c1', ...proj }, 'c1'],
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
        'rates',
        { date: '2026-01-02', base: 'GBP', quote: 'EUR', rate: '1.1700' },
        ['2026-01-02', 'GBP', 'EUR'],
      ],
      ['conflicts', { event_id: 'e1', group_id: GROUP, seen: 0, data: null }, 'e1'],
    ];
    expect(rows).toHaveLength(db.tables.length);
    for (const [store, row, key] of rows) {
      const table = db.table(store);
      await table.put(row);
      const back = (await table.get(key)) as Record<string, unknown>;
      expect(back, store).toBeDefined();
      for (const [k, v] of Object.entries(row)) {
        if (!(v instanceof Blob)) expect(back[k], `${store}.${k}`).toEqual(v);
      }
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

  it('keeps the token and selected member per group', async () => {
    expect(await getGroupToken(GROUP, db)).toBeUndefined();
    await saveGroupToken(GROUP, 'tok-1', db);
    expect(await getGroupToken(GROUP, db)).toBe('tok-1');
    expect(await getSelectedMember(GROUP, db)).toBeNull();

    await setSelectedMember(GROUP, 'm1', db);
    await saveGroupToken(GROUP, 'tok-2', db);
    expect(await getSelectedMember(GROUP, db)).toBe('m1');
    expect(await getGroupToken(GROUP, db)).toBe('tok-2');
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
