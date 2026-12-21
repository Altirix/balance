import { countedState, overallBalance, type CurrencyAmount } from '@balance/core';
import { setActiveGroupId } from '../../db/identity';
import { useLiveQuery } from '../../db/live';
import { getDb, groupRange, type BalanceDb, type GroupRow } from '../../db/store';
import { loadRateTable, utcDate } from '../../fx/cache';
import { todayOf } from '../../group/events';
import { loadState } from '../../group/local';
import { buildBalanceView, type Direction } from '../settlements/model';

/** One group on this device (board LandingReturning). */
export interface DeviceGroup {
  groupId: string;
  name: string;
  currency: string;
  people: number;
  /** Base minor units; null before "Who are you". */
  amount: number | null;
  direction: Direction | null;
  /** `client_ts` of the newest change; null for an empty log. */
  lastActivity: string | null;
  /** The public demo group (D36): its balance is not the person's money. */
  demo: boolean;
}

export interface DeviceGroups {
  /** Newest activity first. */
  groups: DeviceGroup[];
  /** Where I stand over all of them; null when there is nothing to add up, or no rate for it. */
  total: CurrencyAmount | null;
}

async function lastActivity(groupId: string, db: BalanceDb): Promise<string | null> {
  const [confirmed, local] = await Promise.all([
    db.events.last('[group_id+seq]', groupRange(groupId)),
    db.outbox.last('[group_id+local_order]', groupRange(groupId)),
  ]);
  const times = [confirmed?.client_ts, local?.event.client_ts].filter(
    (ts): ts is string => typeof ts === 'string',
  );
  return times.sort().at(-1) ?? null;
}

async function readGroup(row: GroupRow, db: BalanceDb): Promise<DeviceGroup> {
  const [state, last] = await Promise.all([
    loadState(row.group_id, db),
    lastActivity(row.group_id, db),
  ]);
  const memberId = row.selected_member_id;
  const view =
    memberId === null ? null : buildBalanceView(countedState(state, todayOf(state)), memberId);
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
    demo: (row.demo ?? null) !== null,
  };
}

async function totalOf(groups: DeviceGroup[], db: BalanceDb): Promise<CurrencyAmount | null> {
  const mine = groups.flatMap(({ amount, currency, demo }) =>
    amount === null || demo ? [] : { amount, currency },
  );
  return overallBalance(mine, await loadRateTable(db), utcDate(Date.now()));
}

/** The groups on this device, live. A row a join is still filling in (no name yet) is left out. */
export function useDeviceGroups(): DeviceGroups | undefined {
  return useLiveQuery(
    async () => {
      const db = getDb();
      const rows = (await db.groups.toArray()).filter((g) => g.name !== '');
      const groups = await Promise.all(rows.map((row) => readGroup(row, db)));
      groups.sort((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''));
      return { groups, total: await totalOf(groups, db) };
    },
    [],
    undefined,
  );
}

/** Whether this device holds the group. */
export const knowsGroup = async (groupId: string): Promise<boolean> =>
  (await getDb().groups.get(groupId)) !== undefined;

/** The group screens then show this group. */
export const openGroup = (groupId: string): Promise<void> => setActiveGroupId(groupId);
