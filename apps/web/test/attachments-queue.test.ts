import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/client';
import type { UploadFn, UploadInput } from '../src/api/attachments';
import { getDb } from '../src/db/store';
import {
  asPhotoRow,
  enforceCacheBound,
  addPhoto,
  releaseDrafts,
  removePhoto,
  retryPhoto,
} from '../src/features/attachments/photos';
import {
  GROUP_FULL_RETRY_MS,
  INSTANCE_FULL_RETRY_MS,
  cancelUploadRetry,
  runUploadQueue,
} from '../src/features/attachments/queue';
import { fakePrepared, outboxTypes, pendingExpense } from './attachments-support';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { type WithDan, world } from './world';

let g: WithDan;
const retries: number[] = [];
const scheduleRetry = (_group: string, delay: number) => {
  retries.push(delay);
};

beforeEach(async () => {
  retries.length = 0;
  g = await world().member('Dan', { joined: '2025-10-15' }).save();
});
afterEach(async () => {
  cancelUploadRetry(g.groupId);
  await resetAll();
});

async function photoFor(ownerId: string, options: { draft?: boolean; label?: string } = {}) {
  const prepared = await fakePrepared(options.label);
  return addPhoto(
    { groupId: g.groupId, memberId: g.ana, ownerType: 'expense', ownerId },
    new Blob(['x']),
    { draft: options.draft ?? false, prepare: async () => prepared },
  );
}

const ok: UploadFn = async () => undefined;
const failWith = (status: number, code: string, retryAfter?: number): UploadFn => {
  return async () => {
    throw new ApiError('http', status, code, retryAfter);
  };
};
const stateOf = async (id: string) => asPhotoRow(await getDb().attachments.get(id));

describe('upload queue', () => {
  it('saves an expense with a photo offline: the expense event does not wait for the upload', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId, { draft: true });
    expect(await releaseDrafts(getDb(), expenseId)).toBe(1);

    const offline: UploadFn = async () => {
      throw new ApiError('network', 0, 'network');
    };
    const result = await runUploadQueue(g.groupId, { upload: offline, scheduleRetry });

    expect(result.stopped).toBe('network');
    expect(await outboxTypes()).toEqual(['expense.created']);
    const row = await stateOf(photo.id);
    expect(row?.state).toBe('queued');
    expect(row?.data.attempts).toBe(1);
    expect(retries).toHaveLength(1);
    expect(retries[0]).toBeGreaterThan(0);
    // The file is kept on the device with the group ID.
    const file = await getDb().blobs.get(photo.id);
    expect(file?.group_id).toBe(g.groupId);
    expect(file?.state).toBe('queued');
  });

  it('queues attachment.added only after the upload succeeded, with the prepared facts', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    let release: () => void = () => undefined;
    const seen: UploadInput[] = [];
    const slow: UploadFn = (input) => {
      seen.push(input);
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const run = runUploadQueue(g.groupId, { upload: slow, scheduleRetry });
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    expect(await outboxTypes()).toEqual(['expense.created']);
    expect((await stateOf(photo.id))?.state).toBe('uploading');
    release();
    const result = await run;

    expect(result.uploaded).toBe(1);
    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['expense.created', 'attachment.added']);
    expect(events[1]).toMatchObject({
      entity_type: 'attachment',
      entity_id: photo.id,
      base_version: 0,
      payload: {
        owner_type: 'expense',
        owner_id: expenseId,
        mime: 'image/webp',
        bytes: photo.data.bytes,
        width: photo.data.width,
        height: photo.data.height,
        sha256: photo.data.sha256,
      },
    });
    expect(seen[0]).toMatchObject({
      groupId: g.groupId,
      attachmentId: photo.id,
      mime: 'image/webp',
      sha256: photo.data.sha256,
    });
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
    expect((await getDb().blobs.get(photo.id))?.state).toBe('uploaded');
  });

  it('uploads a photo picked while an earlier one was still uploading', async () => {
    const expenseId = await pendingExpense(g);
    const first = await photoFor(expenseId, { label: 'first' });
    let release: () => void = () => undefined;
    const sent: string[] = [];
    const slowFirst: UploadFn = (input) => {
      sent.push(input.attachmentId);
      if (input.attachmentId !== first.id) return Promise.resolve();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const run = runUploadQueue(g.groupId, { upload: slowFirst, scheduleRetry });
    await vi.waitFor(() => expect(sent).toEqual([first.id]));

    const second = await photoFor(expenseId, { label: 'second' });
    await runUploadQueue(g.groupId, { upload: slowFirst, scheduleRetry });
    release();
    await run;

    await vi.waitFor(async () => expect((await stateOf(second.id))?.state).toBe('uploaded'));
    expect(sent).toEqual([first.id, second.id]);
    expect((await stateOf(first.id))?.state).toBe('uploaded');
  });

  it('is idempotent across a restart: a photo left uploading uploads again, one event only', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    // A crash left the photo in `uploading`, and maybe the server already holds the file.
    await getDb().attachments.update(photo.id, { state: 'uploading' });
    const upload = vi.fn(ok);

    await runUploadQueue(g.groupId, { upload, scheduleRetry });
    await runUploadQueue(g.groupId, { upload, scheduleRetry });
    await runUploadQueue(g.groupId, { upload, scheduleRetry });

    expect(upload).toHaveBeenCalledTimes(1);
    expect((await outboxTypes()).filter((t) => t === 'attachment.added')).toHaveLength(1);
  });

  it('tries nothing while the device is offline, and puts back a photo a reload left uploading', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    // A reload or a closed tab during an upload attempt left the photo in `uploading`.
    await getDb().attachments.update(photo.id, { state: 'uploading' });
    const upload = vi.fn(ok);
    const offline = () => false;

    const result = await runUploadQueue(g.groupId, { upload, scheduleRetry, isOnline: offline });

    expect(upload).not.toHaveBeenCalled();
    expect(result).toEqual({ uploaded: 0, failed: 0, waiting: 1, stopped: 'network' });
    const row = await stateOf(photo.id);
    expect(row?.state).toBe('queued');
    expect(row?.data.attempts).toBe(0);
    expect(row?.data.retry_at).toBeNull();
    // No timer: the sync engine runs the queue after its first pull when the connection is back.
    expect(retries).toHaveLength(0);
    expect(await outboxTypes()).toEqual(['expense.created']);

    const back = await runUploadQueue(g.groupId, { upload, scheduleRetry, isOnline: () => true });
    expect(back.uploaded).toBe(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
  });

  it('uploads again and queues the same event when the server says the file is missing (S5)', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    // The push of attachment.added came back `invalid` with ATTACHMENT_MISSING.
    await getDb().outbox.update(photo.data.event_id, {
      state: 'rejected',
      error: 'The server does not hold this file.',
      error_code: 'ATTACHMENT_MISSING',
    });
    const upload = vi.fn(ok);
    const result = await runUploadQueue(g.groupId, { upload, scheduleRetry });

    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.uploaded).toBe(1);
    const row = await getDb().outbox.get(photo.data.event_id);
    expect(row).toMatchObject({ state: 'pending', error: null });
    expect(row?.event.type).toBe('attachment.added');
    expect((await outboxTypes()).filter((t) => t === 'attachment.added')).toHaveLength(1);
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
    expect((await getDb().blobs.get(photo.id))?.state).toBe('uploaded');
  });

  it('leaves an attachment.added refused for another reason as it is', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    await getDb().outbox.update(photo.data.event_id, {
      state: 'rejected',
      error: 'x',
      error_code: 'UNKNOWN_REFERENCE',
    });
    const upload = vi.fn(ok);
    await runUploadQueue(g.groupId, { upload, scheduleRetry });
    expect(upload).not.toHaveBeenCalled();
    expect((await getDb().outbox.get(photo.data.event_id))?.state).toBe('rejected');
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
  });

  it('keeps the same event ID when the upload is retried', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, {
      upload: failWith(503, 'storage_unavailable'),
      scheduleRetry,
    });
    await getDb().attachments.update(photo.id, {
      data: { ...photo.data, attempts: 1, retry_at: null },
    });
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    const added = (await outboxEvents()).find((e) => e.type === 'attachment.added');
    expect(added?.id).toBe(photo.data.event_id);
  });

  it('waits while the expense is not in the projection, and while a draft', async () => {
    const draft = await photoFor(await pendingExpense(g), { draft: true });
    const orphan = await photoFor('01900000-0000-7000-8000-000000000001');
    const upload = vi.fn(ok);
    const result = await runUploadQueue(g.groupId, { upload, scheduleRetry });
    expect(upload).not.toHaveBeenCalled();
    expect(result.waiting).toBe(1);
    expect((await stateOf(draft.id))?.state).toBe('draft');
    expect((await stateOf(orphan.id))?.state).toBe('queued');
  });

  it.each([
    ['attachment_too_large', 413, 'too_large'],
    ['unsupported_media_type', 415, 'unsupported'],
    ['attachment_invalid', 422, 'invalid'],
    ['attachment_hash_mismatch', 422, 'invalid'],
    ['attachment_conflict', 409, 'conflict'],
  ] as const)('fails for good on %s (%i) and queues no event', async (code, status, failure) => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    const second = await photoFor(expenseId, { label: 'second' });
    const upload = vi.fn(failWith(status, code));
    const result = await runUploadQueue(g.groupId, { upload, scheduleRetry });

    // A permanent failure of one photo does not stop the next one.
    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.failed).toBe(2);
    const row = await stateOf(photo.id);
    expect(row?.state).toBe('failed');
    expect(row?.data.failure).toBe(failure);
    expect((await stateOf(second.id))?.state).toBe('failed');
    expect(await outboxTypes()).toEqual(['expense.created']);
    expect(retries).toEqual([]);
  });

  it('retries a failed photo from the start after the member taps Try again', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, { upload: failWith(422, 'attachment_invalid'), scheduleRetry });
    await retryPhoto(getDb(), photo.id);
    expect((await stateOf(photo.id))?.state).toBe('queued');
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
  });

  it('keeps a photo waiting with a notice when the instance is full', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    const result = await runUploadQueue(g.groupId, {
      upload: failWith(413, 'instance_full'),
      scheduleRetry,
    });
    expect(result.stopped).toBe('full');
    const row = await stateOf(photo.id);
    expect(row?.state).toBe('queued');
    expect(row?.data.notice).toBe('instance_full');
    expect(retries).toEqual([INSTANCE_FULL_RETRY_MS]);
  });

  it('keeps photos waiting when the group is full, and sends them once the host makes room', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    const second = await photoFor(expenseId, { label: 'second' });
    const full = vi.fn(failWith(413, 'quota_exceeded'));
    const result = await runUploadQueue(g.groupId, { upload: full, scheduleRetry });

    // The same refusal would hit the next photo too, so the run stops at the first.
    expect(full).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ stopped: 'group_full', failed: 0, waiting: 2 });
    expect((await stateOf(photo.id))?.data.notice).toBe('group_full');
    expect((await stateOf(second.id))?.state).toBe('queued');
    expect(retries).toEqual([GROUP_FULL_RETRY_MS]);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + GROUP_FULL_RETRY_MS);
      await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    } finally {
      vi.useRealTimers();
    }
    expect((await stateOf(photo.id))?.state).toBe('uploaded');
    expect((await stateOf(second.id))?.state).toBe('uploaded');
    expect(await outboxTypes()).toEqual([
      'expense.created',
      'attachment.added',
      'attachment.added',
    ]);
  });

  it('sends a photo that an older version failed for a full group, without a Try again', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await getDb().attachments.update(photo.id, {
      state: 'failed',
      data: { ...(await stateOf(photo.id))!.data, failure: 'quota' },
    });
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    const row = await stateOf(photo.id);
    expect(row?.state).toBe('uploaded');
    expect(row?.data.failure).toBeNull();
  });

  it('honours Retry-After on 429 and backs off on 5xx', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, { upload: failWith(429, 'rate_limited', 120), scheduleRetry });
    expect(retries[0]).toBeGreaterThanOrEqual(120_000);
    expect((await stateOf(photo.id))?.state).toBe('queued');

    // Not due yet: the queue does not call the server again.
    const upload = vi.fn(ok);
    await runUploadQueue(g.groupId, { upload, scheduleRetry });
    expect(upload).not.toHaveBeenCalled();

    await getDb().attachments.update(photo.id, { data: { ...photo.data, retry_at: null } });
    await runUploadQueue(g.groupId, {
      upload: failWith(500, 'internal'),
      scheduleRetry,
      random: () => 0,
    });
    expect(retries).toHaveLength(3);
    expect(retries[2]).toBeGreaterThan(0);
    expect((await stateOf(photo.id))?.state).toBe('queued');
  });

  it('leaves photos queued, without a timer, when the token or the PIN is refused', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    for (const [status, code] of [
      [401, 'unauthorized'],
      [403, 'pin_required'],
    ] as const) {
      const result = await runUploadQueue(g.groupId, {
        upload: failWith(status, code),
        scheduleRetry,
      });
      expect(result.stopped).toBe('access');
      expect((await stateOf(photo.id))?.state).toBe('queued');
    }
    expect(retries).toEqual([]);
    expect(await outboxTypes()).toEqual(['expense.created']);
  });

  it('sends the group token and grant to the upload, never in a URL', async () => {
    const expenseId = await pendingExpense(g);
    await getDb().groups.update(g.groupId, { grant: 'grant-value' });
    await photoFor(expenseId);
    const upload = vi.fn(ok);
    await runUploadQueue(g.groupId, { upload, scheduleRetry });
    const input = upload.mock.calls[0]?.[0];
    expect(input?.auth).toMatchObject({ grant: 'grant-value' });
    expect(typeof input?.auth === 'object' ? input.auth.token : '').not.toBe('');
  });

  it('queues nothing when the photo was removed while it uploaded', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    let release: () => void = () => undefined;
    const slow: UploadFn = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const run = runUploadQueue(g.groupId, { upload: slow, scheduleRetry });
    await vi.waitFor(async () => expect((await stateOf(photo.id))?.state).toBe('uploading'));
    await removePhoto({ groupId: g.groupId, memberId: g.ana }, photo.id, null);
    release();
    await run;
    expect(await outboxTypes()).toEqual(['expense.created']);
    expect(await getDb().attachments.get(photo.id)).toBeUndefined();
    expect(await getDb().blobs.get(photo.id)).toBeUndefined();
  });

  it('removes an uploaded photo with attachment.removed and a base version', async () => {
    const expenseId = await pendingExpense(g);
    const photo = await photoFor(expenseId);
    await runUploadQueue(g.groupId, { upload: ok, scheduleRetry });
    await removePhoto({ groupId: g.groupId, memberId: g.ana }, photo.id, { version: 1 });
    const events = await outboxEvents();
    expect(events.at(-1)).toMatchObject({
      type: 'attachment.removed',
      entity_id: photo.id,
      base_version: 1,
    });
    expect(await getDb().blobs.get(photo.id)).toBeUndefined();
  });

  it('stops quietly for a group that is no longer on the device', async () => {
    const upload = vi.fn(ok);
    const result = await runUploadQueue('01900000-0000-7000-8000-0000000000aa', { upload });
    expect(result.uploaded).toBe(0);
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('local cache bound', () => {
  async function put(
    id: string,
    state: 'queued' | 'uploaded' | 'remote',
    size: number,
    viewed: number,
  ) {
    const db = getDb();
    await db.blobs.put({
      attachment_id: id,
      group_id: g.groupId,
      state,
      blob: new Blob([new Uint8Array(size)]),
    });
    await db.attachments.put({
      id,
      group_id: g.groupId,
      owner_id: 'owner',
      state: state === 'queued' ? 'queued' : state,
      data: {
        owner_type: 'expense',
        mime: 'image/webp',
        bytes: size,
        width: 1,
        height: 1,
        sha256: 'a'.repeat(64),
        event_id: id,
        author_member_id: g.ana,
        attempts: 0,
        retry_at: null,
        failure: null,
        notice: null,
        created_at: viewed,
        viewed_at: viewed,
      },
    });
  }

  it('evicts the least recently viewed uploaded files and never a file that waits to upload', async () => {
    await put('old-queued', 'queued', 100, 1);
    await put('old-remote', 'remote', 100, 2);
    await put('mid-uploaded', 'uploaded', 100, 3);
    await put('new-remote', 'remote', 100, 4);

    const removed = await enforceCacheBound(getDb(), { maxBytes: 250 });

    expect(removed).toBe(2);
    const left = (await getDb().blobs.toArray()).map((b) => b.attachment_id).sort();
    expect(left).toEqual(['new-remote', 'old-queued']);
    // The photo rows stay, so the photo loads again on demand.
    expect(await getDb().attachments.get('old-remote')).toBeDefined();
  });

  it('keeps the file that is on screen', async () => {
    await put('a', 'remote', 100, 1);
    await put('b', 'remote', 100, 2);
    await enforceCacheBound(getDb(), { maxBytes: 100, keepId: 'a' });
    expect((await getDb().blobs.toArray()).map((b) => b.attachment_id)).toEqual(['a']);
  });
});
