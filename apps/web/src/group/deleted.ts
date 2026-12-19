import { useLiveQuery } from '../db/live';
import { ApiError, classifyError, type ErrorTable, postToGroup } from '../api/client';
import { getDb, type BalanceDb, type GroupRow } from '../db/store';
import { countWaiting } from '../sync/waiting';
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
  if (!demo && (await countWaiting(groupId, db)) > 0) {
    await db.groups.update(groupId, { deleted_held: true });
    return;
  }
  await wipeDeletedGroup(groupId, db);
}

/** The group on this device that the server deleted and that still holds unsent changes. */
export function useHeldGroup(): GroupRow | null | undefined {
  return useLiveQuery(
    async () => (await getDb().groups.toArray()).find((g) => g.deleted_held === true) ?? null,
    [],
    undefined,
  );
}

/** Number of unsent changes of a group, live. Undefined for the first moment. */
export function useUnsentCount(groupId: string): number | undefined {
  return useLiveQuery(async () => countWaiting(groupId), [groupId], undefined);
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

/** Refusals of a delete in the order they are checked. A 410 means another device was first. */
const DELETE_FAILURES = [
  [(e) => e.isGroupDeleted, 'deleted'],
  [(e) => e.kind === 'network', 'offline'],
  [(e) => e.status === 422, 'mismatch'],
  [(e) => e.status === 429, 'busy'],
  [(e) => e.status === 401 || e.status === 403, 'access'],
] as const satisfies ErrorTable<DeleteOutcome>;

/**
 * Deletes the group on the server, then on this device (D27). Local data is removed only after
 * the server confirmed, so a failed call changes nothing here.
 */
export async function deleteGroup(
  groupId: string,
  confirmName: string,
  db: BalanceDb = getDb(),
): Promise<DeleteOutcome> {
  const group = await db.groups.get(groupId);
  if (group === undefined) return 'failed';
  const body = { confirm_name: confirmName };
  const outcome = await postToGroup('delete', groupId, group, body).then(
    (): DeleteOutcome => 'deleted',
    (err: unknown) => {
      if (!(err instanceof ApiError)) return 'failed';
      return classifyError(err, DELETE_FAILURES, 'failed');
    },
  );
  // The member saw the unsent-changes warning before the delete, so there is no hold here.
  if (outcome === 'deleted') await wipeDeletedGroup(groupId, db);
  return outcome;
}
