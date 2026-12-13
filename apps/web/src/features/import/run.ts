import { applyPending, type ImportPlan } from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb, type EventRow, type OutboxRow } from '../../db/schema';
import { buildEnvelope } from '../../group/envelope';
import { loadOutbox, loadState, refreshPendingCount } from '../../group/local';
import { saveEvent } from '../expenses/save';
import {
  defaultSyncRound,
  defaultWait,
  ImportError,
  queueOutbox,
  syncOutbox,
  type ImportDeps,
} from '../export/run-import';
import { countedPlanBytes } from './batch-bytes';
import { checkImportCapacity, type ImportCapacity } from './capacity';
import { clearJob, loadJob, saveJob, type ImportJob } from './job';

/** Reason code of a run that was stopped before it began, because the group has no room. */
export const NO_ROOM_CODE = 'IMPORT_NO_ROOM';

/** How a run ended. Only `done` means that the server accepted `import.committed`. */
export type RunOutcome =
  /** The commit event is accepted. The batch is in the group. */
  | 'done'
  /** The server refused an event for good. The commit event was never sent. */
  | 'refused'
  /** The run stopped (no connection, a server error, or a stall). Run it again to continue. */
  | 'stalled';

/** Result of one run or resume. */
export interface RunResult {
  readonly outcome: RunOutcome;
  /** Events of the batch, the commit event included, that the server accepted so far. */
  readonly sent: number;
  /** Events of the batch, the commit event included. */
  readonly total: number;
  /** Events of the batch that the server refused. */
  readonly refused: number;
  /** Reason code that the server gave for the first refused event, or null. */
  readonly code: string | null;
  readonly job: ImportJob;
  /** Set when the import was stopped before the first push because it cannot fit in the group. */
  readonly noRoom: ImportCapacity | null;
}

/** Calls that the import makes. Production values are the defaults; tests pass fakes. */
export type RunDeps = Pick<ImportDeps, 'db' | 'syncRound' | 'wait'>;

/** An import plan that has no events cannot be started. */
export class NotReadyError extends Error {
  constructor() {
    super('The import plan is not ready');
    this.name = 'NotReadyError';
  }
}

function resolve(deps: RunDeps) {
  return {
    db: deps.db ?? getDb(),
    syncRound: deps.syncRound ?? defaultSyncRound,
    wait: deps.wait ?? defaultWait,
  };
}

/** What the outbox and the confirmed log say about a batch. */
interface Inspection {
  /** Events of the batch, the commit event not counted, that the server has. */
  readonly confirmed: number;
  /** Events that the server refused, or that left the outbox without reaching the log. */
  readonly refused: number;
  /** Events that still wait for a push. */
  readonly waiting: number;
  readonly commit: 'none' | 'queued' | 'confirmed' | 'refused';
  /** Reason code of the first refused row, or null. */
  readonly code: string | null;
}

type Place = 'confirmed' | 'refused' | 'waiting' | 'missing';

/** How the commit event's place reads in an inspection. */
const COMMIT_STATE: Record<Place, Inspection['commit']> = {
  confirmed: 'confirmed',
  refused: 'refused',
  waiting: 'queued',
  missing: 'none',
};

/** Where one event is: in the log, or by its outbox row. */
function placeOf(logged: EventRow | undefined, row: OutboxRow | undefined): Place {
  if (logged !== undefined) return 'confirmed';
  if (row === undefined) return 'missing';
  if (row.state === 'confirmed') return 'confirmed';
  return row.state === 'rejected' ? 'refused' : 'waiting';
}

/** The first reason code or error of the refused rows, or null. */
function firstRefusalCode(rows: Iterable<OutboxRow>): string | null {
  for (const row of rows) {
    const code = row.state === 'rejected' ? (row.error_code ?? row.error ?? null) : null;
    if (code !== null) return code;
  }
  return null;
}

/** Where each event of a batch is, from the outbox and the confirmed log. */
async function inspect(db: BalanceDb, job: ImportJob): Promise<Inspection> {
  const rows = new Map<string, OutboxRow>();
  for (const row of await loadOutbox(job.groupId, db)) {
    if (row.event.batch_id === job.batchId) rows.set(row.id, row);
  }
  const ids = [...job.eventIds, job.commit.id];
  const logged = await db.events.bulkGet(ids as EventRow['id'][]);
  const places = ids.map((id, index) => placeOf(logged[index], rows.get(id)));
  const commit = places.pop() as Place;
  const count = (wanted: readonly Place[]) => places.filter((p) => wanted.includes(p)).length;
  return {
    confirmed: count(['confirmed']),
    // An event that left the outbox without reaching the log was discarded: the batch is broken.
    refused: count(['refused', 'missing']),
    waiting: count(['waiting']),
    code: firstRefusalCode(rows.values()),
    commit: COMMIT_STATE[commit],
  };
}

/**
 * Starts an import: keeps the job, then queues every event of the batch except the commit event,
 * in order, and continues with `continueImport`. The plan must be ready.
 *
 * The events go through the outbox like any other change, so the sync engine sends them in
 * pushes of at most `MAX_PUSH_EVENTS`. The commit event is queued last, and only when every other
 * event of the batch is on the server (`continueImport`).
 */
export async function startImport(
  plan: ImportPlan,
  onProgress: (sent: number, total: number) => void = () => {},
  deps: RunDeps = {},
): Promise<RunResult> {
  const { db } = resolve(deps);
  const commit = plan.events[plan.events.length - 1] as ClientEvent | undefined;
  if (!plan.ready || commit === undefined || commit.type !== 'import.committed') {
    throw new NotReadyError();
  }
  const body = plan.events.slice(0, -1);
  const job: ImportJob = {
    groupId: commit.group_id,
    batchId: plan.batchId,
    eventIds: body.map((e) => e.id),
    commit,
    expenses: plan.counts.expenses,
    settlements: plan.counts.settlements,
    members: plan.counts.membersCreated,
  };
  // Before anything is saved or sent: an import that cannot fit would stop part way with 413.
  const capacity = await checkImportCapacity(
    job.groupId,
    plan.events.length,
    db,
    countedPlanBytes(plan),
  );
  if (!capacity.fits) {
    return {
      outcome: 'refused',
      sent: 0,
      total: plan.events.length,
      refused: 0,
      code: NO_ROOM_CODE,
      job,
      noRoom: capacity,
    };
  }
  await saveJob(job, db);
  await queueOutbox(db, job.groupId, body);
  await refreshPendingCount(db);
  return continueImport(job, onProgress, deps);
}

/**
 * Sends what is left of a started import and then the commit event. It can run again after a
 * failure or a reload: the outbox keeps the events, the log shows which are on the server, and
 * every event keeps its ID, so the server skips what it has.
 *
 * Order, and what each step guarantees:
 * 1. Send every event of the batch except the commit event. If the server refuses one for good,
 *    stop with `refused`: the commit event is never sent, so the projection ignores the batch.
 * 2. Only then queue the commit event and send it.
 * 3. `done` only when the commit event is in the log or confirmed in the outbox.
 */
export async function continueImport(
  job: ImportJob,
  onProgress: (sent: number, total: number) => void = () => {},
  deps: RunDeps = {},
): Promise<RunResult> {
  const resolved = resolve(deps);
  const { db } = resolved;
  const total = job.eventIds.length + 1;
  const inBatch = (row: OutboxRow) => row.event.batch_id === job.batchId;
  const result = async (outcome: RunOutcome): Promise<RunResult> => {
    const seen = await inspect(db, job);
    const sent = seen.confirmed + (seen.commit === 'confirmed' ? 1 : 0);
    onProgress(sent, total);
    return {
      outcome,
      sent,
      total,
      refused: seen.refused + (seen.commit === 'refused' ? 1 : 0),
      code: seen.code,
      job,
      noRoom: null,
    };
  };
  const pump = async (): Promise<boolean> => {
    try {
      await syncOutbox(job.groupId, total, onProgress, resolved, inBatch);
      return true;
    } catch (error) {
      if (error instanceof ImportError) return false;
      throw error;
    }
  };

  let seen = await inspect(db, job);
  if (seen.waiting > 0) {
    const ran = await pump();
    seen = await inspect(db, job);
    if (!ran && seen.waiting > 0) return result('stalled');
  }
  if (seen.refused > 0) return result('refused');
  if (seen.waiting > 0) return result('stalled');

  if (seen.commit === 'none') {
    await queueOutbox(db, job.groupId, [job.commit]);
    await refreshPendingCount(db);
  }
  if (seen.commit !== 'confirmed') {
    await pump();
    seen = await inspect(db, job);
    if (seen.commit === 'refused') return result('refused');
    if (seen.commit !== 'confirmed') return result('stalled');
  }
  await clearJob(job.groupId, db);
  return result('done');
}

/** Runs the unfinished import of a group again, or returns null when there is none. */
export async function resumeImport(
  groupId: string,
  onProgress: (sent: number, total: number) => void = () => {},
  deps: RunDeps = {},
): Promise<RunResult | null> {
  const { db } = resolve(deps);
  const job = await loadJob(groupId, db);
  return job === null ? null : continueImport(job, onProgress, deps);
}

/** True when the server holds at least one event of the batch, so an open batch exists there. */
async function serverHoldsBatch(db: BalanceDb, job: ImportJob): Promise<boolean> {
  const logged = await db.events.bulkGet(job.eventIds as EventRow['id'][]);
  if (logged.some((row) => row !== undefined)) return true;
  return (await loadOutbox(job.groupId, db)).some(
    (row) => row.event.batch_id === job.batchId && row.state === 'confirmed',
  );
}

/**
 * Cancels an import that cannot finish. The rows of the batch that wait or were refused leave the
 * outbox, and the job is forgotten. The commit event is never sent, so the projection ignores
 * the events that the server already has. They would still count as an open batch, and a group
 * holds only a few of those, so a `batch.rolled_back` is queued to close the batch. That event is
 * best effort: if it does not fit the state, the cancel still succeeds.
 */
export async function discardImport(
  job: ImportJob,
  who: { memberId: string } | null = null,
  deps: RunDeps = {},
): Promise<void> {
  const { db } = resolve(deps);
  const ids = (await loadOutbox(job.groupId, db))
    .filter((row) => row.event.batch_id === job.batchId && row.state !== 'confirmed')
    .map((row) => row.id);
  await db.outbox.bulkDelete(ids);
  if (who !== null && (await serverHoldsBatch(db, job))) {
    try {
      const [state, deviceId] = await Promise.all([loadState(job.groupId, db), getDeviceId(db)]);
      const event = ClientEvent.parse({
        ...buildEnvelope(
          { groupId: job.groupId, deviceId, authorMemberId: who.memberId },
          job.batchId,
          0,
        ),
        type: 'batch.rolled_back',
        entity_type: 'batch',
        payload: { target_batch_id: job.batchId },
      });
      if (applyPending(state, [event]).failed.length === 0) await saveEvent(event, db);
    } catch {
      // Closing the batch is a courtesy to the server quota. The cancel does not depend on it.
    }
  }
  await clearJob(job.groupId, db);
  await refreshPendingCount(db);
}
