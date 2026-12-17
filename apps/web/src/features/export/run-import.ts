import { IMPORT_QUEUE_CHUNK, type ClientEvent } from '@balance/schema';
import { ApiError, createGroup as createGroupCall, type CreateGroupResult } from '../../api/client';
import { getDb, type BalanceDb, type OutboxRow } from '../../db/schema';
import {
  countWaiting,
  loadOutbox,
  refreshPendingCount,
  saveGroup,
  toStoredEvent,
} from '../../group/local';
import { createSyncEngine, type RunResult } from '../../sync/engine';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import type { UploadFn } from '../../api/attachments';
import { asPhotoRow, queueRestoredPhotos } from '../attachments/photos';
import { runUploadQueue } from '../attachments/queue';
import type { ImportPlan } from './plan';

/** Most rounds that an import waits for the sync engine before it reports a stall. */
const MAX_ROUNDS = 600;

/** Wait between two rounds when another engine holds the sync lock, in milliseconds. */
const BUSY_WAIT_MS = 500;

/** Interval at which the progress is read from the outbox, in milliseconds. */
const PROGRESS_MS = 400;

/** The import could not finish. At stage `send` the group exists. */
export class ImportError extends Error {
  readonly stage: 'create' | 'send';
  /** Error code of the server when it refused the create (for example a closed server), else null. */
  readonly code: string | null;
  constructor(stage: 'create' | 'send', code: string | null = null) {
    super(`Import failed at stage ${stage}`);
    this.name = 'ImportError';
    this.stage = stage;
    this.code = code;
  }
}

/** Calls that an import makes. Production values are the defaults; tests pass fakes. */
export interface ImportDeps {
  readonly db?: BalanceDb;
  readonly createGroup?: (
    token: string,
    events: readonly ClientEvent[],
  ) => Promise<CreateGroupResult>;
  /** Runs one sync round for the group. Default: a sync engine with no stream and no pill. */
  readonly syncRound?: (groupId: string, db: BalanceDb) => Promise<RunResult>;
  readonly wait?: (ms: number) => Promise<void>;
}

export async function defaultSyncRound(groupId: string, db: BalanceDb): Promise<RunResult> {
  const engine = createSyncEngine({ groupId, db, reportStatus: false, stream: null, target: null });
  try {
    return await engine.syncNow('manual');
  } finally {
    engine.stop();
  }
}

/** The send calls with their production defaults filled in. */
export function sendDeps(deps: ImportDeps) {
  return {
    db: deps.db ?? getDb(),
    syncRound: deps.syncRound ?? defaultSyncRound,
    wait: deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))),
  };
}

type Progress = (sent: number, total: number) => void;

/** What became of the outbox rows that a send counts. */
interface OutboxTally {
  /** Rows that the server refused for good. */
  readonly refused: number;
  /** Rows that still wait for a push. */
  readonly waiting: number;
  /** Reason code of a refused row (`RATE_UNAVAILABLE` first), or null. */
  readonly code: string | null;
}

/**
 * The one batch-send loop of the JSON restore and the Splitwise import: runs sync rounds until no
 * outbox row of the group waits, reporting `onProgress(sent, total)` on a timer. Rows outside
 * `scope` still go out (the engine pushes the whole outbox in order), but only rows in `scope`
 * count in the progress and the tally. Throws `ImportError('send')` when a round fails or the
 * engine stalls.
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
  const timer = setInterval(() => void report(), PROGRESS_MS);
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

/** Writes events to the outbox as `pending` rows after any rows that exist, in push order. */
export async function queueOutbox(
  db: BalanceDb,
  groupId: string,
  events: readonly ClientEvent[],
): Promise<void> {
  const last = await db.outbox
    .where('[group_id+local_order]')
    .between([groupId, 0], [groupId, Number.MAX_SAFE_INTEGER], true, true)
    .last();
  let order = last?.local_order ?? 0;
  for (let start = 0; start < events.length; start += IMPORT_QUEUE_CHUNK) {
    const chunk = events.slice(start, start + IMPORT_QUEUE_CHUNK);
    await db.outbox.bulkPut(
      chunk.map((event): OutboxRow => {
        order += 1;
        return {
          id: event.id,
          group_id: groupId,
          local_order: order,
          state: 'pending',
          error: null,
          event,
        };
      }),
    );
  }
  await refreshPendingCount(db);
}

/**
 * Makes the new group of a JSON restore and replays the log into it: `POST /v1/groups` with the
 * create events and a token made on this device, then the group is saved here and every other
 * event goes to the outbox and out through `syncOutbox`, so the normal checks of the server judge each event.
 * Throws `ImportError`. After a failure at stage `send` the group exists, and a call with the same
 * plan and token continues: the event IDs are the same, so the server skips what it has.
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
  await queueOutbox(send.db, plan.groupId, plan.replay);
  const total = plan.replay.length;
  const tally = await syncOutbox(plan.groupId, { total, onProgress }, send);
  return { groupId: plan.groupId, ...tally };
}

/**
 * Sends a restore of a backup into this group (`planReplace`): the deletes, the batch with its
 * commit, then the archives and budgets, through the outbox in that order. A call with the same
 * plan after a failure queues only what the outbox does not hold yet, so nothing goes twice.
 * Throws `ImportError('send')` when a sync round fails.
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
  await queueOutbox(
    send.db,
    plan.groupId,
    events.filter((_, i) => held[i] === undefined),
  );
  const ids = new Set<string>(events.map((e) => e.id));
  return syncOutbox(plan.groupId, { total: events.length, onProgress }, send, (row) =>
    ids.has(row.id),
  );
}

/**
 * Longest time without a photo done that a restore keeps sending, in milliseconds. The upload
 * budget of a group refills over a minute, so a long restore waits out rate limits within it.
 */
const PHOTO_STALL_MS = 3 * 60 * 1000;

/** Stops of the upload queue that the restore waits out. The others wait for the background queue. */
const WAIT_OUT = new Set<string | null>(['rate', 'server', null]);

/** What became of the photos of a backup restore. */
export interface PhotoRestoreTally {
  /** Photos that the server holds now, with their `attachment.added` confirmed. */
  readonly restored: number;
  /** Photos that the server refused for good. */
  readonly refused: number;
  /** Photos that still wait. They go out in the background, like any photo picked offline. */
  readonly waiting: number;
}

/** Seams of the photo step. Production values are the defaults; tests pass fakes. */
export interface PhotoRestoreDeps extends ImportDeps {
  readonly upload?: UploadFn;
  readonly now?: () => number;
}

/**
 * The photos of a backup restore, after `runImport` replayed the history: each file is stored on
 * this device as a waiting photo with the IDs of the plan, the upload queue sends the files, and
 * their `attachment.added` events go out like the rest of the history. A retry with the same plan
 * stores nothing twice and sends the same IDs. Photos the run cannot send stay queued, and the app
 * sends them later on its own. Reports `onProgress(done, total)` over the files.
 */
/**
 * How long a restore waits before the next run of the upload queue: until the latest retry time
 * of its photos after a rate limit or server error (the queue stopped on it), else the soonest.
 */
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
  if (total === 0) return { restored: 0, refused: 0, waiting: 0 };
  await queueRestoredPhotos(db, photos);
  const ids = new Set(photos.map((p) => p.id));
  const rows = async () => (await db.attachments.bulkGet([...ids])).map((row) => asPhotoRow(row));
  const states = async () => (await rows()).map((row) => row?.state ?? 'failed');
  const now = deps.now ?? Date.now;
  const queue = { db, now, ...(deps.upload ? { upload: deps.upload } : {}) };
  let done = -1;
  let progressAt = now();
  for (;;) {
    const current = await states();
    const finished = current.filter((s) => s === 'uploaded' || s === 'failed').length;
    onProgress(finished, total);
    if (finished > done) [done, progressAt] = [finished, now()];
    if (finished === total || now() - progressAt > PHOTO_STALL_MS) break;
    const result = await runUploadQueue(plan.groupId, queue);
    // Offline, a full server or no access: the rest waits for the background queue.
    if (!WAIT_OUT.has(result.stopped)) break;
    if (result.uploaded + result.failed === 0 || result.stopped !== null) {
      await wait(retryWait(await rows(), now(), result.stopped !== null));
    }
  }
  const added = (row: OutboxRow) =>
    row.event.type === 'attachment.added' && ids.has(row.event.entity_id);
  const events = await syncOutbox(plan.groupId, { total, onProgress: () => {} }, send, added);
  const end = await states();
  const refused = end.filter((s) => s === 'failed').length + events.refused;
  const restored = end.filter((s) => s === 'uploaded').length - events.refused - events.waiting;
  return { restored, refused, waiting: total - restored - refused };
}
