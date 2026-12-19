import { ApiError, getGroup, groupAuth, keepGroupOnServer } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { forgetDeletedGroup } from '../../group/deleted';
import { createStore } from '../../state/create-store';
import { useAsyncEffect } from '../layout/task';

/**
 * The planned deletion date of an inactive group (O3), read from `GET /v1/groups/{id}`. The API
 * sends a date only in the warning period. The app reads it once each time a group opens: the
 * warning period is weeks long, so that is often enough. Offline, or on any error, there is no
 * banner.
 */
async function readPlannedDeletion(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<string | null> {
  // Offline there is nothing to read: no request, no banner. The next open reads again.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const group = await db.groups.get(groupId);
  if (group === undefined) return null;
  try {
    const info = await getGroup(groupId, groupAuth(group));
    return info.deletion_planned_on;
  } catch (err) {
    // The group is gone: the same clean up as a sync that hears 410.
    if (err instanceof ApiError && err.isGroupDeleted) await forgetDeletedGroup(groupId, db);
    return null;
  }
}

/** "Keep group": returns true when the server kept the group. */
export async function keepGroup(groupId: string, db: BalanceDb = getDb()): Promise<boolean> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return false;
  try {
    await keepGroupOnServer(groupId, groupAuth(group));
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.isGroupDeleted) await forgetDeletedGroup(groupId, db);
    return false;
  }
}

/** The planned date read last, with its group. One banner shows at a time. */
const planned = createStore<{ groupId: string; date: string } | null>(null);

/** The planned date of a group, or null. Read once for each group ID. */
export function usePlannedDeletion(groupId: string | null): {
  date: string | null;
  clear: () => void;
} {
  useAsyncEffect(
    async (signal) => {
      planned.set(null);
      if (groupId === null) return;
      const date = await readPlannedDeletion(groupId);
      if (!signal.aborted && date !== null) planned.set({ groupId, date });
    },
    [groupId],
  );
  const known = planned.use();
  return {
    date: known !== null && known.groupId === groupId ? known.date : null,
    clear: () => planned.set(null),
  };
}

/** A UTC date `YYYY-MM-DD` as a long date in the language of the app, for example "5 January 2027". */
export function formatPlannedDate(isoDate: string, locale?: string): string {
  const at = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return isoDate;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(at);
}
