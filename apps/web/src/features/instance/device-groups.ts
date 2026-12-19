import { setActiveGroupId } from '../../db/identity';
import { MIN_KEY, MAX_KEY } from '../../db/store';
import { useLiveQuery } from '../../db/live';
import { getDb, type BalanceDb } from '../../db/schema';
import { loadState } from '../../group/local';
import { buildBalanceView, type Direction } from '../settlements/model';

/** One group on this device, as the returning start screen lists it (board LandingReturning). */
export interface DeviceGroup {
  groupId: string;
  name: string;
  currency: string;
  people: number;
  /** The member's balance in base minor units, or null before "Who are you". */
  amount: number | null;
  direction: Direction | null;
  /** Time of the newest change in the group (`client_ts`), or null for an empty log. */
  lastActivity: string | null;
}

async function lastActivity(groupId: string, db: BalanceDb): Promise<string | null> {
  const [confirmed, local] = await Promise.all([
    db.events.where('[group_id+seq]').between([groupId, MIN_KEY], [groupId, MAX_KEY]).last(),
    db.outbox
      .where('[group_id+local_order]')
      .between([groupId, MIN_KEY], [groupId, MAX_KEY])
      .last(),
  ]);
  const times = [confirmed?.client_ts, local?.event.client_ts].filter(
    (ts): ts is string => typeof ts === 'string',
  );
  return times.sort().at(-1) ?? null;
}

async function readGroup(
  row: { group_id: string; name: string; base_currency: string; selected_member_id: string | null },
  db: BalanceDb,
): Promise<DeviceGroup> {
  const [state, last] = await Promise.all([
    loadState(row.group_id, db),
    lastActivity(row.group_id, db),
  ]);
  const memberId = row.selected_member_id;
  const view = memberId === null ? null : buildBalanceView(state, memberId);
  const people =
    view?.rows.length ?? Object.values(state.members).filter((m) => !m.archived).length;
  return {
    groupId: row.group_id,
    name: row.name,
    currency: view?.currency ?? row.base_currency,
    people,
    amount: view?.me?.amount ?? null,
    direction: view?.me?.direction ?? null,
    lastActivity: last,
  };
}

/**
 * Every group on this device, newest activity first. A row that a join is still filling in (no
 * name yet) is left out. Undefined for the first moment.
 */
async function readDeviceGroups(db: BalanceDb = getDb()): Promise<DeviceGroup[]> {
  const rows = (await db.groups.toArray()).filter((g) => g.name !== '');
  const groups = await Promise.all(rows.map((row) => readGroup(row, db)));
  return groups.sort((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
}

/** Every group on this device, live, for the returning start screen. */
export function useDeviceGroups(): DeviceGroup[] | undefined {
  return useLiveQuery(() => readDeviceGroups(), [], undefined);
}

/** Makes a group of this device the open one; the group screens then show it. */
export const openGroup = (groupId: string): Promise<void> => setActiveGroupId(groupId);
