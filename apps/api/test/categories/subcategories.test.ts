import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { categoryById, ClientEvent, MAX_CUSTOM_CATEGORIES, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { events } from '../../src/db/schema/index';
import { CREATOR, DEVICE, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

/*
 * Sub-categories on the server (D37, invariant I27): one level under a top-level category. The
 * API folds every push, so it refuses an unknown parent, a grandchild, and a cycle, per event,
 * and stores nothing of a refused push. Sub-categories count in the custom category limit.
 */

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

const UTILITIES = categoryById('utilities').entityId;
const WATER = categoryById('water').entityId;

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

function created(g: Group, name: string, parent?: string, entityId = newId()): ClientEvent {
  return ClientEvent.parse({
    ...body(g, entityId, 0),
    type: 'category.created',
    payload:
      parent === undefined ? { name, icon: 'tag' } : { name, icon: 'tag', parent_id: parent },
  });
}

function moved(g: Group, source: ClientEvent, baseVersion: number, parent?: string): ClientEvent {
  return ClientEvent.parse({
    ...body(g, source.entity_id, baseVersion),
    type: 'category.updated',
    payload:
      parent === undefined
        ? { name: 'Moved', icon: 'tag' }
        : { name: 'Moved', icon: 'tag', parent_id: parent },
  });
}

async function eventCount(g: Group): Promise<number> {
  const rows = await t.db.select({ id: events.id }).from(events).where(eq(events.groupId, g.id));
  return rows.length;
}

interface Answer {
  results: { id: string; status: string; code: string | null }[];
}

/** Pushes one event that must be refused with `code`, and checks that nothing was stored. */
async function expectRefused(g: Group, e: ClientEvent, code: string): Promise<void> {
  const before = await eventCount(g);
  const res = await push(app, g, [e]);
  expect(res.status).toBe(422);
  const answer = (await res.json()) as Answer;
  expect(answer.results[0]).toMatchObject({ id: e.id, status: 'invalid', code });
  expect(await eventCount(g)).toBe(before);
}

describe('sub-categories on push (I27)', () => {
  it('stores a sub-category under a default and under a custom top-level category', async () => {
    const g = await createGroup(app);
    const pets = created(g, 'Pets');
    const res = await push(app, g, [
      pets,
      created(g, 'Vet', pets.entity_id),
      created(g, 'Meter', UTILITIES),
    ]);
    expect(res.status).toBe(200);
    expect(await eventCount(g)).toBeGreaterThanOrEqual(3);
  });

  it('refuses an unknown parent', async () => {
    const g = await createGroup(app);
    await expectRefused(g, created(g, 'Lost', newId()), 'UNKNOWN_REFERENCE');
  });

  it('refuses a grandchild under a custom or a default sub-category', async () => {
    const g = await createGroup(app);
    const pets = created(g, 'Pets');
    const vet = created(g, 'Vet', pets.entity_id);
    expect((await push(app, g, [pets, vet])).status).toBe(200);
    await expectRefused(g, created(g, 'Jabs', vet.entity_id), 'INVARIANT_VIOLATION');
    await expectRefused(g, created(g, 'Bottled', WATER), 'INVARIANT_VIOLATION');
  });

  it('refuses a cycle: a parent cannot move under its child, nor a category under itself', async () => {
    const g = await createGroup(app);
    const pets = created(g, 'Pets');
    const vet = created(g, 'Vet', pets.entity_id);
    expect((await push(app, g, [pets, vet])).status).toBe(200);
    await expectRefused(g, moved(g, pets, 1, vet.entity_id), 'INVARIANT_VIOLATION');
    await expectRefused(g, moved(g, pets, 1, pets.entity_id), 'INVARIANT_VIOLATION');
    const self = newId();
    await expectRefused(g, created(g, 'Self', self, self), 'INVARIANT_VIOLATION');
  });

  it('re-parents a sub-category between top-level parents and back to the top level', async () => {
    const g = await createGroup(app);
    const pets = created(g, 'Pets');
    const home = created(g, 'Home');
    const vet = created(g, 'Vet', pets.entity_id);
    expect((await push(app, g, [pets, home, vet])).status).toBe(200);
    expect((await push(app, g, [moved(g, vet, 1, home.entity_id)])).status).toBe(200);
    expect((await push(app, g, [moved(g, vet, 2, UTILITIES)])).status).toBe(200);
    expect((await push(app, g, [moved(g, vet, 3)])).status).toBe(200);
  });

  it('counts sub-categories in the custom category limit', async () => {
    const g = await createGroup(app);
    const parent = created(g, 'Parent');
    const made = [parent];
    for (let i = 1; i < MAX_CUSTOM_CATEGORIES; i++) {
      made.push(created(g, `Sub ${i}`, parent.entity_id));
    }
    expect((await push(app, g, made)).status).toBe(200);
    await expectRefused(g, created(g, 'One more', parent.entity_id), 'CATEGORY_LIMIT');
  });
});
