import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { budgetEntityId, project } from '@balance/core';
import { ClientEvent, MAX_PULL_LIMIT, newId, StoredEvent } from '@balance/schema';
import {
  appendEvents,
  createGroupWithEvents,
  readEvents,
  toStoredEventJson,
  SERVER_CALLER,
} from '../../src/db/event-store';
import { rowToStoredEvent } from '../../src/db/stored-event';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { Refusal } from '../../src/http/errors';
import { events, groups } from '../../src/db/schema/index';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import {
  CREATOR,
  expenseEvent,
  groupCreated,
  groupUpdated,
  memberAdded,
  openTestDb,
  seedGroup,
  type TestDb,
  purgeGroup,
} from './helpers';

let t: TestDb;
let loader: GroupStateLoader;

beforeEach(async () => {
  t = await openTestDb();
  loader = createFoldingStateLoader();
});

const append = (groupId: string, batch: readonly ClientEvent[]) =>
  appendEvents(t.db, groupId, batch, { loader, caller: SERVER_CALLER });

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
    expect(tables.rows.map((r) => r.table_name)).toEqual([
      'account_challenges',
      'account_device_codes',
      'account_passkeys',
      'account_sessions',
      'account_sso_flows',
      'account_sso_links',
      'accounts',
      'attachment_objects',
      'deleted_groups',
      'demo_group',
      'devices',
      'events',
      'fx_rates',
      'group_admins',
      'group_security_log',
      'groups',
      'member_claims',
      'member_links',
      'member_reset_votes',
      'member_resets',
      'pin_grants',
      'push_keys',
      'push_subscriptions',
      'recurring_bills',
      'recurring_occurrences',
    ]);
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
  it('R2: a client caller is checked under the row lock; the server caller needs no credential', async () => {
    const g = await seedGroup(t.db, loader);
    const [row] = await t.db.select().from(groups).where(eq(groups.id, g));
    if (row === undefined) throw new Error('no group');
    const client = (tokenHash: Uint8Array) => ({
      loader,
      caller: { kind: 'client' as const, credentials: { tokenHash, grantHash: null } },
    });
    await expect(
      appendEvents(t.db, g, [memberAdded(g, 'Ben')], client(hashGroupToken(newGroupToken()))),
    ).rejects.toEqual(new Refusal('unauthorized'));
    expect(await seqs(g)).toEqual([1, 2]);
    expect(
      (await appendEvents(t.db, g, [memberAdded(g, 'Ben')], client(row.tokenHash))).accepted,
    ).toBe(true);
    expect((await append(g, [memberAdded(g, 'Cy')])).accepted).toBe(true);
    // A group with a PIN needs a stored grant from a client caller.
    await t.db.update(groups).set({ pinHash: 'scrypt$x' }).where(eq(groups.id, g));
    await expect(
      appendEvents(t.db, g, [memberAdded(g, 'Dee')], client(row.tokenHash)),
    ).rejects.toEqual(new Refusal('pin_required'));
    expect((await append(g, [memberAdded(g, 'Dee')])).accepted).toBe(true);
  });

  it('assigns gapless seq per group, independently across two groups', async () => {
    const a = await seedGroup(t.db, loader);
    const b = await seedGroup(t.db, loader);
    const ra = await append(a, [memberAdded(a, 'Ben'), memberAdded(a, 'Cy')]);
    const rb = await append(b, [memberAdded(b, 'Dee')]);
    await append(a, [memberAdded(a, 'Eve')]);
    expect(ra.accepted).toBe(true);
    expect(ra.results.map((r) => [r.status, r.seq])).toEqual([
      ['inserted', 3],
      ['inserted', 4],
    ]);
    expect(ra.headSeq).toBe(4);
    expect(rb.results.map((r) => r.seq)).toEqual([3]);
    expect(await seqs(a)).toEqual([1, 2, 3, 4, 5]);
    expect(await seqs(b)).toEqual([1, 2, 3]);
    expect(await headSeq(a)).toBe(5);
    expect(ra.results[0]?.event?.serverTs).toBeInstanceOf(Date);
    expect(ra.results[0]?.event?.entityVersion).toBe(1);
  });

  it('is idempotent: a re-pushed batch returns the stored rows and uses no new seq', async () => {
    const g = await seedGroup(t.db, loader);
    const batch = [memberAdded(g, 'Ben'), groupUpdated(g, 1)];
    const first = await append(g, batch);
    const again = await append(g, batch);
    expect(again.results.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(again.results.map((r) => r.seq)).toEqual(first.results.map((r) => r.seq));
    expect(again.results.map((r) => r.event)).toEqual(first.results.map((r) => r.event));
    expect(await seqs(g)).toEqual([1, 2, 3, 4]);
    const mixed = await append(g, [batch[0]!, memberAdded(g, 'Cy')]);
    expect(mixed.results.map((r) => [r.status, r.seq])).toEqual([
      ['duplicate', 3],
      ['inserted', 5],
    ]);
  });

  it('treats a repeated ID inside one push as a duplicate of its first copy', async () => {
    const g = await seedGroup(t.db, loader);
    const e = memberAdded(g, 'Ben');
    const out = await append(g, [e, e]);
    expect(out.results.map((r) => [r.status, r.seq])).toEqual([
      ['inserted', 3],
      ['duplicate', 3],
    ]);
    expect(await seqs(g)).toEqual([1, 2, 3]);
  });

  it('rejects a reused event ID with other content (I03) and a foreign group_id', async () => {
    const g = await seedGroup(t.db, loader);
    const other = await seedGroup(t.db, loader);
    const e = groupUpdated(g, 1, 'One');
    await append(g, [e]);
    const reused = { ...e, payload: { name: 'Two', time_zone: 'Europe/Berlin' } } as typeof e;
    const r1 = await append(g, [reused]);
    expect(r1.accepted).toBe(false);
    expect(r1.results[0]).toMatchObject({ status: 'id_reuse', code: 'ID_REUSE', seq: null });
    const r2 = await append(other, [e]);
    expect(r2.results[0]?.status).toBe('id_reuse');
    const r3 = await append(other, [groupUpdated(g, 1)]);
    expect(r3.results[0]).toMatchObject({ status: 'invalid', code: 'WRONG_GROUP' });
    expect(await seqs(g)).toEqual([1, 2, 3]);
    expect(await seqs(other)).toEqual([1, 2]);
  });

  it('sets the conflict flag when base_version is stale and keeps both events (D07)', async () => {
    const g = await seedGroup(t.db, loader);
    const ra = await append(g, [groupUpdated(g, 1, 'From A')]);
    const rb = await append(g, [groupUpdated(g, 1, 'From B')]);
    expect(ra.results[0]).toMatchObject({ seq: 3, conflict: false });
    expect(ra.results[0]?.event?.entityVersion).toBe(2);
    expect(rb.results[0]).toMatchObject({ seq: 4, conflict: true });
    expect(rb.results[0]?.event?.entityVersion).toBe(3);
    const page = await readEvents(t.db, g, 2, 10);
    expect(page.events.map((e) => e.payload.name)).toEqual(['From A', 'From B']);
    const rc = await append(g, [groupUpdated(g, 3, 'Fresh')]);
    expect(rc.results[0]).toMatchObject({ seq: 5, conflict: false });
  });

  it('stores budget events: two first sets of one scope, then a clear (F15-A4, D07)', async () => {
    const g = await seedGroup(t.db, loader);
    const id = budgetEntityId(g, null);
    const budget = (baseVersion: number, type: 'budget.set' | 'budget.cleared', amount = 0) =>
      ClientEvent.parse({
        id: newId(),
        group_id: g,
        entity_id: id,
        base_version: baseVersion,
        author_kind: 'member',
        author_member_id: CREATOR,
        device_id: 'device-test-1',
        batch_id: null,
        client_ts: '2026-01-01T10:00:00.000Z',
        schema_version: 1,
        type,
        entity_type: 'budget',
        payload: type === 'budget.set' ? { category_id: null, amount } : {},
      });
    const first = await append(g, [budget(0, 'budget.set', 50_000)]);
    const second = await append(g, [budget(0, 'budget.set', 60_000)]);
    expect(first.results[0]).toMatchObject({ seq: 3, conflict: false });
    expect(second.results[0]).toMatchObject({ seq: 4, conflict: true });
    expect(second.results[0]?.event?.entityVersion).toBe(2);
    const cleared = await append(g, [budget(2, 'budget.cleared')]);
    expect(cleared.accepted).toBe(true);
    const page = await readEvents(t.db, g, 0, 10);
    const state = project(page.events.map((e) => StoredEvent.parse(toStoredEventJson(e))));
    expect(state.budgets[id]).toMatchObject({
      version: 3,
      cleared: true,
      data: { amount: 60_000 },
    });
  });

  it('rejects the whole push when one event fails, with a code for each event', async () => {
    const g = await seedGroup(t.db, loader);
    const ben = newId();
    const out = await append(g, [
      memberAdded(g, 'Ben', ben),
      expenseEvent(g, 'expense.created', {
        payers: [[CREATOR, 100]],
        shares: [
          [CREATOR, 50],
          [ben, 40],
        ],
      }),
      groupUpdated(g, 1),
    ]);
    expect(out.accepted).toBe(false);
    expect(out.headSeq).toBe(2);
    expect(out.results.map((r) => [r.status, r.code, r.seq])).toEqual([
      ['aborted', 'ABORTED', null],
      ['invalid', 'INVARIANT_VIOLATION', null],
      ['aborted', 'ABORTED', null],
    ]);
    expect(out.results[1]?.reason).toMatch(/I04/);
    expect(await seqs(g)).toEqual([1, 2]);
    expect(await headSeq(g)).toBe(2);
  });

  it('rejects unknown entities, unknown members, and authors outside the group', async () => {
    const g = await seedGroup(t.db, loader);
    const stranger = newId();
    const cases: [ClientEvent, string][] = [
      [
        expenseEvent(g, 'expense.updated', {
          baseVersion: 1,
          payers: [[CREATOR, 10]],
          shares: [[CREATOR, 10]],
        }),
        'UNKNOWN_ENTITY',
      ],
      [
        expenseEvent(g, 'expense.created', { payers: [[CREATOR, 10]], shares: [[stranger, 10]] }),
        'UNKNOWN_REFERENCE',
      ],
      [memberAdded(g, 'Zed', newId(), stranger), 'AUTHOR_NOT_MEMBER'],
      [
        {
          ...groupUpdated(g, 1),
          author_kind: 'system',
          author_member_id: null,
          device_id: 'system',
        } as ClientEvent,
        'SYSTEM_AUTHOR',
      ],
    ];
    for (const [event, code] of cases) {
      const out = await append(g, [event]);
      expect(out.results[0]).toMatchObject({ status: 'invalid', code });
    }
    // A member may author the event that adds that member.
    const self = newId();
    const ok = await append(g, [memberAdded(g, 'Self', self, self)]);
    expect(ok.accepted).toBe(true);
    expect(await seqs(g)).toEqual([1, 2, 3]);
  });

  it('serialises concurrent appends into gapless unique seq', async () => {
    const g = await seedGroup(t.db, loader);
    const other = await seedGroup(t.db, loader);
    const batches = Array.from({ length: 8 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) => memberAdded(g, `M${i}-${j}`)),
    );
    const all = await Promise.all([
      ...batches.map((b) => append(g, b)),
      append(other, [memberAdded(other, 'X')]),
      append(g, batches[0]!),
    ]);
    const assigned = all.slice(0, 8).flatMap((o) => o.results);
    const retried = all[9]?.results ?? [];
    // The retry of batch 0 runs in any order: it inserts it or sees it as duplicate, never both.
    const inserted = [...assigned, ...retried].filter((r) => r.status === 'inserted');
    expect(inserted).toHaveLength(40);
    expect(new Set(inserted.map((r) => r.seq)).size).toBe(40);
    expect(retried.map((r) => r.seq)).toEqual(all[0]?.results.map((r) => r.seq));
    expect(await seqs(g)).toEqual(Array.from({ length: 42 }, (_, i) => i + 1));
    expect(await headSeq(g)).toBe(42);
    expect(await seqs(other)).toEqual([1, 2, 3]);
  });

  it('keeps the cached state equal to a fresh fold of the stored log', async () => {
    const g = await seedGroup(t.db, loader);
    await append(g, [memberAdded(g, 'Ben')]);
    await append(g, [groupUpdated(g, 1, 'A'), groupUpdated(g, 1, 'B')]);
    const cached = await t.db.transaction((tx) => loader.load(tx, g, 5));
    const fresh = await t.db.transaction((tx) => createFoldingStateLoader().load(tx, g, 5));
    expect(cached.state).toEqual(fresh.state);
    const page = await readEvents(t.db, g, 0, 100);
    expect(project(page.events.map(rowToStoredEvent), g)).toEqual(fresh.state);
  });

  it('does not reuse a cached state of a purged and re-created group', async () => {
    const g = await seedGroup(t.db, loader);
    expect((await append(g, [groupUpdated(g, 1)])).accepted).toBe(true);
    await purgeGroup(t.db, g);
    await expect(append(g, [groupUpdated(g, 2)])).rejects.toEqual(new Refusal('group_not_found'));
    // Same group ID and same head seq 3, but another creator: the cached state must not apply.
    const other = newId();
    await createGroupWithEvents(
      t.db,
      {
        tokenHash: hashGroupToken(newGroupToken()),
        event: groupCreated(g, other),
        followUp: [memberAdded(g, 'Olga', other, other), memberAdded(g, 'Pia', newId(), other)],
      },
      // Another API instance re-creates it, so this loader's cache still holds the old state.
      { loader: createFoldingStateLoader() },
    );
    const out = await append(g, [groupUpdated(g, 1)]);
    expect(out.results[0]).toMatchObject({ status: 'invalid', code: 'AUTHOR_NOT_MEMBER' });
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
    expect(await seqs(g)).toEqual([1, 2]);
  });

  it('allows only the group purge (D27) to remove a group with its events', async () => {
    const g = await seedGroup(t.db);
    const keep = await seedGroup(t.db);
    expect(await purgeGroup(t.db, g)).toBe(true);
    expect(await seqs(g)).toEqual([]);
    expect(await seqs(keep)).toEqual([1, 2]);
    expect(await dbError(t.db.delete(events).where(eq(events.groupId, keep)))).toMatch(
      /events are immutable/,
    );
  });
});

describe('readEvents', () => {
  it('pages by cursor in seq order with next, hasMore, and the head', async () => {
    const g = await seedGroup(t.db, loader);
    await append(
      g,
      Array.from({ length: 5 }, (_, i) => memberAdded(g, `M${i}`)),
    );
    const p1 = await readEvents(t.db, g, 0, 3);
    expect(p1.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(p1).toMatchObject({ next: 3, hasMore: true, headSeq: 7 });
    const p2 = await readEvents(t.db, g, p1.next, 3);
    expect(p2.events.map((e) => e.seq)).toEqual([4, 5, 6]);
    expect(p2).toMatchObject({ next: 6, hasMore: true });
    const p3 = await readEvents(t.db, g, p2.next, 3);
    expect(p3.events.map((e) => e.seq)).toEqual([7]);
    expect(p3).toMatchObject({ next: 7, hasMore: false });
    expect(await readEvents(t.db, g, p3.next, 3)).toEqual({
      events: [],
      next: 7,
      hasMore: false,
      headSeq: 7,
    });
    const all = await readEvents(t.db, g, 0, 10_000);
    expect(all.events).toHaveLength(7);
    expect(all.hasMore).toBe(false);
    expect(MAX_PULL_LIMIT).toBe(500);
  });

  it('returns rows that map to a valid StoredEvent', async () => {
    const g = await seedGroup(t.db);
    const page = await readEvents(t.db, g, 0, 10);
    const wire = page.events.map(toStoredEventJson);
    for (const e of wire) expect(() => StoredEvent.parse(e)).not.toThrow();
    expect(wire[0]).toMatchObject({ seq: 1, type: 'group.created', entity_version: 1 });
  });
});
