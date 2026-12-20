import { ApiError, getGroup, groupAuth, postToGroup, type GroupAuth } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/store';
import { forgetDeletedGroup } from '../../group/deleted';
import { createStore } from '../../state/store';
import { useAsyncEffect } from '../../components/useTask';

// A deleted group on this device (D27, O3, T7), for the Settings screens.
export {
  deleteGroup,
  dismissDeletedNotice,
  useDeletedNotice,
  useHeldGroup,
  wipeDeletedGroup,
  type DeleteOutcome,
} from '../../group/deleted';

/** Runs a call of a stored group; a 410 cleans up as a sync that hears it. */
async function withGroup<T>(
  groupId: string,
  db: BalanceDb,
  work: (auth: GroupAuth) => Promise<T>,
  failed: T,
): Promise<T> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return failed;
  try {
    return await work(groupAuth(group));
  } catch (err) {
    if (err instanceof ApiError && err.isGroupDeleted) await forgetDeletedGroup(groupId, db);
    return failed;
  }
}

/**
 * The planned deletion date of an inactive group (O3). The API sends one only in the warning
 * period, which is weeks long, so the app reads it once each time a group opens. Offline, or on
 * any error, there is no banner.
 */
async function readPlannedDeletion(groupId: string, db: BalanceDb): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  return withGroup(
    groupId,
    db,
    async (auth) => (await getGroup(groupId, auth)).deletion_planned_on,
    null,
  );
}

/** "Keep group": true when the server kept the group. */
export const keepGroup = (groupId: string, db: BalanceDb = getDb()): Promise<boolean> =>
  withGroup(
    groupId,
    db,
    async (auth) => {
      await postToGroup('keep', groupId, auth);
      return true;
    },
    false,
  );

/** The planned date read last, with its group. One banner shows at a time. */
const planned = createStore<{ groupId: string; date: string } | null>(null);

/** Read once for each group ID. */
export function usePlannedDeletion(groupId: string | null): {
  date: string | null;
  clear: () => void;
} {
  useAsyncEffect(
    async (signal) => {
      planned.set(null);
      if (groupId === null) return;
      const date = await readPlannedDeletion(groupId, getDb());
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

/** A UTC `YYYY-MM-DD` as a long date, for example "5 January 2027". */
export function formatPlannedDate(isoDate: string, locale?: string): string {
  const at = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return isoDate;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(at);
}
