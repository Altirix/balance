import {
  ATTACHMENT_MISSING_CODE,
  ATTACHMENT_TOO_LARGE_CODE,
  ClientEvent,
  INSTANCE_FULL_CODE,
  QUOTA_EXCEEDED_CODE,
} from '@balance/schema';
import { uploadAttachment, type UploadFn } from '../../api/attachments';
import { ApiError, type GroupAuth } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadState } from '../../group/local';
import { backoffDelay } from '../../sync/engine';
import type { AfterPullHook } from '../../sync/rates';
import { setPendingCount } from '../../state/sync-status';
import { enforceCacheBound } from './cache';
import { INSTANCE_FULL_RETRY_MS, RETRY_AFTER_MAX_MS, UPLOAD_LOCK_PREFIX } from './constants';
import { buildAttachmentAdded } from './events';
import { purgeOldDrafts } from './local';
import { asPhotoRow, type PhotoFailure, type PhotoMeta, type PhotoRow } from './types';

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

function browserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** What one run did, for tests and the screen. */
export interface QueueResult {
  /** Files the server took in this run. */
  uploaded: number;
  /** Files refused for good in this run. */
  failed: number;
  /** Photos that still wait for a later run. */
  waiting: number;
  /** The run stopped early: no connection, a server error, a rate limit, or no access. */
  stopped: 'network' | 'server' | 'rate' | 'access' | 'full' | null;
}

const EMPTY: QueueResult = { uploaded: 0, failed: 0, waiting: 0, stopped: null };

/** Groups whose queue runs in this tab now. */
const running = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Maps a refusal code of the upload route to the reason the member sees. */
function failureOf(error: ApiError): PhotoFailure | null {
  if (error.kind !== 'http') return null;
  switch (error.status) {
    case 413:
      if (error.code === QUOTA_EXCEEDED_CODE) return 'quota';
      if (error.code === ATTACHMENT_TOO_LARGE_CODE) return 'too_large';
      return null;
    case 415:
      return 'unsupported';
    case 422:
      return 'invalid';
    case 409:
      return 'conflict';
    case 400:
      return 'rejected';
    default:
      return null;
  }
}

function defaultSchedule(groupId: string, delayMs: number): void {
  const old = timers.get(groupId);
  if (old !== undefined) clearTimeout(old);
  timers.set(
    groupId,
    setTimeout(() => {
      timers.delete(groupId);
      void runUploadQueue(groupId).catch(() => undefined);
    }, delayMs),
  );
}

/** Cancel the pending retry timer of a group (tests, and a group left on this device). */
export function cancelUploadRetry(groupId: string): void {
  const t = timers.get(groupId);
  if (t !== undefined) clearTimeout(t);
  timers.delete(groupId);
}

async function withTabLock<T>(groupId: string, work: () => Promise<T>): Promise<T | null> {
  const locks =
    typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
  if (locks === undefined) return work();
  return locks.request(`${UPLOAD_LOCK_PREFIX}${groupId}`, { ifAvailable: true }, async (lock) =>
    lock === null ? null : work(),
  );
}

/**
 * Writes `attachment.added` to the outbox and marks the photo `uploaded`, in one transaction,
 * and only when the photo still exists (the member may have removed it, or left the group, while
 * the file went up). The event ID was fixed at pick time, so a run that crashed after this
 * transaction or before it never makes two events.
 */
async function release(db: BalanceDb, row: PhotoRow, deviceId: string): Promise<boolean> {
  const { data } = row;
  const event = buildAttachmentAdded(
    { groupId: row.group_id, deviceId, authorMemberId: data.author_member_id },
    row.id,
    data.event_id,
    {
      owner_type: data.owner_type,
      owner_id: row.owner_id,
      mime: data.mime,
      bytes: data.bytes,
      width: data.width,
      height: data.height,
      sha256: data.sha256,
    },
  );
  const valid = ClientEvent.parse(event);
  return db.transaction('rw', ['attachments', 'blobs', 'outbox', 'events'], async (tx) => {
    const now = asPhotoRow(await tx.attachments.get(row.id));
    if (now === null || now.state !== 'uploading') return false;
    await tx.attachments.put({
      ...now,
      state: 'uploaded',
      data: { ...now.data, retry_at: null, notice: null, failure: null },
    });
    const blob = await tx.blobs.get(row.id);
    if (blob !== undefined) await tx.blobs.put({ ...blob, state: 'uploaded' });
    const known =
      (await tx.outbox.get(valid.id)) !== undefined ||
      (await tx.events.get(valid.id as never)) !== undefined;
    if (!known) {
      const last = await tx.outbox
        .where('[group_id+local_order]')
        .between([valid.group_id, 0], [valid.group_id, Number.MAX_SAFE_INTEGER], true, true)
        .last();
      await tx.outbox.add({
        id: valid.id,
        group_id: valid.group_id,
        local_order: (last?.local_order ?? 0) + 1,
        state: 'pending',
        error: null,
        event: valid,
      });
    }
    return true;
  });
}

/**
 * Puts photos back in the upload queue whose `attachment.added` the server refused with
 * `ATTACHMENT_MISSING` (M3 security review, S5): the server does not hold the file, for
 * example because the event went out more than a day after the upload and the orphan clean up
 * took the file. In one transaction, for each such outbox row of the group: the row leaves the
 * outbox, and the photo and its file go back to `queued`. The next upload sends the file again
 * and `release` queues the same event (same ID) again. A photo without its file on this device
 * then fails as `missing_file`, as any queued photo does. Returns the photos put back.
 */
async function requeueMissingFiles(db: BalanceDb, groupId: string): Promise<number> {
  return db.transaction('rw', ['outbox', 'attachments', 'blobs'], async (tx) => {
    const refused = await tx.outbox
      .where('[group_id+local_order]')
      .between([groupId, 0], [groupId, Number.MAX_SAFE_INTEGER], true, true)
      .filter(
        (r) =>
          r.state === 'rejected' &&
          r.error_code === ATTACHMENT_MISSING_CODE &&
          r.event.type === 'attachment.added',
      )
      .toArray();
    let count = 0;
    for (const row of refused) {
      await tx.outbox.delete(row.id);
      const photo = asPhotoRow(await tx.attachments.get(row.event.entity_id));
      if (photo === null || photo.state !== 'uploaded' || photo.data.event_id !== row.id) continue;
      await tx.attachments.put({
        ...photo,
        state: 'queued',
        data: { ...photo.data, retry_at: null, notice: null, failure: null },
      });
      const blob = await tx.blobs.get(photo.id);
      if (blob !== undefined) await tx.blobs.put({ ...blob, state: 'queued' });
      count += 1;
    }
    return count;
  });
}

async function update(
  db: BalanceDb,
  id: string,
  state: PhotoRow['state'],
  change: Partial<PhotoMeta>,
  from: PhotoRow['state'] = 'uploading',
): Promise<void> {
  await db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || row.state !== from) return;
    await tx.attachments.put({ ...row, state, data: { ...row.data, ...change } });
  });
}

/**
 * Runs the upload queue of one group once (02 Architecture 9). For each stored photo that waits:
 * PUT the file, and only after 200 or 201 queue `attachment.added` through the outbox. An event
 * the server refused because it does not hold the file puts its photo back first (S5). Network
 * errors, 5xx and 429 keep the photo queued with a backoff; 413, 415, 422 and 409 fail it for
 * good; a full instance keeps it queued with a notice; 401 and 403 leave it queued (the sync
 * engine finds out the same and stops, and its Held and PIN handling decides what comes next).
 * With no connection it only tidies up (old drafts, refused events, a photo left `uploading` by a
 * closed tab) and tries nothing. Safe to run twice at once and after a crash: the server treats
 * the same ID and hash as a no-op, and the event ID is fixed.
 */
export async function runUploadQueue(groupId: string, deps: QueueDeps = {}): Promise<QueueResult> {
  const db = deps.db ?? getDb();
  if (running.has(groupId)) return EMPTY;
  running.add(groupId);
  try {
    const out = await withTabLock(groupId, () => drain(db, groupId, deps));
    return out ?? EMPTY;
  } finally {
    running.delete(groupId);
  }
}

/** The queued photos of a group, oldest first. */
async function queuedRows(db: BalanceDb, groupId: string): Promise<PhotoRow[]> {
  const rows: PhotoRow[] = [];
  await db.attachments
    .where('group_id')
    .equals(groupId)
    .each((r) => {
      const row = asPhotoRow(r);
      if (row?.state === 'queued') rows.push(row);
    });
  return rows.sort((a, b) => a.data.created_at - b.data.created_at);
}

/** One run of the queue: what every photo needs, and what the run found so far. */
interface Run {
  db: BalanceDb;
  groupId: string;
  auth: GroupAuth;
  upload: NonNullable<QueueDeps['upload']>;
  now: () => number;
  random: () => number;
  result: QueueResult;
  state: Awaited<ReturnType<typeof loadState>>;
  deviceId: string;
  /** The soonest retry, for the timer. */
  nextDelay: number | null;
}

function later(run: Run, delay: number): void {
  run.nextDelay = run.nextDelay === null ? delay : Math.min(run.nextDelay, delay);
}

/** What to do after a failed upload: try again later (and stop the run), or give the photo up. */
type Retry =
  | { kind: 'back'; stop: QueueResult['stopped']; delay: number | null }
  | { kind: 'fail'; failure: NonNullable<ReturnType<typeof failureOf>> };

function retryOf(error: ApiError, attempts: number, random: () => number): Retry {
  const back = (stop: QueueResult['stopped'], delay: number | null): Retry => ({
    kind: 'back',
    stop,
    delay,
  });
  if (error.kind === 'network' || error.kind === 'response') {
    return back('network', backoffDelay(attempts, random));
  }
  if (error.status === 401 || error.status === 403) return back('access', null);
  if (error.status === 429) {
    const hint = Math.min((error.retryAfterSeconds ?? 0) * 1000, RETRY_AFTER_MAX_MS);
    return back('rate', Math.max(hint, backoffDelay(attempts, random)));
  }
  if (error.status === 413 && error.code === INSTANCE_FULL_CODE) {
    return back('full', INSTANCE_FULL_RETRY_MS);
  }
  if (error.status >= 500) return back('server', backoffDelay(attempts, random));
  const failure = failureOf(error);
  // An answer we do not know (for example 404 from a proxy). Treat it as a server problem.
  if (failure === null) return back('server', backoffDelay(attempts, random));
  return { kind: 'fail', failure };
}

/** A failed upload: the photo is given up, or waits for a retry and stops the run. */
async function afterUploadError(
  run: Run,
  row: PhotoRow,
  attempts: number,
  error: ApiError,
): Promise<'next' | 'stop'> {
  const retry = retryOf(error, attempts, run.random);
  if (retry.kind === 'fail') {
    await update(run.db, row.id, 'failed', { failure: retry.failure, attempts, retry_at: null });
    run.result.failed += 1;
    return 'next';
  }
  await update(run.db, row.id, 'queued', {
    attempts,
    retry_at: retry.delay === null ? null : run.now() + retry.delay,
    notice: retry.stop === 'full' ? 'instance_full' : null,
  });
  run.result.stopped = retry.stop;
  if (retry.delay !== null) later(run, retry.delay);
  return 'stop';
}

/**
 * Uploads one photo and queues its event. A photo whose owner is not in the projection yet, or
 * whose retry time has not come, waits. Returns `stop` when the same cause would hit the next
 * photos too: they stay queued.
 */
async function sendRow(run: Run, row: PhotoRow): Promise<'next' | 'stop'> {
  const { db, result } = run;
  // The event needs its expense or settlement in the projection. Until then the photo waits.
  const owner = row.data.owner_type === 'expense' ? run.state.expenses : run.state.settlements;
  const ownerRecord = owner[row.owner_id];
  if (ownerRecord === undefined || ownerRecord.deleted) return 'next';
  if (row.data.retry_at !== null && row.data.retry_at > run.now()) {
    later(run, row.data.retry_at - run.now());
    return 'next';
  }
  const file = await db.blobs.get(row.id);
  if (file === undefined) {
    await update(db, row.id, 'failed', { failure: 'missing_file' }, 'queued');
    result.failed += 1;
    return 'next';
  }
  const attempts = row.data.attempts + 1;
  await update(db, row.id, 'uploading', { attempts }, 'queued');
  try {
    await run.upload({
      groupId: run.groupId,
      attachmentId: row.id,
      auth: run.auth,
      blob: file.blob,
      mime: row.data.mime,
      sha256: row.data.sha256,
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return afterUploadError(run, row, attempts, error);
  }
  if (await release(db, row, run.deviceId)) result.uploaded += 1;
  return 'next';
}

async function drain(db: BalanceDb, groupId: string, deps: QueueDeps): Promise<QueueResult> {
  const upload = deps.upload ?? uploadAttachment;
  const now = deps.now ?? (() => Date.now());
  const random = deps.random ?? Math.random;
  const schedule = deps.scheduleRetry ?? defaultSchedule;
  const isOnline = deps.isOnline ?? browserOnline;
  const result: QueueResult = { ...EMPTY };

  const group = await db.groups.get(groupId);
  if (group === undefined) return result;
  const auth: GroupAuth = { token: group.token, grant: group.grant ?? null };

  await purgeOldDrafts(db, groupId, now());
  await requeueMissingFiles(db, groupId);
  // Nothing else holds the lock now, so a photo in `uploading` is a leftover of a closed tab.
  await db.attachments
    .where('group_id')
    .equals(groupId)
    .and((r) => r.state === 'uploading')
    .modify({ state: 'queued' });

  const rows = await queuedRows(db, groupId);
  if (rows.length === 0) return result;
  // With no connection, no attempt and no timer: a photo never reads `uploading` while offline,
  // so a reload or a closed tab cannot leave it there. The sync engine runs the queue again after
  // its first pull when the connection is back (`withUploads`).
  if (!isOnline()) {
    result.waiting = rows.length;
    result.stopped = 'network';
    return result;
  }

  const run: Run = {
    db,
    groupId,
    auth,
    upload,
    now,
    random,
    result,
    state: await loadState(groupId, db),
    deviceId: await getDeviceId(db),
    nextDelay: null,
  };
  for (const row of rows) {
    if ((await sendRow(run, row)) === 'stop') break;
  }

  result.waiting = rows.length - result.uploaded - result.failed;
  if (result.uploaded > 0) {
    setPendingCount(await db.outbox.where('state').anyOf(['pending', 'sending', 'error']).count());
    await enforceCacheBound(db, { now: now() });
  }
  if (run.nextDelay !== null) schedule(groupId, run.nextDelay);
  return result;
}

/**
 * The sync engine hook (`afterPull`): starts the upload queue in the background after a pull. The
 * queue never runs inside the sync lock, so a slow upload cannot hold up pushes and pulls. It
 * must not throw.
 */
function createUploadHook(deps: QueueDeps = {}): AfterPullHook {
  return async ({ groupId, db }) => {
    void runUploadQueue(groupId, { db, ...deps }).catch(() => undefined);
  };
}

/** Starts the queue for a group now (after a photo is picked, or a retry tap). */
export function kickUploads(groupId: string, deps: QueueDeps = {}): void {
  void runUploadQueue(groupId, deps).catch(() => undefined);
}

/**
 * Adds the upload queue to an existing after-pull hook (the rate hook), so the engine runs one
 * hook. The other hook runs first and keeps its own error handling; the queue starts in the
 * background.
 */
export function withUploads(hook: AfterPullHook, deps: QueueDeps = {}): AfterPullHook {
  const uploads = createUploadHook(deps);
  return async (ctx) => {
    await hook(ctx);
    await uploads(ctx);
  };
}
