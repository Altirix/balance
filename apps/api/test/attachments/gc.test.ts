import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ClientEvent, newId } from '@balance/schema';
import type { Hono } from 'hono';
import {
  collectOrphanAttachments,
  ORPHAN_GRACE_SECONDS,
  purgeGroupAndObjects,
} from '../../src/attachments/store';
import { attachmentObjects, groups } from '../../src/db/schema/index';
import { groupPrefix, objectKey } from '../../src/storage/keys';
import { createMemoryStorage, type MemoryStorage } from '../../src/storage/memory';
import { StorageError, type ObjectStorage } from '../../src/storage/types';
import { CREATOR, DEVICE, expenseEvent, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, push, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import * as f from './fixtures';

const DAY = 24 * 60 * 60 * 1000;

let t: TestDb;
let storage: MemoryStorage;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  storage = createMemoryStorage();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, { storage });
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

async function upload(g: Group, bytes = f.webp(800, 600, Math.floor(Math.random() * 1000) * 2)) {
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
  return { id, bytes };
}

function attachmentEvent(g: Group, id: string, ownerId: string, bytes: Uint8Array): ClientEvent {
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

function removalEvent(g: Group, id: string): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: id,
    base_version: 1,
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

async function addExpense(g: Group): Promise<string> {
  const expenseId = newId();
  const res = await push(app, g, [
    expenseEvent(g.id, 'expense.created', {
      id: expenseId,
      payers: [[CREATOR, 1000]],
      shares: [[CREATOR, 1000]],
    }),
  ]);
  expect(res.status).toBe(200);
  return expenseId;
}

async function linked(g: Group): Promise<string> {
  const expenseId = await addExpense(g);
  const { id, bytes } = await upload(g);
  const res = await push(app, g, [attachmentEvent(g, id, expenseId, bytes)]);
  expect(res.status).toBe(200);
  return id;
}

/** Makes the ledger rows of a group older, as if the upload happened `ageMs` ago. */
async function age(groupId: string, ageMs: number, id?: string): Promise<void> {
  const when = new Date(Date.now() - ageMs);
  const q = t.db.update(attachmentObjects).set({ createdAt: when });
  if (id === undefined) await q.where(eq(attachmentObjects.groupId, groupId));
  else await q.where(eq(attachmentObjects.attachmentId, id));
}

const gc = (grace = ORPHAN_GRACE_SECONDS, batch = 100, store: ObjectStorage = storage) =>
  collectOrphanAttachments(t.db, store, { graceSeconds: grace, batchSize: batch });

describe('collectOrphanAttachments', () => {
  it('deletes an old file that no event names, row and object', async () => {
    const g = await createGroup(app);
    const orphan = await upload(g);
    await age(g.id, 2 * DAY);
    expect(await gc()).toEqual({ checked: 1, deleted: 1, failed: 0 });
    expect(await t.db.select().from(attachmentObjects)).toEqual([]);
    expect(await storage.head(objectKey(g.id, orphan.id))).toBeNull();
  });

  it('keeps a young file: its event may still be queued on a device', async () => {
    const g = await createGroup(app);
    await upload(g);
    await age(g.id, ORPHAN_GRACE_SECONDS * 1000 - 60_000);
    expect(await gc()).toEqual({ checked: 0, deleted: 0, failed: 0 });
    expect(storage.keys()).toHaveLength(1);
  });

  it('keeps a file that an attachment.added event names, however old', async () => {
    const g = await createGroup(app);
    const id = await linked(g);
    await age(g.id, 30 * DAY);
    expect(await gc()).toEqual({ checked: 0, deleted: 0, failed: 0 });
    expect(await storage.head(objectKey(g.id, id))).not.toBeNull();
  });

  it('keeps the object of a removed attachment, so a rollback can restore it', async () => {
    const g = await createGroup(app);
    const id = await linked(g);
    expect((await push(app, g, [removalEvent(g, id)])).status).toBe(200);
    await age(g.id, 30 * DAY);
    expect(await gc()).toEqual({ checked: 0, deleted: 0, failed: 0 });
    expect(await storage.head(objectKey(g.id, id))).not.toBeNull();
    const dl = await app.request(`/v1/groups/${g.id}/attachments/${id}`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(dl.status).toBe(200);
  });

  it('collects only the orphans among several files and groups', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    const keep = await linked(a);
    const orphanA = await upload(a);
    const orphanB = await upload(b);
    const youngB = await upload(b);
    await age(a.id, 3 * DAY);
    await age(b.id, 3 * DAY, orphanB.id);
    expect(await gc()).toEqual({ checked: 2, deleted: 2, failed: 0 });
    expect(storage.keys().sort()).toEqual(
      [objectKey(a.id, keep), objectKey(b.id, youngB.id)].sort(),
    );
    expect(await storage.head(objectKey(a.id, orphanA.id))).toBeNull();
  });

  it('handles a batch at a time; call again while deleted equals the batch size', async () => {
    const g = await createGroup(app);
    for (let i = 0; i < 5; i += 1) await upload(g);
    await age(g.id, 2 * DAY);
    expect(await gc(ORPHAN_GRACE_SECONDS, 2)).toMatchObject({ checked: 2, deleted: 2 });
    expect(await gc(ORPHAN_GRACE_SECONDS, 2)).toMatchObject({ checked: 2, deleted: 2 });
    expect(await gc(ORPHAN_GRACE_SECONDS, 2)).toMatchObject({ checked: 1, deleted: 1 });
    expect(await gc(ORPHAN_GRACE_SECONDS, 2)).toEqual({ checked: 0, deleted: 0, failed: 0 });
  });

  it('frees the group quota, since the ledger row is gone', async () => {
    const small = makeApp(
      t,
      {
        ...PERMISSIVE_TEST_LIMITS,
        quota: { ...PERMISSIVE_TEST_LIMITS.quota, maxAttachmentsPerGroup: 1 },
      },
      { storage },
    );
    const g = await createGroup(small);
    const first = f.webp(10, 10, 30);
    const put = (bytes: Uint8Array) =>
      small.request(`/v1/groups/${g.id}/attachments/${newId()}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${g.token}`,
          'content-type': 'image/webp',
          'x-attachment-sha256': f.sha256(bytes),
        },
        body: bytes,
      });
    expect((await put(first)).status).toBe(201);
    expect((await put(f.webp(10, 10, 40))).status).toBe(413);
    await age(g.id, 2 * DAY);
    await gc();
    expect((await put(f.webp(10, 10, 40))).status).toBe(201);
  });

  it('counts a failed object delete and goes on', async () => {
    const g = await createGroup(app);
    await upload(g);
    await upload(g);
    await age(g.id, 2 * DAY);
    let calls = 0;
    const flaky: ObjectStorage = {
      ...storage,
      delete: async (key) => {
        calls += 1;
        if (calls === 1) throw new StorageError('down');
        return storage.delete(key);
      },
    };
    expect(await gc(ORPHAN_GRACE_SECONDS, 100, flaky)).toEqual({
      checked: 2,
      deleted: 2,
      failed: 1,
    });
    expect(storage.keys()).toHaveLength(1);
  });

  it('is safe when two collectors run at once', async () => {
    const g = await createGroup(app);
    for (let i = 0; i < 3; i += 1) await upload(g);
    await age(g.id, 2 * DAY);
    const [one, two] = await Promise.all([gc(), gc()]);
    expect(one.deleted + two.deleted).toBe(3);
    expect(storage.keys()).toEqual([]);
  });
});

describe('purgeGroupAndObjects', () => {
  it('removes the group, its ledger rows, and every object under its prefix', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    await linked(a);
    await upload(a);
    const other = await upload(b);
    expect(await purgeGroupAndObjects(t.db, storage, a.id)).toBe(true);
    expect(await t.db.select().from(groups).where(eq(groups.id, a.id))).toEqual([]);
    expect((await t.db.select().from(attachmentObjects)).map((r) => r.groupId)).toEqual([b.id]);
    expect(storage.keys()).toEqual([objectKey(b.id, other.id)]);
  });

  it('can be run again when the object store failed the first time', async () => {
    const g = await createGroup(app);
    await upload(g);
    await upload(g);
    let fail = true;
    const flaky: ObjectStorage = {
      ...storage,
      deleteByPrefix: async (prefix) => {
        if (fail) throw new StorageError('down');
        return storage.deleteByPrefix(prefix);
      },
    };
    await expect(purgeGroupAndObjects(t.db, flaky, g.id)).rejects.toBeInstanceOf(StorageError);
    expect(storage.keys()).toHaveLength(2);
    // The objects go first, so the group stays marked until they are gone (M4-10).
    const [marked] = await t.db
      .select({ deletedAt: groups.deletedAt })
      .from(groups)
      .where(eq(groups.id, g.id));
    expect(marked?.deletedAt).not.toBeNull();
    fail = false;
    expect(await purgeGroupAndObjects(t.db, flaky, g.id)).toBe(true);
    expect(await t.db.select().from(groups).where(eq(groups.id, g.id))).toEqual([]);
    expect(storage.keys()).toEqual([]);
    expect(groupPrefix(g.id)).toBe(`${g.id}/`);
  });
});

describe('attachment.added needs its file (S5)', () => {
  interface Rejected {
    error: { code: string };
    results: { id: string; status: string; code: string | null; seq: number | null }[];
  }

  async function pushRejected(g: Group, events: ClientEvent[]): Promise<Rejected> {
    const res = await push(app, g, events);
    expect(res.status).toBe(422);
    return (await res.json()) as Rejected;
  }

  it('refuses an event whose file was never uploaded, and stores nothing of the push', async () => {
    const g = await createGroup(app);
    const expenseId = await addExpense(g);
    const bytes = f.webp(800, 600, 30);
    const missing = attachmentEvent(g, newId(), expenseId, bytes);
    const other = expenseEvent(g.id, 'expense.created', {
      id: newId(),
      payers: [[CREATOR, 500]],
      shares: [[CREATOR, 500]],
    });
    const body = await pushRejected(g, [other, missing]);
    expect(body.error.code).toBe('events_rejected');
    expect(body.results[0]).toMatchObject({ id: other.id, status: 'aborted', seq: null });
    expect(body.results[1]).toMatchObject({
      id: missing.id,
      status: 'invalid',
      code: 'ATTACHMENT_MISSING',
      seq: null,
    });
  });

  it('refuses an event whose hash is not the one of the stored file', async () => {
    const g = await createGroup(app);
    const expenseId = await addExpense(g);
    const { id } = await upload(g, f.webp(800, 600, 40));
    const body = await pushRejected(g, [attachmentEvent(g, id, expenseId, f.webp(800, 600, 60))]);
    expect(body.results[0]).toMatchObject({ status: 'invalid', code: 'ATTACHMENT_MISSING' });
  });

  it('refuses an event after the orphan clean up took the file, and takes it after a new upload', async () => {
    const g = await createGroup(app);
    const expenseId = await addExpense(g);
    const { id, bytes } = await upload(g);
    await age(g.id, 2 * DAY);
    expect(await gc()).toMatchObject({ deleted: 1 });
    const event = attachmentEvent(g, id, expenseId, bytes);
    const body = await pushRejected(g, [event]);
    expect(body.results[0]).toMatchObject({ status: 'invalid', code: 'ATTACHMENT_MISSING' });
    // The device puts the file back and sends the same event again.
    const again = await app.request(`/v1/groups/${g.id}/attachments/${id}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${g.token}`,
        'content-type': 'image/webp',
        'x-attachment-sha256': f.sha256(bytes),
      },
      body: bytes,
    });
    expect(again.status).toBe(201);
    expect((await push(app, g, [event])).status).toBe(200);
  });

  it('answers a repeat of a stored event as a duplicate, even when the file is gone', async () => {
    const g = await createGroup(app);
    const expenseId = await addExpense(g);
    const { id, bytes } = await upload(g);
    const event = attachmentEvent(g, id, expenseId, bytes);
    expect((await push(app, g, [event])).status).toBe(200);
    await t.db.delete(attachmentObjects).where(eq(attachmentObjects.attachmentId, id));
    const res = await push(app, g, [event]);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Rejected).results[0]?.status).toBe('duplicate');
  });
});
