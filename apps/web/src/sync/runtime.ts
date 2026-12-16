import { liveQuery } from '../db/live';
import { useCallback, useSyncExternalStore } from 'react';
import { getActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/schema';
import { createStore } from '../state/create-store';
import { setRetryHandler } from '../state/sync-status';
import {
  createSyncEngine,
  type EngineStatus,
  type SyncEngine,
  type SyncEngineOptions,
} from './engine';
import { kickUploads, withUploads } from '../features/attachments/queue';
import { createRateHook } from './rates';

/** What restarts the engine when it changes: the group, its token, or its PIN grant. */
interface Key {
  groupId: string;
  token: string;
  grant: string | null;
}

/** The engine of the active group, or null. React reads it with `activeEngine.use()`. */
export const activeEngine = createStore<SyncEngine | null>(null);

/** Live status of the active group's engine, or null when sync is not running. */
export function useSyncEngineStatus(): EngineStatus | null {
  const engine = activeEngine.use();
  const subscribe = useCallback(
    (listener: () => void) => engine?.status.subscribe(listener) ?? (() => undefined),
    [engine],
  );
  const get = () => engine?.status.get() ?? null;
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * Starts sync for the active group of this device and follows changes: another active group,
 * or a new token or PIN grant for the same group (a new link after "link no longer valid", or
 * the PIN entered after a PIN change) restarts the engine. Registers the pill's Retry handler. Returns a function that stops everything.
 */
export function startSync(
  db: BalanceDb = getDb(),
  options: Omit<SyncEngineOptions, 'groupId' | 'db'> = {},
): () => void {
  let engine: SyncEngine | null = null;
  let key: Key | null = null;
  /** Groups whose photo queue was started by this call (once each, at the first engine). */
  const kicked = new Set<string>();

  const replace = (next: Key | null) => {
    const same = (field: keyof Key) => key?.[field] === next?.[field];
    if (same('groupId') && same('token') && same('grant')) return;
    engine?.stop();
    engine = null;
    key = next;
    if (next !== null) {
      engine = createSyncEngine({
        afterPull: withUploads(createRateHook()),
        ...options,
        groupId: next.groupId,
        db,
      });
      engine.start();
      // A photo left `uploading` by a closed tab is reset by the queue. Start it once here, so
      // that happens on any screen and before the first pull (which may never end offline).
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
    // A group the server deleted stays on the device with unsent changes, but never syncs again.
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
