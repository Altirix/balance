import { getDb, type BalanceDb, type OutboxRow, type OutboxState } from '../db/store';
import { setPendingCount } from '../state/sync-status';

/**
 * Outbox states that wait for a push. `sending` after a reload means the reply was never read;
 * `error` is the version 1 name of `pending`.
 */
const WAITING_STATES = ['pending', 'sending', 'error'] as const satisfies readonly OutboxState[];

/** True when the outbox row still needs a push. */
export function isWaiting(row: Pick<OutboxRow, 'state'>): boolean {
  return WAITING_STATES.some((state) => state === row.state);
}

/**
 * Changes of a group that the server does not have yet: the "n waiting" of the pill. Counted on
 * the `[group_id+state]` index, so no row is read: a whole import can wait in the outbox.
 */
export function countWaiting(groupId: string, db: BalanceDb = getDb()): Promise<number> {
  const ranges = WAITING_STATES.map((state) => IDBKeyRange.only([groupId, state]));
  return db.outbox.count('[group_id+state]', ranges);
}

/** Count the outbox and show it in the sync pill. */
export async function refreshPendingCount(db: BalanceDb = getDb()): Promise<void> {
  setPendingCount(
    await db.outbox.count(
      'state',
      WAITING_STATES.map((s) => IDBKeyRange.only(s)),
    ),
  );
}
