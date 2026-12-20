import type { ClientEvent } from '@balance/schema';
import { ApiError, createGroup as createGroupCall, type CreateGroupResult } from '../../api/client';
import { getDb, type BalanceDb, type OutboxRow } from '../../db/store';
import { inBackground } from '../../app/background';
import { loadOutbox, saveGroup, toStoredEvent } from '../../group/local';
import { appendToOutbox, countWaiting, refreshPendingCount } from '../../sync/outbox';
import { SyncEngine, type RunResult } from '../../sync/engine';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import type { UploadFn } from '../../api/attachments';
import { asPhotoRow, queueRestoredPhotos } from '../attachments/photos';
import { runUploadQueue } from '../attachments/queue';
import type { ImportPlan } from './plan';

/** Sync rounds before a stall; wait while another engine holds the lock; progress interval. */
const MAX_ROUNDS = 600;
const BUSY_WAIT_MS = 500;
const PROGRESS_MS = 400;

/** The import could not finish; at stage `send` the group exists. `code`: the server's refusal. */
export class ImportError extends Error {
  constructor(
    readonly stage: 'create' | 'send',
    readonly code: string | null = null,
  ) {
    super(`Import failed at stage ${stage}`);
    this.name = 'ImportError';
  }
}

/** Calls that an import makes. Production values are the defaults; tests pass fakes. */
export interface ImportDeps {
  readonly db?: BalanceDb;
  readonly createGroup?: (
    token: string,
    events: readonly ClientEvent[],
  ) => Promise<CreateGroupResult>;
  /** Default: a sync engine with no stream and no pill. */
  readonly syncRound?: (groupId: string, db: BalanceDb) => Promise<RunResult>;
  readonly wait?: (ms: number) => Promise<void>;
}

export async function defaultSyncRound(groupId: string, db: BalanceDb): Promise<RunResult> {
  const engine = new SyncEngine({ groupId, db, reportStatus: false, stream: null, target: null });
  try {
    return await engine.syncNow('manual');
  } finally {
    engine.stop();
  }
}

export function sendDeps(deps: ImportDeps) {
  return {
    db: deps.db ?? getDb(),
    syncRound: deps.syncRound ?? defaultSyncRound,
    wait: deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))),
  };
}

type Progress = (sent: number, total: number) => void;

/** Outbox rows refused for good, still waiting, and a refusal code (`RATE_UNAVAILABLE` first). */
interface OutboxTally {
  readonly refused: number;
  readonly waiting: number;
  readonly code: string | null;
}

/**
 * The one batch-send loop of the restores and the import: sync rounds until no outbox row of the
 * group waits, with `onProgress(sent, total)` on a timer. Every row goes out in order, but only
 * rows in `scope` count. Throws `ImportError('send')` when a round fails or the engine stalls.
 */
export async function syncOutbox(
  groupId: string,
  progress: { readonly total: number; readonly onProgress: Progress },
  deps: ReturnType<typeof sendDeps>,
  scope: (row: OutboxRow) => boolean = () => true,
): Promise<OutboxTally> {
  const { db, syncRound, wait } = deps;
  const tally = async (): Promise<OutboxTally> => {
    const rows = (await loadOutbox(groupId, db)).filter(scope);
    const codes = rows.filter((r) => r.state === 'rejected').map((r) => r.error_code ?? null);
    return {
      refused: codes.length,
      waiting: rows.filter((r) => r.state !== 'rejected' && r.state !== 'confirmed').length,
      code: codes.includes(RATE_UNAVAILABLE_CODE) ? RATE_UNAVAILABLE_CODE : (codes[0] ?? null),
    };
  };
  const { total, onProgress } = progress;
  const report = async () => onProgress(Math.max(0, total - (await tally()).waiting), total);
  const timer = setInterval(() => inBackground(report()), PROGRESS_MS);
  try {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      if ((await countWaiting(groupId, db)) === 0) break;
      const result = await syncRound(groupId, db);
      if (result === 'busy') await wait(BUSY_WAIT_MS);
      else if (result !== 'done') throw new ImportError('send');
    }
  } finally {
    clearInterval(timer);
  }
  const end = await tally();
  await refreshPendingCount(db);
  onProgress(Math.max(0, total - end.waiting - end.refused), total);
  return end;
}

/**
 * Makes the new group of a restore (`POST /v1/groups` with the create events and a token made
 * here), saves it, and replays every other event through the outbox, so the server judges each.
 * Throws `ImportError`. After stage `send` the same plan and token continue: same event IDs.
 */
export async function runImport(
  plan: {
    readonly groupId: string;
    readonly create: readonly ClientEvent[];
    readonly replay: readonly ClientEvent[];
  },
  token: string,
  onProgress: Progress = () => {},
  deps: ImportDeps = {},
): Promise<OutboxTally & { readonly groupId: string }> {
  const send = sendDeps(deps);
  const createGroup = deps.createGroup ?? createGroupCall;
  let created: CreateGroupResult;
  try {
    created = await createGroup(token, plan.create);
  } catch (err) {
    throw new ImportError('create', err instanceof ApiError ? err.code : null);
  }
  const stored = plan.create.map((event, index) =>
    toStoredEvent(
      event,
      created.seqById.get(event.id) ?? index + 1,
      created.serverById.get(event.id),
    ),
  );
  const first = stored[0];
  const group = first?.type === 'group.created' ? first.payload : null;
  await saveGroup(
    {
      groupId: plan.groupId,
      token,
      name: group?.name ?? '',
      baseCurrency: group?.base_currency ?? '',
      events: stored,
      cursorSeq: Math.max(...stored.map((e) => e.seq)),
      selectedMemberId: null,
    },
    send.db,
  );
  await appendToOutbox(send.db, plan.groupId, plan.replay);
  await refreshPendingCount(send.db);
  const total = plan.replay.length;
  const tally = await syncOutbox(plan.groupId, { total, onProgress }, send);
  return { groupId: plan.groupId, ...tally };
}

/**
 * Sends a `planReplace` restore through the outbox in order; a retry with the same plan queues
 * only what the outbox does not hold yet. Throws `ImportError('send')` when a round fails.
 */
export async function replaceGroup(
  plan: {
    readonly groupId: string;
    readonly before: readonly ClientEvent[];
    readonly batch: readonly ClientEvent[];
    readonly after: readonly ClientEvent[];
  },
  onProgress: Progress = () => {},
  deps: ImportDeps = {},
): Promise<OutboxTally> {
  const send = sendDeps(deps);
  const events = [...plan.before, ...plan.batch, ...plan.after];
  const held = await send.db.outbox.bulkGet(events.map((e): string => e.id));
  await appendToOutbox(
    send.db,
    plan.groupId,
    events.filter((_, i) => held[i] === undefined),
  );
  await refreshPendingCount(send.db);
  const ids = new Set<string>(events.map((e) => e.id));
  return syncOutbox(plan.groupId, { total: events.length, onProgress }, send, (row) =>
    ids.has(row.id),
  );
}

/** Longest wait for a photo, in ms: the upload budget refills over a minute, so rate limits pass. */
const PHOTO_STALL_MS = 3 * 60 * 1000;

/** Stops of the upload queue that the restore waits out. The others wait for the background queue. */
const WAIT_OUT = new Set<string | null>(['rate', 'server', null]);

/**
 * What became of the photos: on the server with `attachment.added` confirmed, refused for good,
 * waiting for room on the server (they go once the host raises the limit), or still waiting.
 */
interface PhotoRestoreTally {
  readonly restored: number;
  readonly refused: number;
  readonly noRoom: number;
  readonly waiting: number;
}

interface PhotoRestoreDeps extends ImportDeps {
  readonly upload?: UploadFn;
  readonly now?: () => number;
}

/** Wait before the next upload run: to the latest retry time when the queue stopped, else the soonest. */
function retryWait(
  rows: readonly (ReturnType<typeof asPhotoRow> | undefined)[],
  now: number,
  stopped: boolean,
): number {
  const times = rows.flatMap((row) =>
    row?.state === 'queued' && row.data.retry_at !== null ? [row.data.retry_at] : [],
  );
  if (times.length === 0) return BUSY_WAIT_MS;
  const at = stopped ? Math.max(...times) : Math.min(...times);
  return Math.max(BUSY_WAIT_MS, at - now);
}

/**
 * The photos of a backup restore, after the history: each file is stored here as a waiting photo
 * with the plan's IDs, and the upload queue sends it and its `attachment.added`. A retry stores
 * nothing twice. Photos the run cannot send stay queued for the app to send later.
 */
export async function restorePhotos(
  plan: Pick<ImportPlan, 'groupId' | 'photos'>,
  /** Checked photo files by the attachment ID of the file (`matchBackupPhotos`). */
  blobs: ReadonlyMap<string, Blob>,
  onProgress: Progress = () => {},
  deps: PhotoRestoreDeps = {},
): Promise<PhotoRestoreTally> {
  const send = sendDeps(deps);
  const { db, wait } = send;
  const photos = plan.photos.flatMap((p) => {
    const blob = blobs.get(p.sourceId);
    return blob === undefined ? [] : [{ ...p, groupId: plan.groupId, blob }];
  });
  const total = photos.length;
  if (total === 0) return { restored: 0, refused: 0, noRoom: 0, waiting: 0 };
  await queueRestoredPhotos(db, photos);
  const ids = new Set(photos.map((p) => p.id));
  const rows = async () => (await db.attachments.bulkGet([...ids])).map((row) => asPhotoRow(row));
  const states = async () => (await rows()).map((row) => row?.state ?? 'failed');
  const now = deps.now ?? Date.now;
  const queue = { db, now, ...(deps.upload ? { upload: deps.upload } : {}) };
  let done = -1;
  let progressAt = now();
  let stopped: string | null = null;
  for (;;) {
    const current = await states();
    const finished = current.filter((s) => s === 'uploaded' || s === 'failed').length;
    onProgress(finished, total);
    if (finished > done) [done, progressAt] = [finished, now()];
    if (finished === total || now() - progressAt > PHOTO_STALL_MS) break;
    const result = await runUploadQueue(plan.groupId, queue);
    stopped = result.stopped;
    // Offline, a full server or no access: the rest waits for the background queue.
    if (!WAIT_OUT.has(result.stopped)) break;
    if (result.uploaded + result.failed === 0 || result.stopped !== null) {
      await wait(retryWait(await rows(), now(), result.stopped !== null));
    }
  }
  const added = (row: OutboxRow) =>
    row.event.type === 'attachment.added' && ids.has(row.event.entity_id);
  const events = await syncOutbox(plan.groupId, { total, onProgress: () => {} }, send, added);
  const end = await rows();
  const count = (keep: (row: (typeof end)[number]) => boolean) => end.filter(keep).length;
  const refused = count((row) => (row?.state ?? 'failed') === 'failed') + events.refused;
  const restored = count((row) => row?.state === 'uploaded') - events.refused - events.waiting;
  // The queue stops at the first photo the full group refuses: the rest wait for the same room.
  const groupFull = stopped === 'group_full';
  const noRoom = count(
    (row) => row?.state === 'queued' && (groupFull || row.data.notice === 'group_full'),
  );
  return { restored, refused, noRoom, waiting: total - restored - refused - noRoom };
}
