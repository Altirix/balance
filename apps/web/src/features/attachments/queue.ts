import {
  ATTACHMENT_MISSING_CODE,
  ATTACHMENT_TOO_LARGE_CODE,
  INSTANCE_FULL_CODE,
  QUOTA_EXCEEDED_CODE,
} from '@balance/schema';
import { uploadAttachment, type UploadFn } from '../../api/attachments';
import { ApiError, type GroupAuth } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { groupRange, loadState } from '../../group/local';
import { backoffDelay } from '../../sync/engine';
import type { AfterPullHook } from '../../sync/rates';
import { saveEvent } from '../expenses/save';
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

/*
 * The upload queue of one group (02 Architecture 9). For each stored photo that waits: PUT the
 * file, and only after 200 or 201 queue `attachment.added` through the outbox. It never runs
 * inside the sync lock, so a slow upload cannot hold up pushes and pulls.
 */

/** Wait before the next try when the instance storage is full, in milliseconds. */
export const INSTANCE_FULL_RETRY_MS = 10 * 60 * 1000;

/**
 * Wait before the next try when the group has no room for more files (413 `quota_exceeded`), in
 * milliseconds. Removing a photo never frees room (the file stays for undo), so only the host can
 * make room by raising the group limit: a slow retry then sends the photos on its own.
 */
export const GROUP_FULL_RETRY_MS = 30 * 60 * 1000;

/** Longest wait for a `Retry-After` hint that the app accepts, in milliseconds. */
const RETRY_AFTER_MAX_MS = 10 * 60 * 1000;

/** Seams of the queue. Every field has a production default. */
export interface QueueDeps {
  db?: BalanceDb;
  upload?: UploadFn;
  now?: () => number;
  /** Random numbers in [0, 1) for the backoff jitter. */
  random?: () => number;
  /** Called with the delay when a retry is wanted. Default: a timer that runs the queue again. */
  scheduleRetry?: (groupId: string, delayMs: number) => void;
  /** False when the device has no connection. Default: `navigator.onLine`. */
  isOnline?: () => boolean;
}

type Stop = 'network' | 'server' | 'rate' | 'access' | 'full' | 'group_full';

/** What one run did, for tests and the screen. */
export interface QueueResult {
  /** Files the server took in this run. */
  uploaded: number;
  /** Files refused for good in this run. */
  failed: number;
  /** Photos that still wait for a later run. */
  waiting: number;
  /**
   * The run stopped early: no connection, a server error, a rate limit, no access, a full server,
   * or a group with no room for more files.
   */
  stopped: Stop | null;
}

const EMPTY: QueueResult = { uploaded: 0, failed: 0, waiting: 0, stopped: null };

/** Groups whose queue runs in this tab now, and their retry timers. */
const running = new Set<string>();
/** Groups asked to run while their queue was running: it runs again when that run ends. */
const again = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Refusals that fail a photo for good, by HTTP status (and error code where one status has several). */
const FAILURES: Record<number, PhotoFailure | Record<string, PhotoFailure>> = {
  400: 'rejected',
  409: 'conflict',
  413: { [ATTACHMENT_TOO_LARGE_CODE]: 'too_large' },
  415: 'unsupported',
  422: 'invalid',
};

/** What a waiting photo shows for a stop that only the host can end. */
const NOTICES: Partial<Record<Stop, PhotoNotice>> = {
  full: 'instance_full',
  group_full: 'group_full',
};

/** After a failed upload: try again later and stop the run (with a delay, or none), or fail. */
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

/** Cancel the pending retry timer of a group (tests, and a group left on this device). */
export function cancelUploadRetry(groupId: string): void {
  clearTimeout(timers.get(groupId));
  timers.delete(groupId);
}

/** Runs `work` under the cross-tab lock of the group's queue, or not at all when it is taken. */
async function withTabLock<T>(groupId: string, work: () => Promise<T>): Promise<T | null> {
  const locks =
    typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
  if (locks === undefined) return work();
  return locks.request(`balance-attachment-uploads:${groupId}`, { ifAvailable: true }, (lock) =>
    lock === null ? null : work(),
  );
}

/** Queued, uploading or uploaded: the photo and its file move together. */
async function setPhotoState(db: BalanceDb, row: PhotoRow, state: 'queued' | 'uploaded') {
  await db.transaction('rw', ['attachments', 'blobs'], async (tx) => {
    await updatePhoto(tx, row.id, () => ({
      state,
      data: { retry_at: null, notice: null, failure: null },
    }));
    const blob = await tx.blobs.get(row.id);
    if (blob !== undefined) await tx.blobs.put({ ...blob, state });
  });
}

/**
 * The file is on the server: mark the photo `uploaded` and queue `attachment.added`, in one
 * transaction and only while the photo still waits for it (the member may have removed it, or
 * left the group, meanwhile). The event ID was fixed at pick time, so a run that crashed before
 * or after this never makes two events.
 */
function release(db: BalanceDb, row: PhotoRow, deviceId: string): Promise<boolean> {
  const author = { groupId: row.group_id, deviceId, authorMemberId: row.data.author_member_id };
  const event = buildAttachmentAdded(author, row.id, row.data.event_id, payloadOf(row));
  return db.transaction('rw', ['attachments', 'blobs', 'outbox', 'events'], async (tx) => {
    if (asPhotoRow(await tx.attachments.get(row.id))?.state !== 'uploading') return false;
    await setPhotoState(tx, row, 'uploaded');
    const known =
      (await tx.outbox.get(event.id)) !== undefined ||
      (await tx.events.get(event.id as never)) !== undefined;
    if (!known) await saveEvent(event, tx);
    return true;
  });
}

/**
 * Puts photos back in the queue whose `attachment.added` the server refused with
 * `ATTACHMENT_MISSING` (M3 security review, S5): the server does not hold the file, for example
 * because the event went out more than a day after the upload and the orphan clean up took it.
 * The refused outbox row goes; the next upload sends the file again and `release` queues the
 * same event again. A photo without its file here then fails as `missing_file`.
 */
function requeueMissingFiles(db: BalanceDb, groupId: string): Promise<void> {
  return db.transaction('rw', ['outbox', 'attachments', 'blobs'], async (tx) => {
    const refused = await tx.outbox
      .where('[group_id+local_order]')
      .between(...groupRange(groupId))
      .filter(
        (r) =>
          r.state === 'rejected' &&
          r.error_code === ATTACHMENT_MISSING_CODE &&
          r.event.type === 'attachment.added',
      )
      .toArray();
    for (const row of refused) {
      await tx.outbox.delete(row.id);
      const photo = asPhotoRow(await tx.attachments.get(row.event.entity_id));
      if (photo?.state === 'uploaded' && photo.data.event_id === row.id) {
        await setPhotoState(tx, photo, 'queued');
      }
    }
  });
}

/** One run of the queue: what every photo needs, and what the run found so far. */
interface Run {
  db: BalanceDb;
  auth: GroupAuth;
  upload: UploadFn;
  now: () => number;
  random: () => number;
  owners: Awaited<ReturnType<typeof loadState>>;
  deviceId: string;
  result: QueueResult;
  /** The soonest retry, for the timer. */
  nextDelay: number | null;
}

function later(run: Run, delay: number): void {
  run.nextDelay = Math.min(run.nextDelay ?? delay, delay);
}

/**
 * Uploads one photo and queues its event. A photo whose owner is not in the projection yet, or
 * whose retry time has not come, waits. Returns `stop` when the same cause would hit the next
 * photos too: they stay queued.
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
    await updatePhoto(
      db,
      row.id,
      () => ({ state: 'failed', data: { failure: 'missing_file' } }),
      'queued',
    );
    result.failed += 1;
    return 'next';
  }
  const attempts = row.data.attempts + 1;
  await updatePhoto(db, row.id, () => ({ state: 'uploading', data: { attempts } }), 'queued');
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
      await updatePhoto(db, row.id, () => ({ state: 'failed', data: failed }), 'uploading');
      result.failed += 1;
      return 'next';
    }
    const waits = {
      attempts,
      retry_at: retry.delay === null ? null : run.now() + retry.delay,
      notice: NOTICES[retry.stop] ?? null,
    };
    await updatePhoto(db, row.id, () => ({ state: 'queued', data: waits }), 'uploading');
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
  const rows = (await db.attachments.where('group_id').equals(groupId).toArray()).flatMap((r) => {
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
    auth: { token: group.token, grant: group.grant ?? null },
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
 * Runs the upload queue of one group once. Network errors, 5xx and 429 keep a photo queued with
 * a backoff; 413, 415, 422, 409 and 400 fail it for good; a full instance or a full group keeps it
 * queued with a notice; 401 and 403 leave it queued. With no connection it only tidies up (old drafts, refused
 * events, a photo left `uploading` by a closed tab). Safe to run twice at once and after a crash:
 * the server treats the same ID and hash as a no-op, and the event ID is fixed. Asked again while
 * it runs, it runs once more when the current run ends.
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

/** Starts the queue for a group now, in the background (a photo picked, a retry tap). */
export function kickUploads(groupId: string, deps: QueueDeps = {}): void {
  void runUploadQueue(groupId, deps).catch(() => undefined);
}

/**
 * Adds the upload queue to the sync engine's after-pull hook. The other hook runs first and keeps
 * its own error handling; the queue starts in the background and never throws.
 */
export function withUploads(hook: AfterPullHook, deps: QueueDeps = {}): AfterPullHook {
  return async (ctx) => {
    await hook(ctx);
    kickUploads(ctx.groupId, { db: ctx.db, ...deps });
  };
}
