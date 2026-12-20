import { saveEvent } from '../../sync/outbox';
import {
  ATTACHMENT_MISSING_CODE,
  ATTACHMENT_TOO_LARGE_CODE,
  INSTANCE_FULL_CODE,
  QUOTA_EXCEEDED_CODE,
} from '@balance/schema';
import { uploadAttachment, type UploadFn } from '../../api/attachments';
import { ApiError, groupAuth, type GroupAuth } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb, groupRange } from '../../db/store';
import { loadState } from '../../group/local';
import { backoffDelay } from '../../sync/engine';
import type { AfterPullHook } from '../../sync/rates';
import {
  asPhotoRow,
  buildAttachmentAdded,
  enforceCacheBound,
  payloadOf,
  purgeOldDrafts,
  updatePhoto,
  type PhotoFailure,
  type PhotoNotice,
  type PhotoRow,
} from './photos';

// The upload queue of one group (02 Architecture 9): PUT each waiting file, and only after 200 or
// 201 queue `attachment.added`. Never inside the sync lock, so a slow upload holds up no sync.

export const INSTANCE_FULL_RETRY_MS = 10 * 60 * 1000;

/**
 * A group with no room for files (413 `quota_exceeded`): removing a photo frees none (the file
 * stays for undo), so only the host can raise the limit, and a slow retry then sends the photos.
 */
export const GROUP_FULL_RETRY_MS = 30 * 60 * 1000;

/** Longest `Retry-After` hint the app accepts. */
const RETRY_AFTER_MAX_MS = 10 * 60 * 1000;

/** Seams of the queue, each with a production default. */
export interface QueueDeps {
  db?: BalanceDb;
  upload?: UploadFn;
  now?: () => number;
  /** For the backoff jitter, in [0, 1). */
  random?: () => number;
  /** Default: a timer that runs the queue again. */
  scheduleRetry?: (groupId: string, delayMs: number) => void;
  /** Default: `navigator.onLine`. */
  isOnline?: () => boolean;
}

type Stop = 'network' | 'server' | 'rate' | 'access' | 'full' | 'group_full';

/** What one run did: files taken and refused for good, photos still waiting, why it stopped. */
export interface QueueResult {
  uploaded: number;
  failed: number;
  waiting: number;
  stopped: Stop | null;
}

const EMPTY: QueueResult = { uploaded: 0, failed: 0, waiting: 0, stopped: null };

/** Groups whose queue runs in this tab, those asked again meanwhile, and their retry timers. */
const running = new Set<string>();
const again = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Refusals that fail a photo for good, by status (and code where one status has several). */
const FAILURES: Record<number, PhotoFailure | Record<string, PhotoFailure>> = {
  400: 'rejected',
  409: 'conflict',
  413: { [ATTACHMENT_TOO_LARGE_CODE]: 'too_large' },
  415: 'unsupported',
  422: 'invalid',
};

/** What a waiting photo shows for a stop only the host can end. */
const NOTICES: Partial<Record<Stop, PhotoNotice>> = {
  full: 'instance_full',
  group_full: 'group_full',
};

/** Stop the run and try again later (after `delay`, or on the next kick), or fail for good. */
type Retry = { stop: Stop; delay: number | null } | { failure: PhotoFailure };

function retryOf(error: ApiError, attempts: number, random: () => number): Retry {
  const backoff = backoffDelay(attempts, random);
  if (error.kind !== 'http') return { stop: 'network', delay: backoff };
  const { status, code } = error;
  // The sync engine sees the same refusal; its Held and PIN handling decides what comes next.
  if (status === 401 || status === 403) return { stop: 'access', delay: null };
  if (status === 429) {
    const hint = Math.min((error.retryAfterSeconds ?? 0) * 1000, RETRY_AFTER_MAX_MS);
    return { stop: 'rate', delay: Math.max(hint, backoff) };
  }
  if (status === 413 && code === INSTANCE_FULL_CODE) {
    return { stop: 'full', delay: INSTANCE_FULL_RETRY_MS };
  }
  if (status === 413 && code === QUOTA_EXCEEDED_CODE) {
    return { stop: 'group_full', delay: GROUP_FULL_RETRY_MS };
  }
  const known = FAILURES[status];
  const failure = typeof known === 'object' ? known[code ?? ''] : known;
  // A 5xx, or an answer we do not know (for example 404 from a proxy): a server problem.
  return failure === undefined ? { stop: 'server', delay: backoff } : { failure };
}

function schedule(groupId: string, delayMs: number): void {
  cancelUploadRetry(groupId);
  const timer = setTimeout(() => {
    timers.delete(groupId);
    kickUploads(groupId);
  }, delayMs);
  timers.set(groupId, timer);
}

/** Tests, and a group left on this device. */
export function cancelUploadRetry(groupId: string): void {
  clearTimeout(timers.get(groupId));
  timers.delete(groupId);
}

/** Runs `work` under the group queue's cross-tab lock, or not at all when it is taken. */
async function withTabLock<T>(groupId: string, work: () => Promise<T>): Promise<T | null> {
  const locks =
    typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
  if (locks === undefined) return work();
  return locks.request(`balance-attachment-uploads:${groupId}`, { ifAvailable: true }, (lock) =>
    lock === null ? null : work(),
  );
}

/** The photo and its file move together. */
async function setPhotoState(db: BalanceDb, row: PhotoRow, state: 'queued' | 'uploaded') {
  await db.transaction('rw', ['attachments', 'blobs'], async (tx) => {
    await updatePhoto(tx, row.id, { state, data: { retry_at: null, notice: null, failure: null } });
    const blob = await tx.blobs.get(row.id);
    if (blob !== undefined) await tx.blobs.put({ ...blob, state });
  });
}

/**
 * The file is on the server: mark the photo `uploaded` and queue `attachment.added` in one
 * transaction, only while it still waits (it may have been removed meanwhile). The event ID was
 * fixed at pick time, so a crash never makes two events.
 */
function release(db: BalanceDb, row: PhotoRow, deviceId: string): Promise<boolean> {
  const author = { groupId: row.group_id, deviceId, authorMemberId: row.data.author_member_id };
  const event = buildAttachmentAdded(author, row.id, row.data.event_id, payloadOf(row));
  return db.transaction('rw', ['attachments', 'blobs', 'outbox', 'events'], async (tx) => {
    if (asPhotoRow(await tx.attachments.get(row.id))?.state !== 'uploading') return false;
    await setPhotoState(tx, row, 'uploaded');
    const known =
      (await tx.outbox.get(event.id)) !== undefined ||
      (await tx.events.get(event.id)) !== undefined;
    if (!known) await saveEvent(event, tx);
    return true;
  });
}

/**
 * Requeues photos whose `attachment.added` the server refused with `ATTACHMENT_MISSING` (security
 * review S5: the orphan clean-up took the file). The refused row goes; the file is sent and the
 * same event queued again. A photo without its file here then fails as `missing_file`.
 */
function requeueMissingFiles(db: BalanceDb, groupId: string): Promise<void> {
  return db.transaction('rw', ['outbox', 'attachments', 'blobs'], async (tx) => {
    const refused = (await tx.outbox.select('[group_id+local_order]', groupRange(groupId))).filter(
      (r) =>
        r.state === 'rejected' &&
        r.error_code === ATTACHMENT_MISSING_CODE &&
        r.event.type === 'attachment.added',
    );
    for (const row of refused) {
      await tx.outbox.delete(row.id);
      const photo = asPhotoRow(await tx.attachments.get(row.event.entity_id));
      if (photo?.state === 'uploaded' && photo.data.event_id === row.id) {
        await setPhotoState(tx, photo, 'queued');
      }
    }
  });
}

interface Run {
  db: BalanceDb;
  auth: GroupAuth;
  upload: UploadFn;
  now: () => number;
  random: () => number;
  owners: Awaited<ReturnType<typeof loadState>>;
  deviceId: string;
  result: QueueResult;
  /** The soonest retry. */
  nextDelay: number | null;
}

function later(run: Run, delay: number): void {
  run.nextDelay = Math.min(run.nextDelay ?? delay, delay);
}

/**
 * Uploads one photo and queues its event. One whose owner is not projected yet, or whose retry
 * time has not come, waits. `stop` when the same cause would hit the next photos too.
 */
async function send(run: Run, row: PhotoRow): Promise<'next' | 'stop'> {
  const { db, result } = run;
  const owners = row.data.owner_type === 'expense' ? run.owners.expenses : run.owners.settlements;
  const owner = owners[row.owner_id];
  if (owner === undefined || owner.deleted) return 'next';
  const retryAt = row.data.retry_at;
  if (retryAt !== null && retryAt > run.now()) {
    later(run, retryAt - run.now());
    return 'next';
  }
  const file = await db.blobs.get(row.id);
  if (file === undefined) {
    await updatePhoto(db, row.id, { state: 'failed', data: { failure: 'missing_file' } }, 'queued');
    result.failed += 1;
    return 'next';
  }
  const attempts = row.data.attempts + 1;
  await updatePhoto(db, row.id, { state: 'uploading', data: { attempts } }, 'queued');
  try {
    await run.upload({
      groupId: row.group_id,
      attachmentId: row.id,
      auth: run.auth,
      blob: file.blob,
      mime: row.data.mime,
      sha256: row.data.sha256,
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const retry = retryOf(error, attempts, run.random);
    if ('failure' in retry) {
      const failed = { failure: retry.failure, attempts, retry_at: null };
      await updatePhoto(db, row.id, { state: 'failed', data: failed }, 'uploading');
      result.failed += 1;
      return 'next';
    }
    const waits = {
      attempts,
      retry_at: retry.delay === null ? null : run.now() + retry.delay,
      notice: NOTICES[retry.stop] ?? null,
    };
    await updatePhoto(db, row.id, { state: 'queued', data: waits }, 'uploading');
    result.stopped = retry.stop;
    if (retry.delay !== null) later(run, retry.delay);
    return 'stop';
  }
  if (await release(db, row, run.deviceId)) result.uploaded += 1;
  return 'next';
}

async function drain(db: BalanceDb, groupId: string, deps: QueueDeps): Promise<QueueResult> {
  const now = deps.now ?? (() => Date.now());
  const result: QueueResult = { ...EMPTY };
  const group = await db.groups.get(groupId);
  if (group === undefined) return result;

  await purgeOldDrafts(db, groupId, now());
  await requeueMissingFiles(db, groupId);
  // Nothing else holds the lock now, so a photo in `uploading` is a leftover of a closed tab. A
  // photo that an older app version failed for a full group waits again, like a new refusal.
  const rows = (await db.attachments.select('group_id', groupId)).flatMap((r) => {
    const row = asPhotoRow(r);
    if (row?.state === 'failed' && row.data.failure === 'quota') {
      const data = { ...row.data, failure: null, notice: 'group_full' as const };
      return [{ ...row, state: 'queued' as const, data }];
    }
    const waits = row?.state === 'uploading' || row?.state === 'queued';
    return waits ? [{ ...row, state: 'queued' as const }] : [];
  });
  await db.attachments.bulkPut(rows);
  if (rows.length === 0) return result;
  // With no connection: no attempt and no timer, so a photo never reads `uploading` offline.
  // The sync engine runs the queue again after its first pull when the connection is back.
  const online = deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine);
  if (!online()) return { ...result, waiting: rows.length, stopped: 'network' };

  const run: Run = {
    db,
    auth: groupAuth(group),
    upload: deps.upload ?? uploadAttachment,
    now,
    random: deps.random ?? Math.random,
    owners: await loadState(groupId, db),
    deviceId: await getDeviceId(db),
    result,
    nextDelay: null,
  };
  rows.sort((a, b) => a.data.created_at - b.data.created_at);
  for (const row of rows) {
    if ((await send(run, row)) === 'stop') break;
  }
  result.waiting = rows.length - result.uploaded - result.failed;
  if (result.uploaded > 0) await enforceCacheBound(db);
  if (run.nextDelay !== null) (deps.scheduleRetry ?? schedule)(groupId, run.nextDelay);
  return result;
}

/**
 * Runs the upload queue of one group once. Network errors, 5xx and 429 keep a photo queued with a
 * backoff; 413, 415, 422, 409 and 400 fail it for good; a full instance or group keeps it queued
 * with a notice; 401 and 403 leave it queued. Offline it only tidies up. Safe to run twice and
 * after a crash: the server treats the same ID and hash as a no-op, and the event ID is fixed.
 */
export async function runUploadQueue(groupId: string, deps: QueueDeps = {}): Promise<QueueResult> {
  // A photo picked during a run is not in that run's list: run once more after it.
  if (running.has(groupId)) {
    again.add(groupId);
    return EMPTY;
  }
  running.add(groupId);
  try {
    return (await withTabLock(groupId, () => drain(deps.db ?? getDb(), groupId, deps))) ?? EMPTY;
  } finally {
    running.delete(groupId);
    if (again.delete(groupId)) kickUploads(groupId, deps);
  }
}

/** Starts the queue of a group in the background. */
export function kickUploads(groupId: string, deps: QueueDeps = {}): void {
  void runUploadQueue(groupId, deps).catch(() => undefined);
}

/** Starts the upload queue after the sync engine's other after-pull hook; never throws. */
export function withUploads(hook: AfterPullHook, deps: QueueDeps = {}): AfterPullHook {
  return async (ctx) => {
    await hook(ctx);
    kickUploads(ctx.groupId, { db: ctx.db, ...deps });
  };
}
