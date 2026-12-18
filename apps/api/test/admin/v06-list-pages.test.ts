import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { listGroups, type SortKey } from '../../src/admin/queries';
import { openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

/*
 * `groups list` reads pages after the sort key and ID of the last row (keyset) since 0.6, not
 * with an offset. Rows with the same sort value must still come once each, in ID order, across
 * page boundaries (a page is 200 rows).
 */

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

/** Inserts `count` groups; `storageBytes` is an SQL expression of the row number `i`. */
async function insertGroups(count: number, storageBytes: string): Promise<void> {
  await t.db.execute(sql`
    insert into groups (id, token_hash, name, base_currency, time_zone, storage_bytes, created_at,
      last_activity_at)
    select gen_random_uuid(), sha256(convert_to(i::text, 'UTF8')), 'Group ' || i, 'EUR', 'UTC',
      ${sql.raw(storageBytes)}, '2026-12-01T10:00:00Z',
      '2026-12-01T10:00:00Z'::timestamptz + (i % 3 || ' days')::interval
    from generate_series(1, ${count}) as i`);
}

async function list(sort: SortKey, limit: number | null = null) {
  const out: { id: string; event_bytes: number; last_activity_at: string }[] = [];
  const options = { sort, limit, inactiveDays: null, retention: PERMISSIVE_TEST_LIMITS.retention };
  for await (const g of listGroups(t.db, options)) out.push(g);
  return out;
}

describe('groups list pages (v0.6)', () => {
  it('lists every group once when all share the sort value', async () => {
    await insertGroups(450, '7');

    const rows = await list('size');

    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(450);
    expect(ids).toEqual([...ids].sort());
  });

  it('keeps the order of the sort value, then the ID, across pages', async () => {
    await insertGroups(450, '(i % 5)');

    const bySize = await list('size');
    const byActivity = await list('activity');

    expect(bySize.map((r) => r.event_bytes)).toEqual(
      [...bySize.map((r) => r.event_bytes)].sort((a, b) => b - a),
    );
    expect(new Set(bySize.map((r) => r.id)).size).toBe(450);
    const activity = byActivity.map((r) => `${r.last_activity_at}|${r.id}`);
    expect(activity).toEqual([...activity].sort());
  });

  it('stops at the limit across pages', async () => {
    await insertGroups(450, '1');

    const rows = await list('created', 205);

    expect(rows).toHaveLength(205);
    expect(new Set(rows.map((r) => r.id)).size).toBe(205);
  });
});
