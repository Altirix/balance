import { getDb, type BalanceDb, type OutboxRow, type OutboxState } from '../db/schema';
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
  return db.outbox
    .where('[group_id+state]')
    .anyOf(WAITING_STATES.map((state) => [groupId, state]))
    .count();
}

/** Count the outbox and show it in the sync pill. */
export async function refreshPendingCount(db: BalanceDb = getDb()): Promise<void> {
  setPendingCount(await db.outbox.where('state').anyOf(WAITING_STATES).count());
}
