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
import { PaymentHandle } from '@balance/schema';
import { z } from 'zod/mini';
import type { OutboxRow } from '../../db/schema';
import { parseAmountText, cleanAmountText } from '../expenses/money-input';

/*
 * What the balances, member, settle up and pay screens show, read from the projection. Money
 * maths stays in core; this file only arranges its results.
 */

export type Direction = 'owed' | 'owes' | 'settled';

export const directionOf = (amount: number): Direction =>
  amount > 0 ? 'owed' : amount < 0 ? 'owes' : 'settled';

export interface BalanceRow {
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
  /** True while the rate of a payment in another currency is provisional (D13). */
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
  /** Non-deleted expenses, newest first. */
  expenses: ExpenseRecord[];
  /** Non-deleted payments, newest first. */
  payments: PaymentItem[];
  /** First join date of anyone in the group. */
  since: string | null;
  nameOf: (memberId: string) => string;
}

/**
 * What Pay may open for the `from` and `to` of its address (UI-7). `owed`: a suggested transfer
 * from this device's member. `not-owed`: from this device's member, but nothing is owed.
 * `not-you`: another member's payment. `unknown`: not two members of the group.
 */
export type PayTarget = 'owed' | 'not-owed' | 'not-you' | 'unknown';

export function payTarget(view: BalanceView, me: string, from: string, to: string): PayTarget {
  const ids = view.rows.map((r) => r.memberId);
  if (from === to || !ids.includes(from) || !ids.includes(to)) return 'unknown';
  if (from !== me) return 'not-you';
  return view.transfers.some((x) => x.from === from && x.to === to) ? 'owed' : 'not-owed';
}

/** Bigger date first; same date, bigger ID (UUIDv7, so newer) first. */
function newestFirst<T extends { id: string }>(dateOf: (item: T) => string) {
  return (a: T, b: T) => dateOf(b).localeCompare(dateOf(a)) || b.id.localeCompare(a.id);
}

const mine = (t: Transfer, memberId: string) => t.from === memberId || t.to === memberId;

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
  const transfers = simplifyDebts(balances);
  const joins = Object.values(state.members).flatMap((m) => m.data.periods[0]?.join_date ?? []);
  return {
    currency,
    balances,
    rows,
    me: rows.find((r) => r.isMe) ?? null,
    transfers: [
      ...transfers.filter((t) => mine(t, memberId)),
      ...transfers.filter((t) => !mine(t, memberId)),
    ],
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

/** One expense that moved money between the viewer and another member. */
export interface SharedExpense {
  record: ExpenseRecord;
  /** The member who paid most. */
  payerId: string;
  /** Signed base minor units: + when the member owes the viewer more, - when the viewer does. */
  between: number;
}

const sumOf = (lines: readonly { member_id: string; amount: number }[], id: string) =>
  lines.reduce((sum, line) => (line.member_id === id ? sum + line.amount : sum), 0);

/**
 * What one expense moved between `me` and `other`, in base minor units. Each share is owed to the
 * payers in proportion to what they paid; the difference is converted with the expense's own rate
 * (`base_amount / amount`) and rounded once.
 */
function movedBetween(record: ExpenseRecord, me: string, other: string): number {
  const { amount, base_amount: base, payers, shares } = record.data;
  if (amount === 0) return 0;
  const net = sumOf(shares, other) * sumOf(payers, me) - sumOf(shares, me) * sumOf(payers, other);
  return Math.round((net * base) / (amount * amount)) || 0;
}

/** The expenses that moved money between `memberId` and `otherId`, newest first. */
export function sharedExpenses(view: BalanceView, memberId: string, otherId: string) {
  return view.expenses.flatMap((record): SharedExpense[] => {
    const between = movedBetween(record, memberId, otherId);
    const [top] = [...record.data.payers].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return between === 0 ? [] : [{ record, payerId: top?.member_id ?? '', between }];
  });
}

/** Who a payment overpays and by how much, in the group currency. */
export interface Over {
  /** `to` is paid more than owed, or `from` pays more than owes. */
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
  const rest = simplifyDebts(after);
  const same = (t: Transfer) => t.from === from && t.to === to;
  return {
    fromAfter,
    toAfter,
    remaining: [...rest.filter(same), ...rest.filter((t) => !same(t))],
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

/** The last change of a member's payment details (security review T2). */
export interface HandleChange {
  /** Member who wrote the event; null for a system author. */
  authorMemberId: string | null;
  /** Server time once confirmed, else the device time. */
  at: string;
}

/** A logged event, or the event of an outbox row. */
interface LogEvent {
  id: string;
  type: string;
  entity_id: string;
  author_member_id: string | null;
  client_ts: string;
  server_ts?: string;
  payload: unknown;
}

/** The parts of a payload that tell a change of payment details. */
const HandlesPayload = z.object({ payment_handles: z.array(PaymentHandle) });
const RollbackPayload = z.object({ target_event_id: z.string() });

/** The same set of handles in another order is not a change. */
const handleKey = (handles: readonly PaymentHandle[]) =>
  JSON.stringify(handles.map((h) => `${h.provider}:${h.value}`).sort());

/**
 * The newest event that changed a member's payment details, or null when none ever did. A save
 * sets the list; a rollback (`entity.rolled_back`) sets the list that was in place after its
 * target, so rolling back to an old, hostile version counts as a change (D52 fix A).
 */
export function lastHandleChange(
  events: readonly LogEvent[],
  outbox: readonly OutboxRow[],
  memberId: string,
): HandleChange | null {
  const pending = outbox
    .filter((row) => row.state !== 'rejected' && row.state !== 'confirmed')
    .map((row): LogEvent => row.event);
  const after = new Map<string, string>();
  let current = handleKey([]);
  let last: LogEvent | null = null;
  for (const event of [...events, ...pending].filter((e) => e.entity_id === memberId)) {
    const before = current;
    const saved = HandlesPayload.safeParse(event.payload);
    const rolledBack = RollbackPayload.safeParse(event.payload);
    if ((event.type === 'member.added' || event.type === 'member.updated') && saved.success) {
      current = handleKey(saved.data.payment_handles);
    } else if (event.type === 'entity.rolled_back' && rolledBack.success) {
      current = after.get(rolledBack.data.target_event_id) ?? current;
    }
    after.set(event.id, current);
    if (current !== before) last = event;
  }
  return last && { authorMemberId: last.author_member_id, at: last.server_ts ?? last.client_ts };
}

/** A change newer than this many days gets the notice, also when the payee made it. */
const HANDLE_CHANGE_RECENT_MS = 30 * 86_400_000;

/** True when the pay screen asks to check the details: another author, or a recent change. */
export function handleChangeNeedsNotice(change: HandleChange, payeeId: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(change.at);
  return change.authorMemberId !== payeeId || !(age >= HANDLE_CHANGE_RECENT_MS);
}
