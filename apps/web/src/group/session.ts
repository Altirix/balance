import { liveCache, useLiveQuery } from '../db/live';
import { getActiveGroupId } from '../db/identity';
import { getDb, type BalanceDb, type GroupRow } from '../db/store';

export type GroupSession =
  | { status: 'loading' }
  | { status: 'none' }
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

export function useGroupSession(): GroupSession {
  return useLiveQuery(() => readSession(), [], LOADING, KEPT);
}
