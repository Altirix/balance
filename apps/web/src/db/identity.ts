import { newId } from '@balance/schema';
import { getDb, type BalanceDb, type GroupRow } from './schema';

const DEVICE_ID_KEY = 'device_id';

/** Returns the device ID. Makes and stores a UUIDv7 on first call. Stable after that. */
export async function getDeviceId(db: BalanceDb = getDb()): Promise<string> {
  return db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(DEVICE_ID_KEY);
    if (typeof row?.value === 'string') return row.value;
    const id = newId();
    await db.meta.put({ key: DEVICE_ID_KEY, value: id });
    return id;
  });
}

/** Group the member opened. Used to route "/" to the right place. */
export const ACTIVE_GROUP_KEY = 'active_group_id';

export async function getActiveGroupId(db: BalanceDb = getDb()): Promise<string | undefined> {
  const row = await db.meta.get(ACTIVE_GROUP_KEY);
  return typeof row?.value === 'string' ? row.value : undefined;
}

export async function setActiveGroupId(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: ACTIVE_GROUP_KEY, value: groupId });
}

export async function getGroup(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<GroupRow | undefined> {
  return db.groups.get(groupId);
}

/** The group token, or undefined if this device has no such group. */
export async function getGroupToken(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<string | undefined> {
  return (await db.groups.get(groupId))?.token;
}

/** Selected member for a group, or null before "Who are you". */
export async function getSelectedMember(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<string | null> {
  return (await db.groups.get(groupId))?.selected_member_id ?? null;
}

/** Remember which member this device is. The group must exist. */
export async function setSelectedMember(
  groupId: string,
  memberId: string | null,
  db: BalanceDb = getDb(),
): Promise<void> {
  const updated = await db.groups.update(groupId, { selected_member_id: memberId });
  if (updated === 0) throw new Error('Unknown group');
}

/** Store a group token. Keeps existing group data when the group is already known. */
export async function saveGroupToken(
  groupId: string,
  token: string,
  db: BalanceDb = getDb(),
): Promise<void> {
  await db.transaction('rw', db.groups, async () => {
    const existing = await db.groups.get(groupId);
    if (existing) {
      await db.groups.update(groupId, { token });
    } else {
      await db.groups.put({
        group_id: groupId,
        token,
        name: '',
        base_currency: '',
        selected_member_id: null,
        cursor_seq: 0,
      });
    }
  });
}
