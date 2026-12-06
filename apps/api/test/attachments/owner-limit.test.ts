import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ClientEvent, MAX_ATTACHMENTS_PER_OWNER, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { events } from '../../src/db/schema/index';
import { createMemoryStorage } from '../../src/storage/memory';
import { CREATOR, DEVICE, expenseEvent, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import * as f from './fixtures';

let t: TestDb;
let app: Hono;
let counter = 0;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, { storage: createMemoryStorage() });
  counter = 0;
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

/** Uploads a new file and returns the `attachment.added` event for it. */
async function photo(g: Group, ownerId: string): Promise<ClientEvent> {
  counter += 1;
  const bytes = f.webp(800, 600, 10 + counter * 2);
  const id = newId();
  const res = await app.request(`/v1/groups/${g.id}/attachments/${id}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${g.token}`,
      'content-type': 'image/webp',
      'x-attachment-sha256': f.sha256(bytes),
    },
    body: bytes,
  });
  expect(res.status).toBe(201);
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: id,
    base_version: 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type: 'attachment.added',
    entity_type: 'attachment',
    payload: {
      owner_type: 'expense',
      owner_id: ownerId,
      mime: 'image/webp',
      bytes: bytes.length,
      width: 800,
      height: 600,
      sha256: f.sha256(bytes),
    },
  });
}

function removal(g: Group, attachmentId: string, baseVersion = 1): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: attachmentId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:01:00.000Z',
    schema_version: 1,
    type: 'attachment.removed',
    entity_type: 'attachment',
    payload: {},
  });
}

async function expense(g: Group): Promise<string> {
  const id = newId();
  const res = await push(app, g, [
    expenseEvent(g.id, 'expense.created', {
      id,
      payers: [[CREATOR, 1000]],
      shares: [[CREATOR, 1000]],
    }),
  ]);
  expect(res.status).toBe(200);
  return id;
}

async function eventCount(g: Group): Promise<number> {
  const rows = await t.db.select({ id: events.id }).from(events).where(eq(events.groupId, g.id));
  return rows.length;
}

interface Rejected {
  results: { id: string; status: string; code: string | null }[];
}

describe('photo limit of one expense (server side)', () => {
  it('accepts photos up to the limit, and refuses the next with ATTACHMENT_LIMIT', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    for (let i = 0; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
    }
    const before = await eventCount(g);
    const extra = await photo(g, owner);
    const res = await push(app, g, [extra]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as Rejected;
    expect(body.results[0]).toMatchObject({
      id: extra.id,
      status: 'invalid',
      code: 'ATTACHMENT_LIMIT',
    });
    expect(await eventCount(g)).toBe(before);
  });

  it('counts per expense: another expense still takes photos', async () => {
    const g = await createGroup(app);
    const full = await expense(g);
    for (let i = 0; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, full)])).status).toBe(200);
    }
    const other = await expense(g);
    expect((await push(app, g, [await photo(g, other)])).status).toBe(200);
  });

  it('gives a place back when a photo is removed', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const first = await photo(g, owner);
    expect((await push(app, g, [first])).status).toBe(200);
    for (let i = 1; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
    }
    expect((await push(app, g, [await photo(g, owner)])).status).toBe(422);
    expect((await push(app, g, [removal(g, first.entity_id)])).status).toBe(200);
    expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
  });

  it('counts the photos of the same push, and stores nothing of a refused push', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const batch: ClientEvent[] = [];
    for (let i = 0; i <= MAX_ATTACHMENTS_PER_OWNER; i++) batch.push(await photo(g, owner));
    const before = await eventCount(g);
    const res = await push(app, g, batch);
    expect(res.status).toBe(422);
    const body = (await res.json()) as Rejected;
    expect(body.results.at(-1)).toMatchObject({ status: 'invalid', code: 'ATTACHMENT_LIMIT' });
    expect(await eventCount(g)).toBe(before);
  });

  it('answers a repeat of a stored photo event as a duplicate, also when the expense is full', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const first = await photo(g, owner);
    expect((await push(app, g, [first])).status).toBe(200);
    for (let i = 1; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
    }
    expect((await push(app, g, [first])).status).toBe(200);
  });

  it('refuses an attachment.added inside an import batch (M5 security review, U5)', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const batchId = newId();
    const staged = { ...(await photo(g, owner)), batch_id: batchId } as ClientEvent;
    const before = await eventCount(g);
    const res = await push(app, g, [staged]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as Rejected;
    expect(body.results[0]).toMatchObject({
      id: staged.id,
      status: 'invalid',
      code: 'BATCH_INVALID',
    });
    expect(await eventCount(g)).toBe(before);
  });

  it('refuses a rollback of a removal that would pass the photo limit (M5 review, U5)', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const first = await photo(g, owner);
    expect((await push(app, g, [first])).status).toBe(200);
    expect((await push(app, g, [removal(g, first.entity_id)])).status).toBe(200);
    for (let i = 0; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
    }
    // Undo of the removal: back to the version that `first` made, where the photo was shown.
    const undo = rollback(g, first.entity_id, first.id, 2);
    const before = await eventCount(g);
    const res = await push(app, g, [undo]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as Rejected;
    expect(body.results[0]).toMatchObject({
      id: undo.id,
      status: 'invalid',
      code: 'ATTACHMENT_LIMIT',
    });
    expect(await eventCount(g)).toBe(before);
  });

  it('takes a rollback to a removed version when the expense is full: no photo comes back', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const first = await photo(g, owner);
    expect((await push(app, g, [first])).status).toBe(200);
    const removed = removal(g, first.entity_id);
    expect((await push(app, g, [removed])).status).toBe(200);
    expect((await push(app, g, [rollback(g, first.entity_id, first.id, 2)])).status).toBe(200);
    expect((await push(app, g, [removal(g, first.entity_id, 3)])).status).toBe(200);
    for (let i = 0; i < MAX_ATTACHMENTS_PER_OWNER; i++) {
      expect((await push(app, g, [await photo(g, owner)])).status).toBe(200);
    }
    // Back to the first removal: the photo stays removed, so the limit does not apply.
    expect((await push(app, g, [rollback(g, first.entity_id, removed.id, 4)])).status).toBe(200);
  });

  it('takes a rollback of a removal while the expense has room', async () => {
    const g = await createGroup(app);
    const owner = await expense(g);
    const first = await photo(g, owner);
    expect((await push(app, g, [first])).status).toBe(200);
    expect((await push(app, g, [removal(g, first.entity_id)])).status).toBe(200);
    expect((await push(app, g, [rollback(g, first.entity_id, first.id, 2)])).status).toBe(200);
  });
});

/** `entity.rolled_back` of an attachment to the version that `targetEventId` made. */
function rollback(g: Group, attachmentId: string, targetEventId: string, baseVersion: number) {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: attachmentId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:02:00.000Z',
    schema_version: 1,
    type: 'entity.rolled_back',
    entity_type: 'attachment',
    payload: { target_event_id: targetEventId },
  });
}
