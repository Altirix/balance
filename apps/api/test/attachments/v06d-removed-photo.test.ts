import { beforeEach, describe, expect, it } from 'vitest';
import { isNotNull } from 'drizzle-orm';
import { ClientEvent, newId } from '@balance/schema';
import type { Hono } from 'hono';
import {
  collectOrphanAttachments,
  ORPHAN_GRACE_SECONDS,
  REMOVED_ATTACHMENT_RETENTION_SECONDS,
} from '../../src/attachments/store';
import { MIGRATIONS_FOLDER } from '../../src/db/migrate';
import { readMigrationFolder } from '../../src/db/migrations/runner';
import { attachmentObjects } from '../../src/db/schema/index';
import { objectKey } from '../../src/storage/keys';
import { createMemoryStorage, type MemoryStorage } from '../../src/storage/memory';
import { CREATOR, DEVICE, expenseEvent, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import * as f from './fixtures';

/**
 * A removed photo is not served and leaves storage after a fixed time (fable review S6). Until
 * then a rollback brings it back with its file.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = REMOVED_ATTACHMENT_RETENTION_SECONDS * 1000;

let t: TestDb;
let storage: MemoryStorage;
let app: Hono;
let variant = 0;

beforeEach(async () => {
  t = await openTestDb();
  storage = createMemoryStorage();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, { storage });
});

function attachmentEvent(
  g: Group,
  id: string,
  baseVersion: number,
  body:
    | { type: 'attachment.added'; payload: Record<string, unknown> }
    | { type: 'attachment.removed'; payload: Record<string, never> }
    | { type: 'entity.rolled_back'; payload: { target_event_id: string } },
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: id,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    entity_type: 'attachment',
    ...body,
  });
}

function put(on: Hono, g: Group, id: string, bytes: Uint8Array) {
  return on.request(`/v1/groups/${g.id}/attachments/${id}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${g.token}`,
      'content-type': 'image/webp',
      'x-attachment-sha256': f.sha256(bytes),
    },
    body: bytes,
  });
}

function download(g: Group, id: string) {
  return app.request(`/v1/groups/${g.id}/attachments/${id}`, {
    headers: { authorization: `Bearer ${g.token}` },
  });
}

async function accepted(g: Group, event: ClientEvent, on = app): Promise<void> {
  expect((await push(on, g, [event])).status).toBe(200);
}

/** A photo of a new expense, uploaded and linked. Returns its ID and the `attachment.added` ID. */
async function photo(g: Group, on = app): Promise<{ id: string; added: string }> {
  const expenseId = newId();
  await accepted(
    g,
    expenseEvent(g.id, 'expense.created', {
      id: expenseId,
      payers: [[CREATOR, 1000]],
      shares: [[CREATOR, 1000]],
    }),
    on,
  );
  const id = newId();
  const bytes = f.webp(800, 600, (variant += 2));
  expect((await put(on, g, id, bytes)).status).toBe(201);
  const added = attachmentEvent(g, id, 0, {
    type: 'attachment.added',
    payload: {
      owner_type: 'expense',
      owner_id: expenseId,
      mime: 'image/webp',
      bytes: bytes.length,
      width: 800,
      height: 600,
      sha256: f.sha256(bytes),
    },
  });
  await accepted(g, added, on);
  return { id, added: added.id };
}

const removal = (g: Group, id: string, baseVersion: number) =>
  attachmentEvent(g, id, baseVersion, { type: 'attachment.removed', payload: {} });

const rollback = (g: Group, id: string, target: string, baseVersion: number) =>
  attachmentEvent(g, id, baseVersion, {
    type: 'entity.rolled_back',
    payload: { target_event_id: target },
  });

/** Runs the clean up as if `afterMs` had passed since now. */
const gcAfter = (afterMs: number) =>
  collectOrphanAttachments(t.db, storage, {
    graceSeconds: ORPHAN_GRACE_SECONDS,
    batchSize: 100,
    now: new Date(Date.now() + afterMs),
  });

describe('download of a removed photo (S6)', () => {
  it('answers 404, like an unknown ID, once the photo is removed', async () => {
    const g = await createGroup(app);
    const { id } = await photo(g);
    expect((await download(g, id)).status).toBe(200);
    await accepted(g, removal(g, id, 1));
    const removed = await download(g, id);
    const unknown = await download(g, newId());
    expect(removed.status).toBe(404);
    expect(await removed.json()).toEqual(await unknown.json());
  });

  it('serves the photo again after a rollback brings it back', async () => {
    const g = await createGroup(app);
    const { id, added } = await photo(g);
    await accepted(g, removal(g, id, 1));
    await accepted(g, rollback(g, id, added, 2));
    const res = await download(g, id);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer()).length).toBeGreaterThan(0);
  });

  it('refuses it again when a rollback goes back to the removed version', async () => {
    const g = await createGroup(app);
    const { id, added } = await photo(g);
    const removed = removal(g, id, 1);
    await accepted(g, removed);
    await accepted(g, rollback(g, id, added, 2));
    await accepted(g, rollback(g, id, removed.id, 3));
    expect((await download(g, id)).status).toBe(404);
  });
});

describe('clean up of a removed photo (S6)', () => {
  it('keeps the file during the retention time, and deletes row and object after it', async () => {
    const g = await createGroup(app);
    const { id } = await photo(g);
    await accepted(g, removal(g, id, 1));
    expect(await gcAfter(RETENTION_MS - DAY_MS)).toMatchObject({ deleted: 0 });
    expect(await storage.head(objectKey(g.id, id))).not.toBeNull();
    expect(await gcAfter(RETENTION_MS + DAY_MS)).toEqual({ checked: 1, deleted: 1, failed: 0 });
    expect(await storage.head(objectKey(g.id, id))).toBeNull();
    expect(await t.db.select().from(attachmentObjects)).toEqual([]);
  });

  it('never deletes a photo that a rollback brought back, nor a live one', async () => {
    const g = await createGroup(app);
    const restored = await photo(g);
    const live = await photo(g);
    await accepted(g, removal(g, restored.id, 1));
    await accepted(g, rollback(g, restored.id, restored.added, 2));
    expect(await gcAfter(RETENTION_MS + DAY_MS)).toMatchObject({ deleted: 0 });
    expect(storage.keys().sort()).toEqual(
      [objectKey(g.id, restored.id), objectKey(g.id, live.id)].sort(),
    );
  });

  it('accepts a rollback after the clean up; the photo then stays not available', async () => {
    const g = await createGroup(app);
    const { id, added } = await photo(g);
    await accepted(g, removal(g, id, 1));
    await gcAfter(RETENTION_MS + DAY_MS);
    await accepted(g, rollback(g, id, added, 2));
    expect((await download(g, id)).status).toBe(404);
  });

  it('frees the group quota of the removed photo', async () => {
    const small = makeApp(
      t,
      {
        ...PERMISSIVE_TEST_LIMITS,
        quota: { ...PERMISSIVE_TEST_LIMITS.quota, maxAttachmentsPerGroup: 1 },
      },
      { storage },
    );
    const g = await createGroup(small);
    const { id } = await photo(g, small);
    await accepted(g, removal(g, id, 1), small);
    const next = () => put(small, g, newId(), f.webp(10, 10, (variant += 2)));
    expect((await next()).status).toBe(413);
    await gcAfter(RETENTION_MS + DAY_MS);
    expect((await next()).status).toBe(201);
  });
});

describe('migration 0015 backfill (S6)', () => {
  it('marks the photos that are removed now, through rollbacks too, and no others', async () => {
    const g = await createGroup(app);
    const removed = await photo(g);
    const restored = await photo(g);
    const removedAgain = await photo(g);
    const live = await photo(g);
    await accepted(g, removal(g, removed.id, 1));
    await accepted(g, removal(g, restored.id, 1));
    await accepted(g, rollback(g, restored.id, restored.added, 2));
    const removal3 = removal(g, removedAgain.id, 1);
    await accepted(g, removal3);
    await accepted(g, rollback(g, removedAgain.id, removedAgain.added, 2));
    await accepted(g, rollback(g, removedAgain.id, removal3.id, 3));
    // The rows as an older release left them: no `removed_at` at all.
    await t.db.update(attachmentObjects).set({ removedAt: null });

    const migration = readMigrationFolder(MIGRATIONS_FOLDER).find(
      (m) => m.tag === '0015_removed_attachments',
    );
    const backfill = migration?.statements.at(-1);
    expect(backfill).toContain('UPDATE "attachment_objects"');
    await t.client.exec(backfill ?? '');

    const marked = await t.db
      .select({ id: attachmentObjects.attachmentId })
      .from(attachmentObjects)
      .where(isNotNull(attachmentObjects.removedAt));
    expect(marked.map((r) => r.id).sort()).toEqual([removed.id, removedAgain.id].sort());
    expect((await download(g, live.id)).status).toBe(200);
    expect((await download(g, restored.id)).status).toBe(200);
  });
});
