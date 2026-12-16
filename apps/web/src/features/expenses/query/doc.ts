import type { ProjectionState } from '@balance/core';
import { searchDocOf } from '../search/doc';
import type { SearchDoc } from '../search/match';
import { foldText } from '../search/parse';
import type { ExpenseRow } from '../view';
import type { SplitKind } from './model';

/** What the search looks at in one expense: the words and totals, and what the filters read. */
export interface QueryDoc extends SearchDoc {
  categoryId: string;
  /** Members who paid more than 0. */
  payers: ReadonlySet<string>;
  /** Members with a share that is not 0. */
  sharers: ReadonlySet<string>;
  /** Members whose share is more than they paid: they owe on this expense. */
  owing: ReadonlySet<string>;
  /** Members who paid more than their share: they are owed on this expense. */
  owed: ReadonlySet<string>;
  /** Folded receipt lines, one per line. */
  items: string;
  hasReceipt: boolean;
  hasNote: boolean;
  /** How it was split, as the Add expense tabs name it. Null when none of them fits. */
  split: SplitKind | null;
  currency: string;
  recurring: boolean;
  pending: boolean;
  refund: boolean;
}

/**
 * The split tab a stored method belongs to (D50: Equal, Shares, Exact). Shares covers weights and
 * percents. An item split names an amount for each person, as Exact does.
 */
const SPLIT_TAB: Readonly<Record<string, SplitKind>> = {
  equal: 'equal',
  weight: 'shares',
  percent: 'shares',
  exact: 'exact',
  item: 'exact',
};

/** Expenses with a kept picture (a scanned receipt). */
export function picturedExpenses(state: ProjectionState): ReadonlySet<string> {
  const out = new Set<string>();
  for (const a of Object.values(state.attachments)) {
    if (!a.removed && a.data.owner_type === 'expense') out.add(a.data.owner_id);
  }
  return out;
}

/** Search data of one row of the expense list. */
export function queryDocOf(
  state: ProjectionState,
  row: ExpenseRow,
  pictured: ReadonlySet<string> = picturedExpenses(state),
): QueryDoc {
  const base = searchDocOf(state, row);
  const data = state.expenses[row.id]?.data;
  const paid = new Map<string, number>();
  const share = new Map<string, number>();
  for (const p of data?.payers ?? []) paid.set(p.member_id, p.amount);
  for (const s of data?.shares ?? []) share.set(s.member_id, s.amount);
  const everyone = new Set([...paid.keys(), ...share.keys()]);
  const owing = new Set<string>();
  const owed = new Set<string>();
  for (const id of everyone) {
    // Signed amounts, so a refund (all negative) turns owing and owed around.
    const gap = (share.get(id) ?? 0) - (paid.get(id) ?? 0);
    if (gap > 0) owing.add(id);
    if (gap < 0) owed.add(id);
  }
  const nonZero = (lines: ReadonlyMap<string, number>) =>
    new Set([...lines].filter(([, amount]) => amount !== 0).map(([id]) => id));
  return {
    ...base,
    categoryId: row.categoryId,
    payers: data === undefined ? new Set(row.payerIds) : nonZero(paid),
    sharers: nonZero(share),
    owing,
    owed,
    items: foldText((data?.items ?? []).map((i) => i.label).join('\n')),
    hasReceipt: pictured.has(row.id),
    hasNote: data !== undefined && data.note !== null && data.note.trim() !== '',
    split: data === undefined ? null : (SPLIT_TAB[data.split.method] ?? null),
    currency: row.currency,
    recurring: row.recurringBillId !== null,
    pending: row.pending,
    refund: row.refund,
  };
}

/** Search data for every row, by expense ID. */
export function queryDocs(
  state: ProjectionState,
  rows: readonly ExpenseRow[],
): Map<string, QueryDoc> {
  const pictured = picturedExpenses(state);
  return new Map(rows.map((r) => [r.id, queryDocOf(state, r, pictured)]));
}
