import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { StoredEvent } from '@balance/schema';
import {
  appendEvents,
  GroupNotFoundError,
  MAX_READ_LIMIT,
  purgeGroup,
  readEvents,
  toStoredEventJson,
} from '../../src/db/event-store';
import { hashGroupToken, newGroupToken } from '../../src/db/group-token';
import { events, groups } from '../../src/db/schema/index';
import { groupUpdated, memberAdded, openTestDb, seedGroup, type TestDb } from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await t.client.close();
});

/** Awaits a failing query and returns the database message. Drizzle puts it on `cause`. */
async function dbError(op: PromiseLike<unknown>): Promise<string> {
  const err = await Promise.resolve(op).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  const cause = (err as Error).cause;
  return cause instanceof Error ? cause.message : String(cause);
}

async function seqs(groupId: string): Promise<number[]> {
  const rows = await t.db
    .select({ seq: events.seq })
    .from(events)
    .where(eq(events.groupId, groupId))
    .orderBy(events.seq);
  return rows.map((r) => r.seq);
}

async function headSeq(groupId: string): Promise<number | undefined> {
  const [g] = await t.db.select().from(groups).where(eq(groups.id, groupId));
  return g?.headSeq;
}

describe('migrations', () => {
  it('apply cleanly on an empty database and create the tables and triggers', async () => {
    const tables = await t.client.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public' order by 1`,
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(['devices', 'events', 'groups']);
    const triggers = await t.client.query<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'events'::regclass and not tgisinternal order by 1`,
    );
    expect(triggers.rows.map((r) => r.tgname)).toEqual([
      'events_immutable_row',
      'events_immutable_truncate',
    ]);
  });

  it('store only a 32-byte token hash, unique across groups', async () => {
    const token = newGroupToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(16);
    expect(hashGroupToken(token)).toEqual(hashGroupToken(token));
    const id = await seedGroup(t.db);
    const [g] = await t.db.select().from(groups).where(eq(groups.id, id));
    expect(g?.tokenHash).toHaveLength(32);
    const other = await seedGroup(t.db);
    const message = await dbError(
      t.db.update(groups).set({ tokenHash: g!.tokenHash }).where(eq(groups.id, other)),
    );
    expect(message).toMatch(/groups_token_hash_key/);
  });
});

describe('appendEvents', () => {
  it('assigns gapless seq 1..n per group, independently across two groups', async () => {
    const a = await seedGroup(t.db);
    const b = await seedGroup(t.db);
    const ra = await appendEvents(t.db, a, [memberAdded(a, 'Ana'), memberAdded(a, 'Ben')]);
    const rb = await appendEvents(t.db, b, [memberAdded(b, 'Cy')]);
    await appendEvents(t.db, a, [memberAdded(a, 'Dee')]);
    expect(ra.map((r) => [r.status, r.seq])).toEqual([
      ['inserted', 2],
      ['inserted', 3],
    ]);
    expect(rb.map((r) => r.seq)).toEqual([2]);
    expect(await seqs(a)).toEqual([1, 2, 3, 4]);
    expect(await seqs(b)).toEqual([1, 2]);
    expect(await headSeq(a)).toBe(4);
    expect(await headSeq(b)).toBe(2);
    expect(ra[0]?.event?.serverTs).toBeInstanceOf(Date);
    expect(ra[0]?.event?.entityVersion).toBe(1);
  });

  it('is idempotent: a re-pushed batch returns the stored rows and uses no new seq', async () => {
    const g = await seedGroup(t.db);
    const batch = [memberAdded(g, 'Ana'), groupUpdated(g, 1)];
    const first = await appendEvents(t.db, g, batch);
    const again = await appendEvents(t.db, g, batch);
    expect(again.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(again.map((r) => r.seq)).toEqual(first.map((r) => r.seq));
    expect(again.map((r) => r.event)).toEqual(first.map((r) => r.event));
    expect(await seqs(g)).toEqual([1, 2, 3]);
    const mixed = await appendEvents(t.db, g, [batch[0]!, memberAdded(g, 'Ben')]);
    expect(mixed.map((r) => [r.status, r.seq])).toEqual([
      ['duplicate', 2],
      ['inserted', 4],
    ]);
  });

  it('rejects a reused event ID with other content (I03) and a foreign group_id', async () => {
    const g = await seedGroup(t.db);
    const other = await seedGroup(t.db);
    const e = groupUpdated(g, 1, 'One');
    await appendEvents(t.db, g, [e]);
    const reused = { ...e, payload: { name: 'Two', time_zone: 'Europe/Berlin' } } as typeof e;
    const [r1] = await appendEvents(t.db, g, [reused]);
    expect(r1).toMatchObject({ status: 'id_reuse', seq: null, event: null });
    const [r2] = await appendEvents(t.db, other, [e]);
    expect(r2?.status).toBe('id_reuse');
    const [r3] = await appendEvents(t.db, other, [groupUpdated(g, 1)]);
    expect(r3?.status).toBe('invalid');
    expect(await seqs(g)).toEqual([1, 2]);
    expect(await seqs(other)).toEqual([1]);
  });

  it('sets the conflict flag when base_version is stale and keeps both events (D07)', async () => {
    const g = await seedGroup(t.db);
    const [ra] = await appendEvents(t.db, g, [groupUpdated(g, 1, 'From A')]);
    const [rb] = await appendEvents(t.db, g, [groupUpdated(g, 1, 'From B')]);
    expect(ra).toMatchObject({ seq: 2, conflict: false });
    expect(ra?.event?.entityVersion).toBe(2);
    expect(rb).toMatchObject({ seq: 3, conflict: true });
    expect(rb?.event?.entityVersion).toBe(3);
    const page = await readEvents(t.db, g, 1, 10);
    expect(page.events.map((e) => e.payload.name)).toEqual(['From A', 'From B']);
    const [rc] = await appendEvents(t.db, g, [groupUpdated(g, 3, 'Fresh')]);
    expect(rc).toMatchObject({ seq: 4, conflict: false });
  });

  it('serialises concurrent appends into gapless unique seq', async () => {
    const g = await seedGroup(t.db);
    const other = await seedGroup(t.db);
    const batches = Array.from({ length: 8 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) => memberAdded(g, `M${i}-${j}`)),
    );
    const all = await Promise.all([
      ...batches.map((b) => appendEvents(t.db, g, b)),
      appendEvents(t.db, other, [memberAdded(other, 'X')]),
      appendEvents(t.db, g, batches[0]!),
    ]);
    const assigned = all.slice(0, 8).flat();
    const retried = all[9] ?? [];
    // The retry of batch 0 runs in any order: it inserts it or sees it as duplicate, never both.
    const inserted = [...assigned, ...retried].filter((r) => r.status === 'inserted');
    expect(inserted).toHaveLength(40);
    expect(new Set(inserted.map((r) => r.seq)).size).toBe(40);
    expect(retried.map((r) => r.seq)).toEqual(all[0]?.map((r) => r.seq));
    expect(await seqs(g)).toEqual(Array.from({ length: 41 }, (_, i) => i + 1));
    expect(await headSeq(g)).toBe(41);
    expect(await seqs(other)).toEqual([1, 2]);
  });

  it('throws for an unknown group', async () => {
    const g = await seedGroup(t.db);
    await purgeGroup(t.db, g);
    await expect(appendEvents(t.db, g, [groupUpdated(g, 1)])).rejects.toThrow(GroupNotFoundError);
  });
});

describe('immutability (D04, D05, I01)', () => {
  it('rejects UPDATE, DELETE and TRUNCATE on events', async () => {
    const g = await seedGroup(t.db);
    const immutable = /events are immutable/;
    expect(
      await dbError(t.db.update(events).set({ conflict: true }).where(eq(events.groupId, g))),
    ).toMatch(immutable);
    expect(await dbError(t.db.delete(events).where(eq(events.groupId, g)))).toMatch(immutable);
    expect(await dbError(t.db.execute(sql`truncate events`))).toMatch(immutable);
    expect(await dbError(t.db.delete(groups).where(eq(groups.id, g)))).toMatch(immutable);
    expect(await seqs(g)).toEqual([1]);
  });

  it('allows only the group purge (D27) to remove a group with its events', async () => {
    const g = await seedGroup(t.db);
    const keep = await seedGroup(t.db);
    expect(await purgeGroup(t.db, g)).toBe(true);
    expect(await seqs(g)).toEqual([]);
    expect(await seqs(keep)).toEqual([1]);
    expect(await dbError(t.db.delete(events).where(eq(events.groupId, keep)))).toMatch(
      /events are immutable/,
    );
  });
});

describe('readEvents', () => {
  it('pages by cursor in seq order with next and hasMore', async () => {
    const g = await seedGroup(t.db);
    await appendEvents(
      t.db,
      g,
      Array.from({ length: 6 }, (_, i) => memberAdded(g, `M${i}`)),
    );
    const p1 = await readEvents(t.db, g, 0, 3);
    expect(p1.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(p1).toMatchObject({ next: 3, hasMore: true });
    const p2 = await readEvents(t.db, g, p1.next, 3);
    expect(p2.events.map((e) => e.seq)).toEqual([4, 5, 6]);
    expect(p2).toMatchObject({ next: 6, hasMore: true });
    const p3 = await readEvents(t.db, g, p2.next, 3);
    expect(p3.events.map((e) => e.seq)).toEqual([7]);
    expect(p3).toMatchObject({ next: 7, hasMore: false });
    expect(await readEvents(t.db, g, p3.next, 3)).toEqual({ events: [], next: 7, hasMore: false });
    const all = await readEvents(t.db, g, 0, 10_000);
    expect(all.events).toHaveLength(7);
    expect(all.hasMore).toBe(false);
    expect(MAX_READ_LIMIT).toBe(500);
  });

  it('returns rows that map to a valid StoredEvent', async () => {
    const g = await seedGroup(t.db);
    const page = await readEvents(t.db, g, 0, 10);
    const wire = page.events.map(toStoredEventJson);
    for (const e of wire) expect(() => StoredEvent.parse(e)).not.toThrow();
    expect(wire[0]).toMatchObject({ seq: 1, type: 'group.created', entity_version: 1 });
  });
});
