import { newId } from '@balance/schema';
import { getDb, type BalanceDb } from './store';

const DEVICE_ID_KEY = 'device_id';

/** Made and stored on first call, stable after that. */
export async function getDeviceId(db: BalanceDb = getDb()): Promise<string> {
  return db.transaction('rw', ['meta'], async (tx) => {
    const row = await tx.meta.get(DEVICE_ID_KEY);
    if (typeof row?.value === 'string') return row.value;
    const id = newId();
    await tx.meta.put({ key: DEVICE_ID_KEY, value: id });
    return id;
  });
}

/** This device's id, or null before it has one (it gets one with its first change). */
export async function readDeviceId(db: BalanceDb = getDb()): Promise<string | null> {
  const row = await db.meta.get(DEVICE_ID_KEY);
  return typeof row?.value === 'string' ? row.value : null;
}

/** Group the member opened: where "/" goes. */
export const ACTIVE_GROUP_KEY = 'active_group_id';

export async function getActiveGroupId(db: BalanceDb = getDb()): Promise<string | undefined> {
  const row = await db.meta.get(ACTIVE_GROUP_KEY);
  return typeof row?.value === 'string' ? row.value : undefined;
}

export async function setActiveGroupId(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: ACTIVE_GROUP_KEY, value: groupId });
}

export async function setSelectedMember(
  groupId: string,
  memberId: string | null,
  db: BalanceDb = getDb(),
): Promise<void> {
  const updated = await db.groups.update(groupId, { selected_member_id: memberId });
  if (updated === 0) throw new Error('Unknown group');
}
