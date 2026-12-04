import { liveQuery } from 'dexie';
import { getActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/schema';
import { createStore } from '../state/create-store';
import { setRetryHandler } from '../state/sync-status';
import { createSyncEngine, type SyncEngine, type SyncEngineOptions } from './engine';

/** The engine of the active group, or null. React reads it with `activeEngine.use()`. */
export const activeEngine = createStore<SyncEngine | null>(null);

/**
 * Starts sync for the active group of this device and follows changes: another active group,
 * or a new token for the same group (a new link after "link no longer valid") restarts the
 * engine. Registers the pill's Retry handler. Returns a function that stops everything.
 */
export function startSync(
  db: BalanceDb = getDb(),
  options: Omit<SyncEngineOptions, 'groupId' | 'db'> = {},
): () => void {
  let engine: SyncEngine | null = null;
  let key: { groupId: string; token: string } | null = null;

  const replace = (next: { groupId: string; token: string } | null) => {
    if (key?.groupId === next?.groupId && key?.token === next?.token) return;
    engine?.stop();
    engine = null;
    key = next;
    if (next !== null) {
      engine = createSyncEngine({ ...options, groupId: next.groupId, db });
      engine.start();
    }
    const current = engine;
    setRetryHandler(current === null ? undefined : () => current.requestSync('retry'));
    activeEngine.set(current);
  };

  const sub = liveQuery(async () => {
    const groupId = await getActiveGroupId(db);
    const group = groupId === undefined ? undefined : await db.groups.get(groupId);
    return group === undefined ? null : { groupId: group.group_id, token: group.token };
  }).subscribe({
    next: replace,
    error: () => replace(null),
  });

  return () => {
    sub.unsubscribe();
    replace(null);
  };
}
