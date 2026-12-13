import { useLiveQuery } from 'dexie-react-hooks';
import { deleteGroupOnServer } from '../api/group-delete';
import { ApiError } from '../api/client';
import { getDb, type BalanceDb, type GroupRow } from '../db/schema';
import { forgetLastCurrency } from '../features/currency/last';
import { countWaiting } from '../sync/outbox';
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
 *
 * Unsent changes (security review T7): when this device still has changes the server never took,
 * a 410 does not wipe at once. The group row gets `deleted_held`, sync stays stopped for it, and
 * the deleted screen shows the count, "Export my copy", and "Remove from this device". Only that
 * button wipes. With no unsent change the wipe is at once, as before.
 *
 * The public demo group (D36) is wiped at once even with unsent changes: a reset replaced it with
 * a fresh copy, and changes to sample data are not worth a copy. Its notice says "reset".
 */

/** Key in `meta`: show "This group was deleted" once. The value is `true`, never a name. */
export const DELETED_NOTICE_KEY = 'group_deleted_notice';
/** Value of `DELETED_NOTICE_KEY` when the deleted group was the demo group (D36). */
export const DEMO_RESET_NOTICE = 'demo';

/** Which notice waits: a deleted group, or a demo group that was reset. */
export type DeletedNotice = 'group' | 'demo';

/**
 * Removes a deleted group from this device and sets the notice. The notice is set first, so the
 * screen that sees the group vanish shows the notice, not the start screen. Safe to call twice.
 */
export async function wipeDeletedGroup(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const row = await db.groups.get(groupId);
  // A second call (the stream and a pull can both hear the 410) finds no row: it keeps the
  // notice the first call set, so a demo reset still says "reset".
  const waiting = (await db.meta.get(DELETED_NOTICE_KEY))?.value;
  if (row !== undefined || waiting === undefined) {
    const demo = (row?.demo ?? null) !== null;
    await db.meta.put({ key: DELETED_NOTICE_KEY, value: demo ? DEMO_RESET_NOTICE : true });
  }
  await leaveGroupOnDevice(groupId, db);
  forgetLastCurrency(groupId);
}

/**
 * The server said the group was deleted. With no unsent change, remove it from this device. With
 * unsent changes, keep everything and mark the group as held, so the member can export a copy
 * first (T7). Safe to call twice.
 */
export async function forgetDeletedGroup(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const demo = ((await db.groups.get(groupId))?.demo ?? null) !== null;
  if (!demo && (await countWaiting(db, groupId)) > 0) {
    await db.groups.update(groupId, { deleted_held: true });
    return;
  }
  await wipeDeletedGroup(groupId, db);
}

/** The group on this device that the server deleted and that still holds unsent changes. */
export function useHeldGroup(): GroupRow | null | undefined {
  return useLiveQuery(
    async () =>
      (await getDb()
        .groups.filter((g) => g.deleted_held === true)
        .first()) ?? null,
    [],
    undefined,
  );
}

/** Number of unsent changes of a group, live. Undefined for the first moment. */
export function useUnsentCount(groupId: string): number | undefined {
  return useLiveQuery(async () => countWaiting(getDb(), groupId), [groupId], undefined);
}

/** Hides the notice. */
export async function dismissDeletedNotice(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(DELETED_NOTICE_KEY);
}

/** The notice that waits, false when none, undefined while it loads. */
export function useDeletedNotice(): DeletedNotice | false | undefined {
  return useLiveQuery(
    async () => {
      const value = (await getDb().meta.get(DELETED_NOTICE_KEY))?.value;
      if (value === DEMO_RESET_NOTICE) return 'demo';
      return value === true ? 'group' : false;
    },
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

/** Outcomes for refused deletes, by HTTP status. */
const DELETE_REFUSALS: Partial<Record<number, DeleteOutcome>> = {
  401: 'access',
  403: 'access',
  422: 'mismatch',
  429: 'busy',
};

/** What a failed server delete means here; null when the group is gone anyway (410). */
function deleteFailure(err: unknown): DeleteOutcome | null {
  if (!(err instanceof ApiError)) return 'failed';
  if (err.isGroupDeleted) return null;
  if (err.kind === 'network') return 'offline';
  return DELETE_REFUSALS[err.status] ?? 'failed';
}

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
    const failure = deleteFailure(err);
    if (failure !== null) return failure;
  }
  // The member saw the unsent-changes warning before the delete, so there is no hold here.
  await wipeDeletedGroup(groupId, db);
  return 'deleted';
}
