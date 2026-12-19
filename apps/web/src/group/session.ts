import { liveCache, useLiveQuery } from '../db/live';
import { getActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb, type GroupRow } from '../db/schema';

/** What this device knows about the group it uses. */
export type GroupSession =
  | { status: 'loading' }
  /** No group on this device. */
  | { status: 'none' }
  /** A group is stored but the member is not chosen. */
  | { status: 'no-member'; group: GroupRow }
  | { status: 'ready'; group: GroupRow; memberId: string };

export async function readSession(db: BalanceDb = getDb()): Promise<GroupSession> {
  const groupId = await getActiveGroupId(db);
  const group = groupId === undefined ? undefined : await db.groups.get(groupId);
  if (!group) return { status: 'none' };
  if (group.selected_member_id === null) return { status: 'no-member', group };
  return { status: 'ready', group, memberId: group.selected_member_id };
}

const LOADING: GroupSession = { status: 'loading' };
const KEPT = liveCache<GroupSession>();

/** Live view of the stored group and member choice. Updates when IndexedDB changes. */
export function useGroupSession(): GroupSession {
  return useLiveQuery(() => readSession(), [], LOADING, KEPT);
}
