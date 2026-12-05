import { useLiveQuery } from 'dexie-react-hooks';
import { deleteGroupOnServer } from '../api/group-delete';
import { ApiError } from '../api/client';
import { getDb, type BalanceDb } from '../db/schema';
import { forgetLastCurrency } from '../features/currency/last';
import { leaveGroupOnDevice } from './security';

/**
 * A deleted group on this device (D27, O3). When this device deletes the group, or any call of
 * any device gets 410 `group_deleted` (pull, push, stream, read), the group and all its data
 * leave this device, and the app shows "This group was deleted" once.
 *
 * What is removed, by `leaveGroupOnDevice` and here:
 *
 * | Data | Where |
 * |---|---|
 * | Token, PIN grant, saved next pair | `groups` row |
 * | Log, outbox (also unsent changes), projections, conflicts | IndexedDB stores of the group |
 * | Attachment rows and photo blobs | `attachments`, `blobs` |
 * | Sync lock, rate notice, active and pending group | `meta` |
 * | Last currency used | `localStorage` |
 *
 * The rate cache is shared by all groups (public data), so it stays.
 */

/** Key in `meta`: show "This group was deleted" once. The value is `true`, never a name. */
export const DELETED_NOTICE_KEY = 'group_deleted_notice';

/**
 * Removes a deleted group from this device and sets the notice. The notice is set first, so the
 * screen that sees the group vanish shows the notice, not the start screen. Safe to call twice.
 */
export async function forgetDeletedGroup(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: DELETED_NOTICE_KEY, value: true });
  await leaveGroupOnDevice(groupId, db);
  forgetLastCurrency(groupId);
}

/** Hides the notice. */
export async function dismissDeletedNotice(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(DELETED_NOTICE_KEY);
}

/** True when the notice waits, false when not, undefined while it loads. */
export function useDeletedNotice(): boolean | undefined {
  return useLiveQuery(
    async () => (await getDb().meta.get(DELETED_NOTICE_KEY))?.value === true,
    [],
    undefined,
  );
}

/** How a delete from this device ended. */
export type DeleteOutcome =
  | 'deleted'
  /** The typed name is not the group name. */
  | 'mismatch'
  /** No connection. A delete needs the server. */
  | 'offline'
  /** The link is no longer valid on this device, or the PIN is needed. */
  | 'access'
  /** Too many tries. */
  | 'busy'
  | 'failed';

/**
 * Deletes the group on the server, then on this device (D27). A 410 means another device was
 * first: the result is the same. Local data is removed only after the server confirmed, so a
 * failed call changes nothing here.
 */
export async function deleteGroup(
  groupId: string,
  confirmName: string,
  db: BalanceDb = getDb(),
): Promise<DeleteOutcome> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return 'failed';
  try {
    await deleteGroupOnServer(
      groupId,
      { token: group.token, grant: group.grant ?? null },
      confirmName,
    );
  } catch (err) {
    if (!(err instanceof ApiError)) return 'failed';
    if (!err.isGroupDeleted) {
      if (err.kind === 'network') return 'offline';
      if (err.status === 422) return 'mismatch';
      if (err.status === 429) return 'busy';
      if (err.status === 401 || err.status === 403) return 'access';
      return 'failed';
    }
  }
  await forgetDeletedGroup(groupId, db);
  return 'deleted';
}
