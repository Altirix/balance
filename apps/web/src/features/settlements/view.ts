import {
  computeBalances,
  simplificationMethod,
  simplifyDebts,
  type Balances,
  type ProjectionState,
  type SettlementRecord,
  type SimplifyMethod,
  type Transfer,
} from '@balance/core';

export type Direction = 'owed' | 'owes' | 'settled';

export interface BalanceRow {
  memberId: string;
  name: string;
  /** Signed base minor units. + is owed, - owes. */
  amount: number;
  direction: Direction;
  /** 0 to 100: share of the largest absolute balance. The bar grows right for +, left for -. */
  barPercent: number;
  isMe: boolean;
}

export interface LatestExpense {
  title: string;
  /** Base minor units. */
  amount: number;
  payerName: string;
  /** Count of payers beyond the first. */
  morePayers: number;
}

export interface PaymentItem {
  record: SettlementRecord;
  fromName: string;
  toName: string;
  /** Minor units of `currency`. */
  amount: number;
  currency: string;
  /** Base minor units. Equal to `amount` for the group currency. */
  baseAmount: number;
  /** True while the rate is provisional (D13). */
  provisional: boolean;
  date: string;
}

export interface BalanceView {
  currency: string;
  balances: Balances;
  rows: BalanceRow[];
  me: BalanceRow | null;
  /** Suggested transfers, those that involve me first. */
  transfers: Transfer[];
  method: SimplifyMethod;
  hasExpenses: boolean;
  latest: LatestExpense | null;
  payments: PaymentItem[];
  nameOf: (memberId: string) => string;
}

export function directionOf(amount: number): Direction {
  if (amount > 0) return 'owed';
  if (amount < 0) return 'owes';
  return 'settled';
}

/** Order transfers: the ones that involve the member first, each part keeps core order. */
export function transfersMineFirst(transfers: readonly Transfer[], memberId: string): Transfer[] {
  const mine = transfers.filter((t) => t.from === memberId || t.to === memberId);
  const others = transfers.filter((t) => t.from !== memberId && t.to !== memberId);
  return [...mine, ...others];
}

/** Bigger date first; same date, bigger ID (UUIDv7, newer) first. */
function newestFirst<T extends { id: string }>(date: (item: T) => string) {
  return (a: T, b: T) => {
    const byDate = date(b).localeCompare(date(a));
    return byDate !== 0 ? byDate : b.id.localeCompare(a.id);
  };
}

/** Everything the balances screen shows, from the projection. Money maths is in core. */
export function buildBalanceView(state: ProjectionState, memberId: string): BalanceView {
  const currency = state.group?.data.base_currency ?? 'GBP';
  const balances = computeBalances(state);
  const nameOf = (id: string) => state.members[id]?.data.name ?? id;

  let largest = 0;
  for (const value of balances.values()) largest = Math.max(largest, Math.abs(value));

  const rows: BalanceRow[] = [];
  for (const [id, amount] of balances) {
    const member = state.members[id];
    // An archived member with no balance has nothing to show.
    if (member?.archived === true && amount === 0) continue;
    rows.push({
      memberId: id,
      name: nameOf(id),
      amount,
      direction: directionOf(amount),
      barPercent: largest === 0 ? 0 : Math.round((Math.abs(amount) / largest) * 1000) / 10,
      isMe: id === memberId,
    });
  }

  const expenses = Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .sort(newestFirst((e) => e.data.expense_date));
  const newest = expenses[0];
  const latest: LatestExpense | null = newest
    ? {
        title: newest.data.title,
        amount: newest.data.base_amount,
        payerName: nameOf(newest.data.payers[0]?.member_id ?? ''),
        morePayers: Math.max(0, newest.data.payers.length - 1),
      }
    : null;

  const payments = Object.values(state.settlements)
    .filter((s) => !s.deleted)
    .sort(newestFirst((s) => s.data.settled_date))
    .map<PaymentItem>((record) => ({
      record,
      fromName: nameOf(record.data.from_member_id),
      toName: nameOf(record.data.to_member_id),
      amount: record.data.amount,
      currency: record.data.currency,
      baseAmount: record.data.base_amount,
      provisional: record.data.currency !== currency && record.data.rate_source === 'provisional',
      date: record.data.settled_date,
    }));

  return {
    currency,
    balances,
    rows,
    me: rows.find((r) => r.isMe) ?? null,
    transfers: transfersMineFirst(simplifyDebts(balances), memberId),
    method: simplificationMethod(balances),
    hasExpenses: expenses.length > 0 || payments.length > 0,
    latest,
    payments,
    nameOf,
  };
}
