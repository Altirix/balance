import type { ImportPlan } from '@balance/core';
import {
  ClientEvent,
  DEFAULT_MAX_BATCH_BYTES,
  EVENT_ROW_OVERHEAD_BYTES,
  MAX_EXPORT_EVENTS,
  PAYLOAD_STORAGE_RATIO,
} from '@balance/schema';
import { getGroup, groupAuth } from '../../api/client';
import { isRecord } from '../../db/record';
import { getDb, type BalanceDb } from '../../db/schema';
import { countWaiting } from '../../sync/waiting';
import { IMPORT_JOB_KEY_PREFIX } from './constants';

/**
 * An import that has been started and is not finished. It lives in `meta`, so a reload finds it.
 * The batch events sit in the outbox. `commit` is the last event of the batch: it is made when the
 * import starts, so its ID stays the same, but it goes to the outbox only after every other event
 * of the batch is on the server, so a batch never shows as done before its commit is accepted.
 */
export interface ImportJob {
  readonly groupId: string;
  readonly batchId: string;
  /** IDs of the batch events other than the commit event, in push order. */
  readonly eventIds: readonly string[];
  /** The `import.committed` event. */
  readonly commit: ClientEvent;
  /** Counts for the done screen. */
  readonly expenses: number;
  readonly settlements: number;
  readonly members: number;
}

const keyOf = (groupId: string) => `${IMPORT_JOB_KEY_PREFIX}${groupId}`;

export async function saveJob(job: ImportJob, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: keyOf(job.groupId), value: job });
}

/** The unfinished job of a group, or null. A stored value that is not a job is ignored. */
export async function loadJob(groupId: string, db: BalanceDb = getDb()): Promise<ImportJob | null> {
  const value = (await db.meta.get(keyOf(groupId)))?.value;
  if (!isRecord(value)) return null;
  const commit = ClientEvent.safeParse(value.commit);
  if (
    value.groupId !== groupId ||
    typeof value.batchId !== 'string' ||
    !Array.isArray(value.eventIds) ||
    !commit.success ||
    commit.data.type !== 'import.committed'
  ) {
    return null;
  }
  return {
    groupId,
    batchId: value.batchId,
    eventIds: value.eventIds.filter((id: unknown): id is string => typeof id === 'string'),
    commit: commit.data,
    expenses: Number(value.expenses ?? 0),
    settlements: Number(value.settlements ?? 0),
    members: Number(value.members ?? 0),
  };
}

export async function clearJob(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(keyOf(groupId));
}

const encoder = new TextEncoder();

/** Bytes that the server counts for one event with this payload (`eventStorageBytes`). */
export function countedEventBytes(payload: unknown): number {
  const [num, den] = PAYLOAD_STORAGE_RATIO;
  const json = encoder.encode(JSON.stringify(payload)).length;
  return Math.ceil((json * num) / den) + EVENT_ROW_OVERHEAD_BYTES;
}

/** Counted bytes of a plan. The server counts staged events only, so not the last (the commit). */
export function countedPlanBytes(plan: Pick<ImportPlan, 'events'>): number {
  return plan.events.slice(0, -1).reduce((sum, event) => sum + countedEventBytes(event.payload), 0);
}

/** True when the plan is over the batch byte cap, so the server would refuse it part way. */
export function planTooLarge(
  plan: Pick<ImportPlan, 'events'>,
  limit: number = DEFAULT_MAX_BATCH_BYTES,
): boolean {
  return countedPlanBytes(plan) > limit;
}

/** What the pre-check found: events the group holds or will hold, the import, and the limits. */
export type ImportCapacity = Awaited<ReturnType<typeof checkImportCapacity>>;

/** The server head of the group, or null without an answer (offline, an error, a gone group). */
async function serverHead(db: BalanceDb, groupId: string): Promise<number | null> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return null;
  try {
    return (await getGroup(groupId, groupAuth(group))).head_seq;
  } catch {
    return null;
  }
}

/**
 * Checks before the first push that the import fits in the event quota of the group (04 Algorithms
 * 10.10) and that `planBytes` is under the batch byte cap. The client cannot read the quota, so the
 * defaults of the server are the limits. Hidden events of other batches count, as the server
 * counts them. Without an answer from the server the last pulled seq of this device stands in for
 * the head, which can only be lower.
 */
export async function checkImportCapacity(
  groupId: string,
  planEvents: number,
  db: BalanceDb = getDb(),
  planBytes = 0,
) {
  const head = (await serverHead(db, groupId)) ?? (await db.groups.get(groupId))?.cursor_seq ?? 0;
  // Events of the group on the server, plus events of this device that still wait to be sent.
  const used = head + (await countWaiting(groupId, db));
  const tooLarge = planBytes > DEFAULT_MAX_BATCH_BYTES;
  return {
    fits: used + planEvents <= MAX_EXPORT_EVENTS && !tooLarge,
    tooLarge,
    bytes: planBytes,
    byteLimit: DEFAULT_MAX_BATCH_BYTES,
    used,
    /** Events the import adds, the commit event included. */
    adding: planEvents,
    limit: MAX_EXPORT_EVENTS,
  };
}
