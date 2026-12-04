import { useCallback, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb, type BalanceDb } from '../db/schema';
import type { EngineStatus } from './engine';
import { loadSyncNotices, type SyncNoticesData } from './notices';
import { loadRateNotice } from './rate-notice';
import { activeEngine } from './runtime';

const EMPTY: SyncNoticesData = { conflicts: [], rejected: [] };

/** Live conflict notices and rejected events of a group. Empty while loading or without group. */
export function useSyncNotices(
  groupId: string | undefined,
  db: BalanceDb = getDb(),
): SyncNoticesData {
  return useLiveQuery(
    () => (groupId === undefined ? EMPTY : loadSyncNotices(db, groupId)),
    [groupId, db],
    EMPTY,
  );
}

/** Live status of the active group's engine, or null when sync is not running. */
export function useSyncEngineStatus(): EngineStatus | null {
  const engine = activeEngine.use();
  const subscribe = useCallback(
    (listener: () => void) => (engine === null ? () => {} : engine.status.subscribe(listener)),
    [engine],
  );
  const get = () => (engine === null ? null : engine.status.get());
  return useSyncExternalStore(subscribe, get, get);
}

/** Live count of entries whose balances a confirmed rate changed (D13). 0 when none. */
export function useRateNotice(groupId: string | undefined, db: BalanceDb = getDb()): number {
  return useLiveQuery(
    () => (groupId === undefined ? 0 : loadRateNotice(db, groupId)),
    [groupId, db],
    0,
  );
}
