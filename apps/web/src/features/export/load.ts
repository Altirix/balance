import { getDb, type BalanceDb } from '../../db/schema';
import { loadEvents, loadOutbox } from '../../group/local';
import type { ExportInput } from './json-export';

/**
 * Reads what the JSON export needs from this device: the confirmed log and the outbox events
 * that still wait. A rejected event is not part of the state, so it is not exported.
 */
export async function loadExportInput(
  groupId: string,
  now: Date = new Date(),
  db: BalanceDb = getDb(),
): Promise<ExportInput> {
  const [confirmed, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  return {
    confirmed,
    pending: outbox.filter((row) => row.state !== 'rejected').map((row) => row.event),
    now,
  };
}
