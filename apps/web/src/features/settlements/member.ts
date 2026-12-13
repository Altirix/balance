import type { ExpenseRecord, ProjectionState, Transfer } from '@balance/core';
import { directionOf, type BalanceView, type Direction } from './view';

/** One expense on the member screen, with what it moved between the viewer and the member. */
export interface SharedExpense {
  id: string;
  title: string;
  date: string;
  /** Name of the payer who paid most. */
  payerName: string;
  /** True when the viewer paid most. */
  payerIsMe: boolean;
  /** Signed minor units in the expense currency. */
  amount: number;
  currency: string;
  /**
   * Signed base minor units that this expense moved between the two: + when the member now owes
   * the viewer more, - when the viewer owes the member more.
   */
  between: number;
}

/** What the member screen shows (D46). Money maths stays in core; this only reads it. */
export interface MemberView {
  memberId: string;
  name: string;
  isMe: boolean;
  /** First join date, `YYYY-MM-DD`. */
  since: string | null;
  /** The member's balance in the whole group: + is owed, - owes. Base minor units. */
  amount: number;
  direction: Direction;
  /** Suggested transfers that involve the member, those with the viewer first. */
  transfers: Transfer[];
  /** The suggested transfer from the viewer to the member, if there is one. */
  myTransfer: Transfer | null;
  /** Expenses that moved money between the two, newest first. Empty when the member is the viewer. */
  shared: SharedExpense[];
}

function paidBy(record: ExpenseRecord, memberId: string): number {
  let sum = 0;
  for (const p of record.data.payers) if (p.member_id === memberId) sum += p.amount;
  return sum;
}

function shareOf(record: ExpenseRecord, memberId: string): number {
  let sum = 0;
  for (const s of record.data.shares) if (s.member_id === memberId) sum += s.amount;
  return sum;
}

/**
 * What one expense moved between `me` and `other`, in base minor units. Each person's share is
 * owed to the payers in proportion to what they paid: other owes me `share(other) × paid(me) /
 * amount`, and I owe other `share(me) × paid(other) / amount`. The difference is converted with
 * the expense's own rate (`base_amount / amount`) and rounded once.
 */
export function movedBetween(record: ExpenseRecord, me: string, other: string): number {
  const { amount, base_amount: base } = record.data;
  if (amount === 0) return 0;
  const net =
    shareOf(record, other) * paidBy(record, me) - shareOf(record, me) * paidBy(record, other);
  const value = Math.round((net * base) / (amount * amount));
  return value === 0 ? 0 : value;
}

/** The member screen for `otherId`, seen by `memberId`. Null when the member is unknown. */
export function buildMemberView(
  state: ProjectionState,
  view: BalanceView,
  memberId: string,
  otherId: string,
): MemberView | null {
  const member = state.members[otherId];
  if (member === undefined) return null;
  const isMe = otherId === memberId;
  const amount = view.balances.get(otherId) ?? 0;
  const transfers = view.transfers.filter((t) => t.from === otherId || t.to === otherId);
  const shared: SharedExpense[] = [];
  if (!isMe) {
    const records = Object.values(state.expenses)
      .filter((e) => !e.deleted)
      .sort((a, b) =>
        a.data.expense_date === b.data.expense_date
          ? b.id.localeCompare(a.id)
          : b.data.expense_date.localeCompare(a.data.expense_date),
      );
    for (const record of records) {
      const between = movedBetween(record, memberId, otherId);
      if (between === 0) continue;
      const top = [...record.data.payers].sort(
        (a, b) => Math.abs(b.amount) - Math.abs(a.amount),
      )[0];
      shared.push({
        id: record.id,
        title: record.data.title,
        date: record.data.expense_date,
        payerName: view.nameOf(top?.member_id ?? ''),
        payerIsMe: top?.member_id === memberId,
        amount: record.data.amount,
        currency: record.data.currency,
        between,
      });
    }
  }
  return {
    memberId: otherId,
    name: member.data.name,
    isMe,
    since: member.data.periods[0]?.join_date ?? null,
    amount,
    direction: directionOf(amount),
    transfers,
    myTransfer: transfers.find((t) => t.from === memberId && t.to === otherId) ?? null,
    shared,
  };
}
