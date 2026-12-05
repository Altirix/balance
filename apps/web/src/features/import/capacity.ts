import { MAX_EXPORT_EVENTS } from '@balance/schema';
import { getGroup } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { countWaiting } from '../../sync/outbox';

/** What the pre-check found: events the group holds or will hold, the import, and the limit. */
export interface ImportCapacity {
  /** True when the import fits under the limit. */
  readonly fits: boolean;
  /** Events of the group on the server, plus events of this device that still wait to be sent. */
  readonly used: number;
  /** Events the import adds, the commit event included. */
  readonly adding: number;
  readonly limit: number;
}

/** Reads the server head, or null when there is no answer (offline, error, a gone group). */
async function serverHead(db: BalanceDb, groupId: string): Promise<number | null> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return null;
  try {
    const info = await getGroup(groupId, { token: group.token, grant: group.grant ?? null });
    return info.head_seq;
  } catch {
    return null;
  }
}

/**
 * Checks, before the first push, that the import fits in the event quota of the group
 * (04 Algorithms 10.10). The client cannot read the quota, so `MAX_EXPORT_EVENTS`, the default of
 * `quota.maxEventsPerGroup`, is the limit. Hidden events of other batches count too, as the
 * server counts them. The head comes from `GET /v1/groups/{id}`; without an answer the last pulled
 * seq of this device is used, which can only be lower than the head.
 */
export async function checkImportCapacity(
  groupId: string,
  planEvents: number,
  db: BalanceDb = getDb(),
): Promise<ImportCapacity> {
  const head = (await serverHead(db, groupId)) ?? (await db.groups.get(groupId))?.cursor_seq ?? 0;
  const used = head + (await countWaiting(db, groupId));
  return {
    fits: used + planEvents <= MAX_EXPORT_EVENTS,
    used,
    adding: planEvents,
    limit: MAX_EXPORT_EVENTS,
  };
}
