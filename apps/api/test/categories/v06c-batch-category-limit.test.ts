import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { applyEvent, project, stampEvent, type ProjectionState } from '@balance/core';
import { ClientEvent, MAX_CUSTOM_CATEGORIES, newId, type StoredEvent } from '@balance/schema';
import type { Hono } from 'hono';
import { events, groups } from '../../src/db/schema/index';
import { CREATOR, DEVICE, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, oneMember, pull, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

/*
 * Fable review S5: categories created in an import batch did not count toward the custom category
 * limit. They count at the commit, where they apply. Stored logs that an older server let pass the
 * limit still fold.
 */

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS);
});

function ev(
  g: Group,
  entityId: string,
  type: string,
  payload: object,
  batchId: string | null = null,
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: batchId,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type,
    entity_type: type === 'import.committed' ? 'batch' : type.split('.')[0],
    payload,
  });
}

function category(g: Group, name: string, batchId: string | null = null): ClientEvent {
  return ev(g, newId(), 'category.created', { name, icon: 'tag' }, batchId);
}

/** An import batch that creates `count` categories (and `members` members), with its commit. */
function importBatch(g: Group, count: number, members = 0): ClientEvent[] {
  const batchId = newId();
  const staged = Array.from({ length: count }, (_, i) => category(g, `Imported ${i}`, batchId));
  const periods = [{ join_date: '2026-01-01', leave_date: null }];
  for (let i = 0; i < members; i++) {
    const payload = { name: `Member ${i}`, periods, payment_handles: [] };
    staged.push(ev(g, newId(), 'member.added', payload, batchId));
  }
  const payload = { source: 'splitwise', file_sha256: 'a'.repeat(64), event_count: staged.length };
  return [...staged, ev(g, batchId, 'import.committed', payload, batchId)];
}

interface Answer {
  results: { id: string; status: string; code: string | null }[];
}

async function stateOf(g: Group, on: Hono = app): Promise<ProjectionState> {
  const res = await pull(on, g);
  expect(res.status).toBe(200);
  return project(((await res.json()) as { events: StoredEvent[] }).events);
}

function liveCategories(state: ProjectionState): number {
  return Object.values(state.categories).filter((c) => !c.archived).length;
}

async function expectCategoryLimit(res: Response, commitId: string): Promise<void> {
  expect(res.status).toBe(422);
  const answer = (await res.json()) as Answer;
  expect(answer.results.find((r) => r.id === commitId)).toMatchObject({
    status: 'invalid',
    code: 'CATEGORY_LIMIT',
  });
}

/**
 * Stores `list` after the head of the group as an older server did, without the API rules, so
 * the log holds what this server would now refuse.
 */
async function storeAsOldServer(g: Group, list: ClientEvent[]): Promise<void> {
  let state = await stateOf(g);
  const rows = [];
  for (const e of list) {
    const stored = stampEvent(state, e, {
      seq: state.lastSeq + 1,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
    state = applyEvent(state, stored);
    rows.push({
      id: stored.id,
      groupId: g.id,
      seq: stored.seq,
      type: stored.type,
      entityType: stored.entity_type,
      entityId: stored.entity_id,
      baseVersion: stored.base_version,
      entityVersion: stored.entity_version,
      authorKind: stored.author_kind,
      authorMemberId: stored.author_member_id,
      deviceId: stored.device_id,
      batchId: stored.batch_id,
      clientTs: new Date(stored.client_ts),
      conflict: stored.conflict,
      schemaVersion: stored.schema_version,
      payload: stored.payload as Record<string, unknown>,
      payloadHash: new Uint8Array(createHash('sha256').update(JSON.stringify(e)).digest()),
    });
  }
  await t.db.insert(events).values(rows);
  await t.db.update(groups).set({ headSeq: state.lastSeq }).where(eq(groups.id, g.id));
}

describe('custom category limit in import batches (Fable review S5)', () => {
  it(`refuses the commit of a batch with ${MAX_CUSTOM_CATEGORIES + 1} categories and stores nothing`, async () => {
    const g = await createGroup(app);
    const before = await stateOf(g);
    const batch = importBatch(g, MAX_CUSTOM_CATEGORIES + 1);
    await expectCategoryLimit(await push(app, g, batch), (batch.at(-1) as ClientEvent).id);
    const after = await stateOf(g);
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(liveCategories(after)).toBe(0);
  });

  it('refuses the commit when the staged categories came in an earlier push', async () => {
    const g = await createGroup(app);
    const batch = importBatch(g, MAX_CUSTOM_CATEGORIES + 1);
    const commit = batch.pop() as ClientEvent;
    expect((await push(app, g, batch)).status).toBe(200);
    await expectCategoryLimit(await push(app, g, [commit]), commit.id);
    expect(liveCategories(await stateOf(g))).toBe(0);
  });

  it('counts the categories the group has already', async () => {
    const g = await createGroup(app);
    const kept = MAX_CUSTOM_CATEGORIES - 5;
    const own = Array.from({ length: kept }, (_, i) => category(g, `Own ${i}`));
    expect((await push(app, g, own)).status).toBe(200);
    const over = importBatch(g, 6);
    await expectCategoryLimit(await push(app, g, over), (over.at(-1) as ClientEvent).id);
    expect((await push(app, g, importBatch(g, 5))).status).toBe(200);
    expect(liveCategories(await stateOf(g))).toBe(MAX_CUSTOM_CATEGORIES);
  });

  it('takes a batch that stays at the limit, and a batch without categories when full', async () => {
    const g = await createGroup(app);
    expect((await push(app, g, importBatch(g, MAX_CUSTOM_CATEGORIES))).status).toBe(200);
    expect(liveCategories(await stateOf(g))).toBe(MAX_CUSTOM_CATEGORIES);
    const more = importBatch(g, 1);
    await expectCategoryLimit(await push(app, g, more), (more.at(-1) as ClientEvent).id);
    expect((await push(app, g, importBatch(g, 0, 2))).status).toBe(200);
  });

  it('still folds a stored log over the limit and refuses only new categories', async () => {
    const g = await createGroup(app);
    await storeAsOldServer(g, importBatch(g, MAX_CUSTOM_CATEGORIES + 1));
    // A new app has no cached state, so the next push folds the stored log from the database.
    const fresh = makeApp(t, PERMISSIVE_TEST_LIMITS);
    expect((await push(fresh, g, [oneMember(g, 'Cleo')])).status).toBe(200);
    expect((await push(fresh, g, importBatch(g, 0, 1))).status).toBe(200);
    const extra = category(g, 'One more');
    await expectCategoryLimit(await push(fresh, g, [extra]), extra.id);
    const more = importBatch(g, 1);
    await expectCategoryLimit(await push(fresh, g, more), (more.at(-1) as ClientEvent).id);
    expect(liveCategories(await stateOf(g, fresh))).toBe(MAX_CUSTOM_CATEGORIES + 1);
  });
});
