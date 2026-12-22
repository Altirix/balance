import type { Transfer } from '@balance/core';
import { formatAmount } from '../../components/money';
import type { GroupView } from '../../features/settlements/group-view';
import type { BalanceView } from '../../features/settlements/model';

/** The Expenses search that lists every payment: "All payments" and "View payments" open it. */
export const ALL_PAYMENTS = { to: '/expenses', state: { query: 'is:payment' } } as const;

export const settlePath = (x: Transfer, page = 'settle') =>
  `/group/${page}?${new URLSearchParams({ from: x.from, to: x.to }).toString()}`;

/** Where a transfer opens: Pay when I pay someone who saved payment details, else Settle up. */
export function transferPath({ state, who }: GroupView, x: Transfer) {
  const details = state.members[x.to]?.data.payment_handles ?? [];
  return settlePath(x, x.from === who.memberId && details.length > 0 ? 'pay' : 'settle');
}

/** A transfer of mine as a TransferRow shows it: who the other member is, and the amount. */
export function myTransfer(x: Transfer, view: BalanceView, meId: string) {
  const pays = x.from === meId;
  return {
    pays,
    other: view.nameOf(pays ? x.to : x.from),
    amount: formatAmount(x.amount, view.currency),
  };
}
