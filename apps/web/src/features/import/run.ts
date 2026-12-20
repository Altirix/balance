import {
  applyPending,
  closesOpenBatch,
  joinDateFixes,
  type ImportPlan,
  type ProjectionState,
} from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/store';
import { buildEnvelope } from '../../group/events';
import { EventRejectedError, saveMember } from '../../group/queue';
import { loadEvents, loadOutbox, loadState } from '../../group/local';
import { appendToOutbox, refreshPendingCount } from '../../sync/outbox';
import { ImportError, sendDeps, syncOutbox, type ImportDeps } from '../export/run-import';
import { saveEvent } from '../expenses/save';
import {
  checkImportCapacity,
  clearJob,
  countedPlanBytes,
  saveJob,
  type ImportCapacity,
  type ImportJob,
} from './job';

/** Reason code of a run stopped before it began, because the group has no room. */
export const NO_ROOM_CODE = 'IMPORT_NO_ROOM';

/**
 * `done`: the server accepted `import.committed`. `refused`: it refused an event for good, and the
 * commit was never sent. `stalled`: no connection, a server error or a stall; run it again.
 */
export type RunOutcome = 'done' | 'refused' | 'stalled';

/** Result of one run: counts of the batch's events, the commit included. */
export interface RunResult {
  readonly outcome: RunOutcome;
  /** Events the server accepted so far. */
  readonly sent: number;
  readonly total: number;
  readonly refused: number;
  /** The server's reason for the first refused event. */
  readonly code: string | null;
  readonly job: ImportJob;
  /** Set when the import cannot fit in the group, so nothing was sent. */
  readonly noRoom: ImportCapacity | null;
}

type RunDeps = Pick<ImportDeps, 'db' | 'syncRound' | 'wait'>;
type Progress = (sent: number, total: number) => void;

export class NotReadyError extends Error {
  constructor() {
    super('The import plan is not ready');
    this.name = 'NotReadyError';
  }
}

/** `missing`: the event left the outbox without reaching the log, so the batch is broken. */
type Place = 'confirmed' | 'refused' | 'waiting' | 'missing';

/** Where each event of a batch is, from the outbox and the confirmed log. */
async function inspect(db: BalanceDb, job: ImportJob) {
  const outbox = (await loadOutbox(job.groupId, db)).filter(
    (row) => row.event.batch_id === job.batchId,
  );
  const rows = new Map(outbox.map((row) => [row.id, row]));
  const ids = [...job.eventIds, job.commit.id];
  const logged = await db.events.bulkGet(ids);
  const places = ids.map((id, index): Place => {
    const row = rows.get(id);
    if (logged[index] !== undefined || row?.state === 'confirmed') return 'confirmed';
    if (row === undefined) return 'missing';
    return row.state === 'rejected' ? 'refused' : 'waiting';
  });
  const commit = places.pop() ?? 'missing';
  const count = (...wanted: Place[]) => places.filter((place) => wanted.includes(place)).length;
  const codes = outbox
    .filter((row) => row.state === 'rejected')
    .map((row) => row.error_code ?? row.error ?? null);
  return {
    confirmed: count('confirmed'),
    refused: count('refused', 'missing'),
    waiting: count('waiting'),
    commit,
    code: codes.find((code) => code !== null) ?? null,
  };
}

/**
 * Starts an import: keeps the job, queues the batch except the commit, and continues. Stops with
 * `noRoom` before anything is saved when it cannot fit in the group (it would stop with 413).
 */
export async function startImport(
  plan: ImportPlan,
  onProgress: Progress = () => {},
  deps: RunDeps = {},
): Promise<RunResult> {
  const { db } = sendDeps(deps);
  const commit = plan.events.at(-1);
  if (!plan.ready || commit?.type !== 'import.committed') throw new NotReadyError();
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
  const total = plan.events.length;
  const capacity = await checkImportCapacity(job.groupId, total, db, countedPlanBytes(plan));
  if (!capacity.fits) {
    return {
      outcome: 'refused',
      sent: 0,
      total,
      refused: 0,
      code: NO_ROOM_CODE,
      job,
      noRoom: capacity,
    };
  }
  await saveJob(job, db);
  await appendToOutbox(db, job.groupId, body);
  await refreshPendingCount(db);
  return continueImport(job, onProgress, deps);
}

/**
 * Sends what is left of a started import, then the commit event; it can run again after a failure
 * or a reload, as every event keeps its ID. A refusal stops before the commit, so the projection
 * ignores the batch. `done` only when the commit is in the log or confirmed in the outbox.
 */
export async function continueImport(
  job: ImportJob,
  onProgress: Progress = () => {},
  deps: RunDeps = {},
): Promise<RunResult> {
  const send = sendDeps(deps);
  const { db } = send;
  const total = job.eventIds.length + 1;
  const finish = async (outcome: RunOutcome): Promise<RunResult> => {
    const seen = await inspect(db, job);
    const sent = seen.confirmed + (seen.commit === 'confirmed' ? 1 : 0);
    const refused = seen.refused + (seen.commit === 'refused' ? 1 : 0);
    onProgress(sent, total);
    return { outcome, sent, total, refused, code: seen.code, job, noRoom: null };
  };
  /** False when a round failed or the engine stalled. */
  const pump = async (): Promise<boolean> => {
    try {
      await syncOutbox(job.groupId, { total, onProgress }, send, (row) => {
        return row.event.batch_id === job.batchId;
      });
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
    if (!ran && seen.waiting > 0) return finish('stalled');
  }
  if (seen.refused > 0) return finish('refused');
  if (seen.waiting > 0) return finish('stalled');

  if (seen.commit === 'missing') {
    await appendToOutbox(db, job.groupId, [job.commit]);
    await refreshPendingCount(db);
  }
  if (seen.commit !== 'confirmed') {
    await pump();
    seen = await inspect(db, job);
    if (seen.commit === 'refused') return finish('refused');
    if (seen.commit !== 'confirmed') return finish('stalled');
  }
  await backdateMembers(job, db);
  await clearJob(job.groupId, db);
  return finish('done');
}

/**
 * After the commit, mapped members that imported rows name before their join date get it moved
 * back, so their history does not show them inactive. A batch only creates entities (D30), so
 * these are ordinary `member.period_changed` events. Failures leave the import standing.
 */
async function backdateMembers(job: ImportJob, db: BalanceDb): Promise<void> {
  const memberId = job.commit.author_member_id;
  if (memberId === null) return;
  const state = await loadState(job.groupId, db);
  for (const fix of joinDateFixes(state, job.batchId)) {
    const member = state.members[fix.memberId];
    if (member === undefined) continue;
    const change = { type: 'member.period_changed' as const, payload: { periods: fix.periods } };
    await saveMember({ groupId: job.groupId, memberId }, member, change, db).catch(
      (error: unknown) => {
        if (!(error instanceof EventRejectedError)) reportError(error);
      },
    );
  }
}

/** Queues a `batch.rolled_back` that closes an open batch for everyone; false when not open. */
export async function closeOpenBatch(
  groupId: string,
  batchId: string,
  memberId: string,
  db: BalanceDb = getDb(),
): Promise<boolean> {
  const state = await loadState(groupId, db);
  if (!closesOpenBatch(state, { type: 'batch.rolled_back', entity_id: batchId })) return false;
  return rollBackBatch(groupId, batchId, memberId, db, state);
}

/** Saves a `batch.rolled_back` for the batch when the state accepts it. */
async function rollBackBatch(
  groupId: string,
  batchId: string,
  memberId: string,
  db: BalanceDb,
  known?: ProjectionState,
): Promise<boolean> {
  const [state, deviceId] = await Promise.all([known ?? loadState(groupId, db), getDeviceId(db)]);
  const event = ClientEvent.parse({
    ...buildEnvelope({ groupId, deviceId, authorMemberId: memberId }, batchId, 0),
    type: 'batch.rolled_back',
    entity_type: 'batch',
    payload: { target_batch_id: batchId },
  });
  if (applyPending(state, [event]).failed.length > 0) return false;
  await saveEvent(event, db);
  await refreshPendingCount(db);
  return true;
}

async function serverHoldsBatch(db: BalanceDb, job: ImportJob): Promise<boolean> {
  const logged = await db.events.bulkGet(job.eventIds);
  if (logged.some((row) => row !== undefined)) return true;
  return (await loadOutbox(job.groupId, db)).some(
    (row) => row.event.batch_id === job.batchId && row.state === 'confirmed',
  );
}

/**
 * Cancels an import: its unsent rows leave the outbox and the job is forgotten. The events the
 * server has still count as one of the few open batches, so with `who` a `batch.rolled_back`
 * closes it, as a best effort.
 */
export async function discardImport(
  job: ImportJob,
  who: { memberId: string } | null = null,
  deps: RunDeps = {},
): Promise<void> {
  const { db } = sendDeps(deps);
  const unsent = (await loadOutbox(job.groupId, db)).filter(
    (row) => row.event.batch_id === job.batchId && row.state !== 'confirmed',
  );
  await db.outbox.bulkDelete(unsent.map((row) => row.id));
  if (who !== null && (await serverHoldsBatch(db, job))) {
    // Closing the batch is a courtesy to the server quota. The cancel does not depend on it.
    await rollBackBatch(job.groupId, job.batchId, who.memberId, db).catch(() => false);
  }
  await clearJob(job.groupId, db);
  await refreshPendingCount(db);
}

/** An import batch with events and no commit or rollback; who and when from its first event. */
export interface OpenBatch {
  readonly batchId: string;
  readonly authorMemberId: string | null;
  readonly startedAt: string | null;
  readonly events: number;
}

export function foreignOpenBatches(
  state: ProjectionState,
  deviceId: string,
  startedAt: ReadonlyMap<string, string> = new Map(),
): OpenBatch[] {
  const found: OpenBatch[] = [];
  for (const [batchId, staged] of Object.entries(state.stagedBatches)) {
    const first = staged[0];
    if (first === undefined || state.batches[batchId] !== undefined) continue;
    if (first.device_id === deviceId) continue;
    found.push({
      batchId,
      authorMemberId: first.author_member_id,
      startedAt: startedAt.get(batchId) ?? null,
      events: staged.length,
    });
  }
  return found.sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
}

/** Open batches of other devices, with the time of each first event read from the log. */
export async function loadForeignOpenBatches(
  groupId: string,
  state: ProjectionState,
  deviceId: string,
  db: BalanceDb = getDb(),
): Promise<OpenBatch[]> {
  if (Object.keys(state.stagedBatches).length === 0) return [];
  const startedAt = new Map<string, string>();
  for (const row of await loadEvents(groupId, db)) {
    if (row.batch_id !== null && !startedAt.has(row.batch_id)) {
      startedAt.set(row.batch_id, row.client_ts);
    }
  }
  return foreignOpenBatches(state, deviceId, startedAt);
}
