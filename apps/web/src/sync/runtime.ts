import { liveQuery } from '../db/live';
import { getActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/store';
import { activeEngine, setRetryHandler } from '../state/sync-status';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { kickUploads, withUploads } from '../features/attachments/queue';
import { createRateHook } from './rates';

/** A change of any of these restarts the engine. */
interface Key {
  groupId: string;
  token: string;
  grant: string | null;
}

/**
 * Syncs the active group. Another active group, or a new token or grant (a new link, the PIN
 * after a PIN change), restarts the engine. Returns a function that stops everything.
 */
export function startSync(
  db: BalanceDb = getDb(),
  options: Omit<SyncEngineOptions, 'groupId' | 'db'> = {},
): () => void {
  let engine: SyncEngine | null = null;
  let key: Key | null = null;
  /** Groups whose photo queue this call started. */
  const kicked = new Set<string>();

  const replace = (next: Key | null) => {
    const same = (field: keyof Key) => key?.[field] === next?.[field];
    if (same('groupId') && same('token') && same('grant')) return;
    engine?.stop();
    engine = null;
    key = next;
    if (next !== null) {
      engine = new SyncEngine({
        afterPull: withUploads(createRateHook()),
        ...options,
        groupId: next.groupId,
        db,
      });
      engine.start();
      // The queue resets a photo a closed tab left `uploading`: on any screen, before any pull.
      if (!kicked.has(next.groupId)) {
        kicked.add(next.groupId);
        kickUploads(next.groupId, { db });
      }
    }
    const current = engine;
    setRetryHandler(current === null ? undefined : () => current.requestSync('retry'));
    activeEngine.set(current);
  };

  const sub = liveQuery(async () => {
    const groupId = await getActiveGroupId(db);
    const group = groupId === undefined ? undefined : await db.groups.get(groupId);
    // A held deleted group keeps its unsent changes but never syncs again.
    return group === undefined || group.deleted_held === true
      ? null
      : { groupId: group.group_id, token: group.token, grant: group.grant ?? null };
  }).subscribe({
    next: replace,
    error: () => replace(null),
  });

  return () => {
    sub.unsubscribe();
    replace(null);
  };
}
