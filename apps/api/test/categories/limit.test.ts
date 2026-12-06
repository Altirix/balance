import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ClientEvent, MAX_CUSTOM_CATEGORIES, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { events } from '../../src/db/schema/index';
import { CREATOR, DEVICE, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

let t: TestDb;
let app: Hono;
let tick = 0;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS);
  tick = 0;
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

function body(g: Group, entityId: string, baseVersion: number) {
  tick += 1;
  return {
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: `2026-01-01T10:${String(tick % 60).padStart(2, '0')}:00.000Z`,
    schema_version: 1,
    entity_type: 'category',
  } as const;
}

function created(g: Group, name: string, batchId: string | null = null): ClientEvent {
  return ClientEvent.parse({
    ...body(g, newId(), 0),
    batch_id: batchId,
    type: 'category.created',
    payload: { name, icon: 'tag' },
  });
}

function archived(g: Group, source: ClientEvent): ClientEvent {
  return ClientEvent.parse({
    ...body(g, source.entity_id, 1),
    type: 'category.archived',
    payload: {},
  });
}

function renamed(g: Group, source: ClientEvent, baseVersion: number, name: string): ClientEvent {
  return ClientEvent.parse({
    ...body(g, source.entity_id, baseVersion),
    type: 'category.updated',
    payload: { name, icon: 'tag' },
  });
}

function rollback(g: Group, source: ClientEvent, baseVersion: number): ClientEvent {
  return ClientEvent.parse({
    ...body(g, source.entity_id, baseVersion),
    type: 'entity.rolled_back',
    payload: { target_event_id: source.id },
  });
}

async function eventCount(g: Group): Promise<number> {
  const rows = await t.db.select({ id: events.id }).from(events).where(eq(events.groupId, g.id));
  return rows.length;
}

interface Rejected {
  results: { id: string; status: string; code: string | null }[];
}

async function fill(g: Group): Promise<ClientEvent[]> {
  const made: ClientEvent[] = [];
  for (let i = 0; i < MAX_CUSTOM_CATEGORIES; i++) made.push(created(g, `Category ${i}`));
  expect((await push(app, g, made)).status).toBe(200);
  return made;
}

describe('custom category limit (server side)', () => {
  it('takes categories up to the limit and refuses the next with CATEGORY_LIMIT', async () => {
    const g = await createGroup(app);
    await fill(g);
    const before = await eventCount(g);
    const extra = created(g, 'One too many');
    const res = await push(app, g, [extra]);
    expect(res.status).toBe(422);
    const answer = (await res.json()) as Rejected;
    expect(answer.results[0]).toMatchObject({
      id: extra.id,
      status: 'invalid',
      code: 'CATEGORY_LIMIT',
    });
    expect(await eventCount(g)).toBe(before);
  });

  it('counts the categories of the same push and stores nothing of a refused push', async () => {
    const g = await createGroup(app);
    const batch: ClientEvent[] = [];
    for (let i = 0; i <= MAX_CUSTOM_CATEGORIES; i++) batch.push(created(g, `Category ${i}`));
    const before = await eventCount(g);
    const res = await push(app, g, batch);
    expect(res.status).toBe(422);
    const answer = (await res.json()) as Rejected;
    expect(answer.results.at(-1)).toMatchObject({ status: 'invalid', code: 'CATEGORY_LIMIT' });
    expect(await eventCount(g)).toBe(before);
  });

  it('does not count archived categories: archiving gives a place back', async () => {
    const g = await createGroup(app);
    const made = await fill(g);
    expect((await push(app, g, [created(g, 'Full')])).status).toBe(422);
    expect((await push(app, g, [archived(g, made[0] as ClientEvent)])).status).toBe(200);
    expect((await push(app, g, [created(g, 'Fits now')])).status).toBe(200);
  });

  it('answers a repeat of a stored category event as a duplicate when the group is full', async () => {
    const g = await createGroup(app);
    const made = await fill(g);
    expect((await push(app, g, [made[0] as ClientEvent])).status).toBe(200);
  });

  it('does not count a category staged in an import batch', async () => {
    const g = await createGroup(app);
    await fill(g);
    const staged = created(g, 'Staged', newId());
    expect((await push(app, g, [staged])).status).toBe(200);
  });

  it('refuses a rollback of an archive that would pass the limit, and takes it with room', async () => {
    const g = await createGroup(app);
    const made = await fill(g);
    const first = made[0] as ClientEvent;
    const archive = archived(g, first);
    expect((await push(app, g, [archive])).status).toBe(200);
    // Undo of the archive: back to the version that `first` made, where it was not archived.
    expect((await push(app, g, [created(g, 'Takes the place')])).status).toBe(200);
    const undo = rollback(g, first, 2);
    const res = await push(app, g, [undo]);
    expect(res.status).toBe(422);
    const answer = (await res.json()) as Rejected;
    expect(answer.results[0]).toMatchObject({ id: undo.id, code: 'CATEGORY_LIMIT' });
  });

  it('takes a rollback to an archived version when the group is full: no place is taken', async () => {
    const g = await createGroup(app);
    const made = await fill(g);
    const first = made[0] as ClientEvent;
    const archive = archived(g, first);
    expect((await push(app, g, [archive])).status).toBe(200);
    // A rename keeps the category archived. Then a new category fills the place again.
    expect((await push(app, g, [renamed(g, first, 2, 'Renamed')])).status).toBe(200);
    expect((await push(app, g, [created(g, 'Takes the place')])).status).toBe(200);
    // Back to the archived version: the category stays archived, so the limit does not apply.
    expect((await push(app, g, [rollback(g, archive, 3)])).status).toBe(200);
  });

  it('takes a rollback of an archive while the group has room', async () => {
    const g = await createGroup(app);
    const first = created(g, 'Pets');
    expect((await push(app, g, [first])).status).toBe(200);
    expect((await push(app, g, [archived(g, first)])).status).toBe(200);
    expect((await push(app, g, [rollback(g, first, 2)])).status).toBe(200);
  });
});
