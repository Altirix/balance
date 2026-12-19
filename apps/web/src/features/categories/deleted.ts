import type { ProjectionState } from '@balance/core';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import type { Who } from '../../group/queue';
import { prepareRestoreOther, submitRollback } from '../activity/rollback';
import type { DeletedRow } from './pages';

const NO_DAYS: ReadonlyMap<string, string> = new Map();

/** The day each delete happened, from the log or the outbox, in the group time zone. */
export function useDeletedDays(
  rows: readonly DeletedRow[],
  timeZone: string,
): ReadonlyMap<string, string> {
  const ids = rows.map((r) => r.eventId);
  return useLiveQuery(
    async () => {
      const db = getDb();
      const [stored, queued] = await Promise.all([db.events.bulkGet(ids), db.outbox.bulkGet(ids)]);
      const isoDays = new Map<string, string>();
      ids.forEach((id, i) => {
        const at = stored[i]?.server_ts ?? queued[i]?.event.client_ts;
        if (at !== undefined) isoDays.set(id, dateInZone(timeZone, new Date(at)));
      });
      const day = shortDatesFor([...isoDays.values()], dateInZone(timeZone));
      return new Map([...isoDays].map(([id, iso]) => [id, day(iso)]));
    },
    [ids.join(','), timeZone],
    NO_DAYS,
  );
}

/** Restore a deleted category: undo its delete, as the activity log would. */
export async function restoreDeleted(
  who: Who,
  state: ProjectionState,
  row: DeletedRow,
  timeZone: string,
): Promise<void> {
  const prepared = prepareRestoreOther(state, row.id, timeZone);
  if (prepared === null) throw new Error('nothing to restore');
  await submitRollback(who, prepared);
}
