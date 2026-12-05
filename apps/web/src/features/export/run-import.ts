import { IMPORT_QUEUE_CHUNK } from '@balance/schema';
import { ApiError, createGroup as createGroupCall, type CreateGroupResult } from '../../api/client';
import { getDb, type BalanceDb, type OutboxRow } from '../../db/schema';
import { confirmedEvent } from '../../group/confirmed-event';
import { loadOutbox, refreshPendingCount, saveGroup } from '../../group/local';
import { createSyncEngine, type RunResult } from '../../sync';
import { countWaiting } from '../../sync/outbox';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { IMPORT_BUSY_WAIT_MS, IMPORT_MAX_ROUNDS, IMPORT_PROGRESS_MS } from './constants';
import type { ImportPlan } from './plan';
import type { ClientEvent } from '@balance/schema';

/** Where the import stopped. */
export type ImportStage = 'create' | 'send';

/** The import could not finish. `stage` says if the group exists. */
export class ImportError extends Error {
  readonly stage: ImportStage;
  /** Error code of the server when it refused the create (for example a closed server), else null. */
  readonly code: string | null;
  constructor(stage: ImportStage, code: string | null = null) {
    super(`Import failed at stage ${stage}`);
    this.name = 'ImportError';
    this.stage = stage;
    this.code = code;
  }
}

/** Result of a finished import. */
export interface ImportOutcome {
  readonly groupId: string;
  /** Events that the server refused. 0 for a clean import. */
  readonly refused: number;
  /** Events that still wait in the outbox. 0 for a clean import. */
  readonly waiting: number;
  /** Reason code of a refused event (`RATE_UNAVAILABLE` first), or null. */
  readonly code: string | null;
}

/** Calls that the import makes. Production values are the defaults; tests pass fakes. */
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

export function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function defaultSyncRound(groupId: string, db: BalanceDb): Promise<RunResult> {
  const engine = createSyncEngine({ groupId, db, reportStatus: false, stream: null, target: null });
  try {
    return await engine.syncNow('manual');
  } finally {
    engine.stop();
  }
}

/**
 * Writes events to the outbox as `pending` rows, a chunk at a time, after any rows that exist.
 * Shared by the JSON restore and the Splitwise import. The order of `events` is the
 * order of the push.
 */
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
    const rows: OutboxRow[] = events.slice(start, start + IMPORT_QUEUE_CHUNK).map((event) => {
      order += 1;
      return {
        id: event.id,
        group_id: groupId,
        local_order: order,
        state: 'pending',
        error: null,
        event,
      };
    });
    await db.outbox.bulkPut(rows);
  }
}

/** Which outbox rows a sync loop counts as its own. Default: every row of the group. */
export type RowScope = (row: OutboxRow) => boolean;

/** Rows of the group that the loop counts, and what became of them. */
export interface OutboxTally {
  /** Rows in the scope that the server refused for good. */
  readonly refused: number;
  /** Rows in the scope that still wait for a push. */
  readonly waiting: number;
  /** Reason code of a refused row (`RATE_UNAVAILABLE` first), or null. */
  readonly code: string | null;
}

/**
 * Runs sync rounds until no outbox row of the group waits, and reports `onProgress(sent, total)`
 * on a timer. One loop for the JSON restore and the Splitwise import. Throws `ImportError('send')`
 * when a round fails or the engine stalls. Rows outside `scope` still go out (the engine pushes
 * the whole outbox in order), but only rows in `scope` count in the progress and the tally.
 */
export async function syncOutbox(
  groupId: string,
  total: number,
  onProgress: (sent: number, total: number) => void,
  deps: Required<Pick<ImportDeps, 'db' | 'syncRound' | 'wait'>>,
  scope: RowScope = () => true,
): Promise<OutboxTally> {
  const { db, syncRound, wait } = deps;
  const count = async () => {
    const rows = (await loadOutbox(groupId, db)).filter(scope);
    const rejected = rows.filter((r) => r.state === 'rejected');
    const codes = rejected.map((r) => r.error_code ?? null);
    return {
      refused: rejected.length,
      waiting: rows.filter((r) => r.state !== 'rejected' && r.state !== 'confirmed').length,
      code: codes.includes(RATE_UNAVAILABLE_CODE) ? RATE_UNAVAILABLE_CODE : (codes[0] ?? null),
    };
  };
  const report = async () => onProgress(Math.max(0, total - (await count()).waiting), total);
  const timer = setInterval(() => void report(), IMPORT_PROGRESS_MS);
  try {
    for (let round = 0; round < IMPORT_MAX_ROUNDS; round += 1) {
      if ((await countWaiting(db, groupId)) === 0) break;
      const result = await syncRound(groupId, db);
      if (result === 'busy') await wait(IMPORT_BUSY_WAIT_MS);
      else if (result !== 'done') throw new ImportError('send');
    }
  } finally {
    clearInterval(timer);
  }
  const tally = await count();
  await refreshPendingCount(db);
  onProgress(Math.max(0, total - tally.waiting - tally.refused), total);
  return tally;
}

/**
 * Makes the new group and replays the log into it. First `POST /v1/groups` with the
 * create events and a token made on this device, then the group is saved here. Every other event
 * goes to the outbox and the sync engine pushes it in batches under the push limits, so the
 * normal checks of the server judge each event. `onProgress` gets the events sent so far.
 * Throws `ImportError`. After a failure at stage `send` the group exists, and a call with the
 * same plan and token continues: the event IDs are the same, so the server skips what it has.
 */
export async function runImport(
  plan: ImportPlan,
  token: string,
  onProgress: (sent: number, total: number) => void = () => {},
  deps: ImportDeps = {},
): Promise<ImportOutcome> {
  const db = deps.db ?? getDb();
  const createGroup = deps.createGroup ?? ((tok, events) => createGroupCall(tok, events));
  const syncRound = deps.syncRound ?? defaultSyncRound;
  const wait = deps.wait ?? defaultWait;

  let created: CreateGroupResult;
  try {
    created = await createGroup(token, plan.create);
  } catch (err) {
    throw new ImportError('create', err instanceof ApiError ? err.code : null);
  }
  const stored = plan.create.map((event, index) =>
    confirmedEvent(
      event,
      created.seqById.get(event.id) ?? index + 1,
      created.serverById.get(event.id),
    ),
  );
  await saveGroup(
    {
      groupId: plan.groupId,
      token,
      name: stored[0]?.type === 'group.created' ? stored[0].payload.name : '',
      baseCurrency: stored[0]?.type === 'group.created' ? stored[0].payload.base_currency : '',
      events: stored,
      cursorSeq: Math.max(...stored.map((e) => e.seq)),
      selectedMemberId: null,
    },
    db,
  );

  await queueOutbox(db, plan.groupId, plan.replay);
  await refreshPendingCount(db);

  const tally = await syncOutbox(plan.groupId, plan.replay.length, onProgress, {
    db,
    syncRound,
    wait,
  });
  return { groupId: plan.groupId, ...tally };
}
