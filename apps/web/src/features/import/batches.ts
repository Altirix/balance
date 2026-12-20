import { applyPending, closesOpenBatch, type ProjectionState } from '@balance/core';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/store';
import { eventOf } from '../../group/events';
import { loadEvents, loadOutbox, loadState } from '../../group/local';
import { refreshPendingCount, saveEvent } from '../../sync/outbox';
import { clearJob, type ImportJob } from './job';
import { sendDeps, type SendDeps } from './run';

/* Open import batches: cancel this device's own, close one for everyone, list other devices'. */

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
  const event = eventOf(
    { groupId, deviceId, authorMemberId: memberId },
    {
      entity_type: 'batch',
      type: 'batch.rolled_back',
      id: batchId,
      version: 0,
      payload: { target_batch_id: batchId },
    },
  );
  if (applyPending(state, [event]).failed.length > 0) return false;
  await saveEvent(event, db);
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
  deps: SendDeps = {},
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
