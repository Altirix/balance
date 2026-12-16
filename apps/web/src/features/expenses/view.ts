import type { ExpenseRecord, ProjectionState } from '@balance/core';
import { categoryKeyOf, type CategoryKey } from './categories';
import { memberName } from './members';

export interface ExpenseRow {
  id: string;
  title: string;
  date: string;
  /** Signed minor units in the expense currency. Negative is a refund. */
  amount: number;
  currency: string;
  refund: boolean;
  /** Names of the payers, the one who paid most first. */
  payerNames: string[];
  /** The share of the given member, or null when that member is not in the split. */
  yourShare: number | null;
  /** True while the last change waits in the outbox. */
  pending: boolean;
}

/** Payer names, the largest amount first. Same amount: the order of the saved lines. */
export function payerNamesOf(
  state: ProjectionState,
  payers: ExpenseRecord['data']['payers'],
): string[] {
  return payers
    .map((p, index) => ({ p, index }))
    .sort((a, b) => Math.abs(b.p.amount) - Math.abs(a.p.amount) || a.index - b.index)
    .map(({ p }) => memberName(state, p.member_id));
}

/** Names of the members in `amounts` (positive minor units), the largest amount first. */
export function namesByAmount(
  state: ProjectionState,
  amounts: Readonly<Record<string, number>>,
): string[] {
  return Object.entries(amounts)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([id]) => memberName(state, id));
}

function toRow(state: ProjectionState, record: ExpenseRecord, memberId: string): ExpenseRow {
  const { data } = record;
  const mine = data.shares.find((s) => s.member_id === memberId);
  return {
    id: record.id,
    title: data.title,
    date: data.expense_date,
    amount: data.amount,
    currency: data.currency,
    refund: data.amount < 0,
    payerNames: payerNamesOf(state, data.payers),
    yourShare: mine === undefined || mine.amount === 0 ? null : mine.amount,
    pending: record.lastSeq === null,
  };
}

/** Expenses that are not deleted, newest date first. Same date: the later entry first. */
export function listExpenseRows(state: ProjectionState, memberId: string): ExpenseRow[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .sort((a, b) =>
      a.data.expense_date === b.data.expense_date
        ? a.id < b.id
          ? 1
          : -1
        : a.data.expense_date < b.data.expense_date
          ? 1
          : -1,
    )
    .map((e) => toRow(state, e, memberId));
}

/** Category label key for a stored category ID. Custom categories give their own name. */
export function categoryLabel(
  state: ProjectionState,
  id: string,
): { key: CategoryKey } | { name: string } {
  const key = categoryKeyOf(id);
  if (key !== null) return { key };
  const custom = state.categories[id];
  return custom ? { name: custom.data.name } : { key: 'other' };
}
