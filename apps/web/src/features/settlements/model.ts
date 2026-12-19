import {
  applyTransfers,
  checkOverpayment,
  computeBalances,
  simplificationMethod,
  simplifyDebts,
  type Balances,
  type ExpenseRecord,
  type ProjectionState,
  type SettlementRecord,
  type SimplifyMethod,
  type Transfer,
} from '@balance/core';
import { cleanAmountText } from '../../components/money';
import { parseAmountText } from '../expenses/money-input';

// What the balances, member, settle up and pay screens show. Money maths stays in core; this
// file only arranges its results.

export type Direction = 'owed' | 'owes' | 'settled';

export const directionOf = (amount: number): Direction =>
  amount > 0 ? 'owed' : amount < 0 ? 'owes' : 'settled';

interface BalanceRow {
  memberId: string;
  name: string;
  /** Signed base minor units: + is owed, - owes. */
  amount: number;
  direction: Direction;
  isMe: boolean;
}

export interface PaymentItem {
  record: SettlementRecord;
  fromName: string;
  toName: string;
  /** The rate of a payment in another currency is still provisional (D13). */
  provisional: boolean;
}

export interface BalanceView {
  currency: string;
  balances: Balances;
  /** Every member, except archived ones with nothing to settle. */
  rows: BalanceRow[];
  me: BalanceRow | null;
  /** Suggested transfers, those that involve me first. */
  transfers: Transfer[];
  method: SimplifyMethod;
  /** Non-deleted, newest first. */
  expenses: ExpenseRecord[];
  payments: PaymentItem[];
  /** First join date of anyone in the group. */
  since: string | null;
  nameOf: (memberId: string) => string;
}

/**
 * What Pay may open for its `from` and `to` (UI-7): `owed`, a suggested transfer from me;
 * `not-owed`, from me but nothing is owed; `not-you`; `unknown`, not two members of the group.
 */
export function payTarget(
  view: BalanceView,
  me: string,
  from: string,
  to: string,
): 'owed' | 'not-owed' | 'not-you' | 'unknown' {
  const ids = view.rows.map((r) => r.memberId);
  if (from === to || !ids.includes(from) || !ids.includes(to)) return 'unknown';
  if (from !== me) return 'not-you';
  return view.transfers.some((x) => x.from === from && x.to === to) ? 'owed' : 'not-owed';
}

/** Bigger date first; same date, bigger ID (UUIDv7, so newer) first. */
const newestFirst =
  <T extends { id: string }>(dateOf: (item: T) => string) =>
  (a: T, b: T) =>
    dateOf(b).localeCompare(dateOf(a)) || b.id.localeCompare(a.id);

/** Items first that `test` holds for, in their order. */
const firstWhere = <T>(items: readonly T[], test: (item: T) => boolean) => [
  ...items.filter(test),
  ...items.filter((item) => !test(item)),
];

export function buildBalanceView(state: ProjectionState, memberId: string): BalanceView {
  const currency = state.group?.data.base_currency ?? 'GBP';
  const balances = computeBalances(state);
  const nameOf = (id: string) => state.members[id]?.data.name ?? id;
  const rows = [...balances]
    .filter(([id, amount]) => amount !== 0 || state.members[id]?.archived !== true)
    .map(([id, amount]) => ({
      memberId: id,
      name: nameOf(id),
      amount,
      direction: directionOf(amount),
      isMe: id === memberId,
    }));
  const joins = Object.values(state.members).flatMap((m) => m.data.periods[0]?.join_date ?? []);
  return {
    currency,
    balances,
    rows,
    me: rows.find((r) => r.isMe) ?? null,
    transfers: firstWhere(simplifyDebts(balances), (x) => x.from === memberId || x.to === memberId),
    method: simplificationMethod(balances),
    expenses: Object.values(state.expenses)
      .filter((e) => !e.deleted)
      .sort(newestFirst((e) => e.data.expense_date)),
    payments: Object.values(state.settlements)
      .filter((s) => !s.deleted)
      .sort(newestFirst((s) => s.data.settled_date))
      .map((record) => ({
        record,
        fromName: nameOf(record.data.from_member_id),
        toName: nameOf(record.data.to_member_id),
        provisional: record.data.currency !== currency && record.data.rate_source === 'provisional',
      })),
    since: joins.sort()[0] ?? null,
    nameOf,
  };
}

const sumOf = (lines: readonly { member_id: string; amount: number }[], id: string) =>
  lines.reduce((sum, line) => (line.member_id === id ? sum + line.amount : sum), 0);

/**
 * What one expense moved between `me` and `other`, in base minor units: each share is owed to the
 * payers in proportion to what they paid, converted with the expense's own rate and rounded once.
 */
function movedBetween(record: ExpenseRecord, me: string, other: string): number {
  const { amount, base_amount: base, payers, shares } = record.data;
  if (amount === 0) return 0;
  const net = sumOf(shares, other) * sumOf(payers, me) - sumOf(shares, me) * sumOf(payers, other);
  return Math.round((net * base) / (amount * amount)) || 0;
}

/**
 * The expenses that moved money between `memberId` and `otherId`, newest first, with the payer
 * who paid most; `between` is + when the other member owes more.
 */
export function sharedExpenses(view: BalanceView, memberId: string, otherId: string) {
  return view.expenses.flatMap((record) => {
    const between = movedBetween(record, memberId, otherId);
    const [top] = [...record.data.payers].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return between === 0 ? [] : [{ record, payerId: top?.member_id ?? '', between }];
  });
}

/** Who a payment overpays, in the group currency: `to` is paid more than owed, or `from` pays more. */
interface Over {
  who: 'to' | 'from';
  id: string;
  owed: number;
  more: number;
  /** What the member is left with, on the other side. */
  after: number;
}

export interface PaymentPreview {
  fromAfter: number;
  toAfter: number;
  /** Transfers left after the payment, the rest of this one first. */
  remaining: Transfer[];
  over: Over | null;
}

/** "After this payment", or null while there is no amount in the group currency. */
export function previewPayment(
  balances: Balances,
  from: string,
  to: string,
  amount: number | null,
): PaymentPreview | null {
  if (amount === null || amount <= 0 || from === to) return null;
  // A member who just joined has no balance until the balances catch up; core would refuse them.
  if (!balances.has(from) || !balances.has(to)) return null;
  const payment = { from, to, amount };
  const after = applyTransfers(balances, [payment]);
  const check = checkOverpayment(balances, payment);
  const fromAfter = after.get(from) ?? 0;
  const toAfter = after.get(to) ?? 0;
  const owedTo = Math.max(0, balances.get(to) ?? 0);
  const owedBy = Math.max(0, -(balances.get(from) ?? 0));
  return {
    fromAfter,
    toAfter,
    remaining: firstWhere(simplifyDebts(after), (x) => x.from === from && x.to === to),
    over: check.toOverpaid
      ? { who: 'to', id: to, owed: owedTo, more: amount - owedTo, after: -toAfter }
      : check.fromOverpays
        ? { who: 'from', id: from, owed: owedBy, more: amount - owedBy, after: fromAfter }
        : null,
  };
}

export type AmountProblem = 'empty' | 'not-positive' | 'precision' | 'range' | 'invalid';

/** An amount field of a payment: minor units above 0, or why not. */
export function readAmount(
  text: string,
  currency: string,
): { minor: number; problem: null } | { minor: null; problem: AmountProblem } {
  const parsed = parseAmountText(cleanAmountText(text), currency);
  if (parsed.ok) return { minor: parsed.amount, problem: null };
  const { error } = parsed;
  // Text with no digits left after cleaning ("abc") is not empty: it is not an amount.
  const problem =
    error === 'zero' || error === 'negative'
      ? 'not-positive'
      : error === 'empty' && text.trim() !== ''
        ? 'invalid'
        : error;
  return { minor: null, problem };
}
