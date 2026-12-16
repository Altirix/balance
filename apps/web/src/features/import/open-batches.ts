import type { ProjectionState } from '@balance/core';
import { applyPending, closesOpenBatch } from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { buildEnvelope } from '../../group/envelope';
import { loadEvents, loadState, refreshPendingCount } from '../../group/local';
import { saveEvent } from '../expenses/save';

/** An import batch of the group that has events and no commit and no rollback. */
export interface OpenBatch {
  readonly batchId: string;
  /** Member who sent the first event of the batch, or null when unknown. */
  readonly authorMemberId: string | null;
  /** Time of the first event of the batch (`client_ts`), or null when unknown. */
  readonly startedAt: string | null;
  readonly events: number;
}

/**
 * Open batches that another device started. A batch is open while the state holds staged events
 * for it and no batch record. `startedAt` maps a batch ID to the time of its first event.
 */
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

/**
 * Queues a `batch.rolled_back` with base_version 0 for an open batch, which closes it for every
 * member (the server lets any member do this). Returns false when the batch is not open any more.
 */
export async function closeOpenBatch(
  groupId: string,
  batchId: string,
  memberId: string,
  db: BalanceDb = getDb(),
): Promise<boolean> {
  const [state, deviceId] = await Promise.all([loadState(groupId, db), getDeviceId(db)]);
  if (!closesOpenBatch(state, { type: 'batch.rolled_back', entity_id: batchId })) return false;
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
