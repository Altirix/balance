import type { EventBody } from '@balance/schema';
import {
  everyExpense,
  applyEvent,
  computeBalances,
  emptyState,
  type ProjectionState,
} from '../../src/index';
import { GROUP_ID, KIND } from '../projection/builders';
import { BASE_CURRENCY, eventOf, type HistoryBuilder } from '../support/group-history';

/** Balances of a state as `[id, balance]` pairs, in member ID order. Easy to compare and print. */
export function balanceEntries(state: ProjectionState): [string, number][] {
  return [...computeBalances(everyExpense(state))];
}

/** Byte-exact text of the balances, for determinism checks. */
export function balanceJson(state: ProjectionState): string {
  return JSON.stringify(balanceEntries(state));
}

/** Body of a base-currency settlement: `from` pays `to` the amount. */
function settlementBody(from: string, to: string, amount: number): EventBody {
  return eventOf('settlement.created', 'settlement', {
    from_member_id: from,
    to_member_id: to,
    amount,
    currency: BASE_CURRENCY,
    rate: '1',
    base_amount: amount,
    settled_date: '2020-06-01',
    method: 'manual',
    note: null,
  });
}

/** Appends a settlement event as the real client would. Returns the new entity ID. */
export function addSettlement(
  builder: HistoryBuilder,
  from: string,
  to: string,
  amount: number,
): string {
  const id = builder.fresh(KIND.entity);
  builder.add(id, settlementBody(from, to, amount));
  return id;
}

/** Applies a log to an empty state one event at a time. Returns every state on the way. */
export function prefixStates(
  events: readonly Parameters<typeof applyEvent>[1][],
): ProjectionState[] {
  const states: ProjectionState[] = [];
  let state = emptyState(GROUP_ID);
  for (const e of events) {
    state = applyEvent(state, e);
    states.push(state);
  }
  return states;
}

/** Members that are owed (balance above 0) and members that owe (below 0), in ID order. */
export function sides(balances: ReadonlyMap<string, number>): {
  debtors: string[];
  creditors: string[];
} {
  const ids = [...balances.keys()];
  return {
    debtors: ids.filter((id) => (balances.get(id) ?? 0) < 0),
    creditors: ids.filter((id) => (balances.get(id) ?? 0) > 0),
  };
}
