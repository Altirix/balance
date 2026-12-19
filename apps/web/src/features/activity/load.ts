import { getDeviceId } from '../../db/identity';
import { useLiveQuery } from '../../db/live';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadEvents, loadOutbox } from '../../group/local';
import { readSession } from '../../group/session';
import { buildActivity } from './build';
import type { ActivityModel } from './types';

/** Reads the confirmed log and the outbox of a group and builds the feed. */
export async function loadActivity(
  groupId: string,
  db: BalanceDb = getDb(),
  meId?: string,
): Promise<ActivityModel> {
  const [events, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  return buildActivity({ groupId, events, outbox, meId });
}

/**
 * Reads this device's ID, to label its own entries, and hands it to `use`. For an effect: the
 * returned function stops a read that has not finished.
 */
export function readOwnDeviceId(use: (id: string) => void): () => void {
  let live = true;
  getDeviceId().then(
    (id) => {
      if (live) use(id);
    },
    // Without an ID no entry is labelled as this device's.
    () => undefined,
  );
  return () => {
    live = false;
  };
}

/** The last feed built for each group and member, shown at once when the tab opens again. */
const lastFeeds = new Map<string, ActivityModel>();

/**
 * Live feed of a group. It rebuilds when IndexedDB changes, not on each render, so the
 * entity histories are computed once for each change. Coming back to the tab shows the last
 * feed while the new one builds, so the screen never moves in empty; undefined only the first
 * time.
 */
export function useActivity(groupId: string | undefined, meId?: string): ActivityModel | undefined {
  const key = `${groupId ?? ''}:${meId ?? ''}`;
  return useLiveQuery(
    () =>
      groupId === undefined
        ? undefined
        : loadActivity(groupId, getDb(), meId).then((feed) => {
            lastFeeds.set(key, feed);
            return feed;
          }),
    [groupId, meId],
    lastFeeds.get(key),
  );
}

/**
 * Builds the feed of the group in use before the tab opens (the router waits for it, app/lazy.tsx),
 * so the tab moves in with its list. A feed built before is shown at once and refreshed after.
 */
export async function prepareActivity(): Promise<void> {
  const session = await readSession();
  if (session.status !== 'ready') return;
  const groupId = session.group.group_id;
  const key = `${groupId}:${session.memberId}`;
  const fresh = loadActivity(groupId, getDb(), session.memberId).then((feed) => {
    lastFeeds.set(key, feed);
  });
  if (!lastFeeds.has(key)) await fresh;
}
