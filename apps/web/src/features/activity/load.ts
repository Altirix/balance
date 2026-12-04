import { useLiveQuery } from 'dexie-react-hooks';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadEvents, loadOutbox } from '../../group/local';
import { buildActivity, type LooseEvent } from './build';
import type { ActivityModel } from './types';

/** Reads the confirmed log and the outbox of a group and builds the feed. */
export async function loadActivity(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<ActivityModel> {
  const [events, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  return buildActivity({ groupId, events: events as unknown as LooseEvent[], outbox });
}

/**
 * Live feed of a group. It rebuilds when IndexedDB changes, not on each render, so the
 * entity histories are computed once for each change. Undefined for the first moment.
 */
export function useActivity(groupId: string | undefined): ActivityModel | undefined {
  return useLiveQuery(
    () => (groupId === undefined ? undefined : loadActivity(groupId)),
    [groupId],
    undefined,
  );
}
