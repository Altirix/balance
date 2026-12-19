import { useLiveQuery } from '../db/live';
import { ApiError, classifyError, type ErrorTable, postToGroup } from '../api/client';
import { getDb, type BalanceDb, type GroupRow } from '../db/store';
import { countWaiting } from '../sync/outbox';
import { forgetLastCurrency } from '../features/currency/last';
import { leaveGroupOnDevice } from './security';

/*
 * A deleted group (D27, O3): when this device deletes it, or any call gets 410 `group_deleted`,
 * the group and all its data leave this device (the shared rate cache stays), and the app says
 * "This group was deleted" once. With unsent changes (T7) a 410 only marks the row
 * `deleted_held`: sync stops, and the member can export a copy before "Remove from this device".
 * The demo group (D36) is wiped at once: a reset replaced it, and its notice says "reset".
 */

/** The `meta` value is `true` (or `DEMO_RESET_NOTICE`), never a name. */
export const DELETED_NOTICE_KEY = 'group_deleted_notice';
export const DEMO_RESET_NOTICE = 'demo';

export type DeletedNotice = 'group' | 'demo';

/**
 * The notice is set first, so the screen that sees the group vanish shows it, not the start
 * screen. Safe to call twice.
 */
export async function wipeDeletedGroup(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const row = await db.groups.get(groupId);
  // A second call (the stream and a pull both heard the 410) keeps the first call's notice.
  const waiting = (await db.meta.get(DELETED_NOTICE_KEY))?.value;
  if (row !== undefined || waiting === undefined) {
    const demo = (row?.demo ?? null) !== null;
    await db.meta.put({ key: DELETED_NOTICE_KEY, value: demo ? DEMO_RESET_NOTICE : true });
  }
  await leaveGroupOnDevice(groupId, db);
  forgetLastCurrency(groupId);
}

/** The server said the group was deleted: wipe it, or hold it with its unsent changes (T7). */
export async function forgetDeletedGroup(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const demo = ((await db.groups.get(groupId))?.demo ?? null) !== null;
  if (!demo && (await countWaiting(groupId, db)) > 0) {
    await db.groups.update(groupId, { deleted_held: true });
    return;
  }
  await wipeDeletedGroup(groupId, db);
}

export function useHeldGroup(): GroupRow | null | undefined {
  return useLiveQuery(
    async () => (await getDb().groups.toArray()).find((g) => g.deleted_held === true) ?? null,
    [],
    undefined,
  );
}

export function useUnsentCount(groupId: string): number | undefined {
  return useLiveQuery(async () => countWaiting(groupId), [groupId], undefined);
}

export async function dismissDeletedNotice(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(DELETED_NOTICE_KEY);
}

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

/** `mismatch`: the typed name is not the group name. `access`: the link or PIN no longer works. */
export type DeleteOutcome = 'deleted' | 'mismatch' | 'offline' | 'access' | 'busy' | 'failed';

/** In order. A 410 means another device was first. */
const DELETE_FAILURES = [
  [(e) => e.isGroupDeleted, 'deleted'],
  [(e) => e.kind === 'network', 'offline'],
  [(e) => e.status === 422, 'mismatch'],
  [(e) => e.status === 429, 'busy'],
  [(e) => e.status === 401 || e.status === 403, 'access'],
] as const satisfies ErrorTable<DeleteOutcome>;

/** On the server, then here (D27): a failed call changes nothing on this device. */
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
