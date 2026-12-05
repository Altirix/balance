import { IMPORT_QUEUE_CHUNK } from '@balance/schema';
import { createGroup as createGroupCall, type CreateGroupResult } from '../../api/client';
import { getDb, type BalanceDb, type OutboxRow } from '../../db/schema';
import { confirmedEvent } from '../../group/confirmed-event';
import { loadOutbox, refreshPendingCount, saveGroup } from '../../group/local';
import { createSyncEngine, type RunResult } from '../../sync';
import { countWaiting } from '../../sync/outbox';
import { IMPORT_BUSY_WAIT_MS, IMPORT_MAX_ROUNDS, IMPORT_PROGRESS_MS } from './constants';
import type { ImportPlan } from './plan';
import type { ClientEvent } from '@balance/schema';

/** Where the import stopped. */
export type ImportStage = 'create' | 'send';

/** The import could not finish. `stage` says if the group exists. */
export class ImportError extends Error {
  readonly stage: ImportStage;
  constructor(stage: ImportStage) {
    super(`Import failed at stage ${stage}`);
    this.name = 'ImportError';
    this.stage = stage;
  }
}

/** Result of a finished import. */
export interface ImportOutcome {
  readonly groupId: string;
  /** Events that the server refused. 0 for a clean import. */
  readonly refused: number;
  /** Events that still wait in the outbox. 0 for a clean import. */
  readonly waiting: number;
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

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function defaultSyncRound(groupId: string, db: BalanceDb): Promise<RunResult> {
  const engine = createSyncEngine({ groupId, db, reportStatus: false, stream: null, target: null });
  try {
    return await engine.syncNow('manual');
  } finally {
    engine.stop();
  }
}

/** Writes the replay events to the outbox, a chunk at a time, after any rows that exist. */
async function queueReplay(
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

/**
 * Makes the new group and replays the log into it (M4-06). First `POST /v1/groups` with the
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
  const total = plan.replay.length;

  let created: CreateGroupResult;
  try {
    created = await createGroup(token, plan.create);
  } catch {
    throw new ImportError('create');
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

  await queueReplay(db, plan.groupId, plan.replay);
  await refreshPendingCount(db);

  const report = async () => onProgress(total - (await countWaiting(db, plan.groupId)), total);
  const timer = setInterval(() => void report(), IMPORT_PROGRESS_MS);
  try {
    for (let round = 0; round < IMPORT_MAX_ROUNDS; round += 1) {
      const waiting = await countWaiting(db, plan.groupId);
      if (waiting === 0) break;
      const result = await syncRound(plan.groupId, db);
      if (result === 'busy') await wait(IMPORT_BUSY_WAIT_MS);
      else if (result !== 'done') throw new ImportError('send');
    }
  } finally {
    clearInterval(timer);
  }

  const rows = await loadOutbox(plan.groupId, db);
  const refused = rows.filter((r) => r.state === 'rejected').length;
  const waiting = rows.filter((r) => r.state !== 'rejected' && r.state !== 'confirmed').length;
  await refreshPendingCount(db);
  onProgress(total - waiting - refused, total);
  return { groupId: plan.groupId, refused, waiting };
}
