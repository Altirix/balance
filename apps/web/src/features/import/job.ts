import { ClientEvent } from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { IMPORT_JOB_KEY_PREFIX } from './constants';

/**
 * An import that has been started and is not finished. It lives in `meta`, so a reload finds it.
 * The batch events sit in the outbox. `commit` is the last event of the batch: it is made when the
 * import starts, so its ID stays the same, but it goes to the outbox only after every other event
 * of the batch is on the server. That is how a batch never shows as done before its commit event
 * is accepted, whatever happens in between.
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

/** Keeps the job of a group. */
export async function saveJob(job: ImportJob, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: keyOf(job.groupId), value: job });
}

/** The unfinished job of a group, or null. A value that is not a job is ignored. */
export async function loadJob(groupId: string, db: BalanceDb = getDb()): Promise<ImportJob | null> {
  const row = await db.meta.get(keyOf(groupId));
  const value = row?.value as Partial<ImportJob> | undefined;
  if (
    value === undefined ||
    value === null ||
    value.groupId !== groupId ||
    typeof value.batchId !== 'string' ||
    !Array.isArray(value.eventIds)
  ) {
    return null;
  }
  const commit = ClientEvent.safeParse(value.commit);
  if (!commit.success || commit.data.type !== 'import.committed') return null;
  return {
    groupId,
    batchId: value.batchId,
    eventIds: value.eventIds.filter((id): id is string => typeof id === 'string'),
    commit: commit.data,
    expenses: Number(value.expenses ?? 0),
    settlements: Number(value.settlements ?? 0),
    members: Number(value.members ?? 0),
  };
}

/** Forgets the job of a group. */
export async function clearJob(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(keyOf(groupId));
}
