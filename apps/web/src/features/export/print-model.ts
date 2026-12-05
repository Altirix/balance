import {
  computeBalances,
  simplifyDebts,
  summarize,
  type ProjectionState,
  type SummaryRange,
} from '@balance/core';
import { t } from '../../i18n';
import { categoryDisplay } from '../expenses/view';
import { formatAmount } from '../currency/format';
import { formatSigned } from '../settlements/money';
import { formatPercent } from '../summary';
import { budgetRows } from './budgets';
import { PAYER_SEPARATOR } from './constants';
import { columnMembers } from './members';

const s = t.exportData.print;

/** One balance line of the print view. */
export interface PrintBalance {
  readonly name: string;
  readonly amount: number;
  readonly text: string;
  readonly direction: 'owed' | 'owes' | 'settled';
}

/** One suggested transfer of the print view. */
export interface PrintTransfer {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
  readonly text: string;
}

/** One row of the expense table. */
export interface PrintExpense {
  readonly id: string;
  readonly date: string;
  readonly title: string;
  readonly category: string;
  readonly paidBy: string;
  /** Original amount text, for example "€40.00". */
  readonly amountText: string;
  /** Base amount text, or an empty string when the expense is in the group currency. */
  readonly baseText: string;
  readonly refund: boolean;
  readonly provisional: boolean;
}

/** One row of the category totals. */
export interface PrintCategory {
  readonly name: string;
  readonly count: number;
  readonly totalText: string;
  readonly percentText: string;
}

/** One row of the budget table. Spent and status are null when the period is not one month. */
export interface PrintBudget {
  readonly name: string;
  readonly amountText: string;
  readonly spentText: string | null;
  /** "£20.00 left", "Over budget by £10.00", or "Budget used up exactly". */
  readonly statusText: string | null;
  readonly over: boolean;
}

/** Budgets of the period for the print view. Empty `rows` when the group has no budget. */
export interface PrintBudgets {
  /** Note under the table: which month is counted, or why there is no spending. */
  readonly noteText: string;
  readonly rows: readonly PrintBudget[];
}

/** Everything the print view shows, as text and numbers. Built from the state, with no side effect. */
export interface PrintModel {
  readonly groupName: string;
  readonly currency: string;
  readonly periodText: string;
  readonly madeOn: string;
  readonly balances: readonly PrintBalance[];
  readonly transfers: readonly PrintTransfer[];
  readonly expenses: readonly PrintExpense[];
  readonly categories: readonly PrintCategory[];
  readonly budgets: PrintBudgets;
  readonly totalText: string;
  readonly expenseCount: number;
}

function periodText(range: SummaryRange, dates: readonly string[]): string {
  const { from, to } = range;
  if (from !== null && to !== null) return s.periodRange(from, to);
  if (from !== null) return s.periodFrom(from);
  if (to !== null) return s.periodUntil(to);
  if (dates.length === 0) return s.periodAll;
  const sorted = [...dates].sort();
  return s.periodRange(sorted[0] as string, sorted[sorted.length - 1] as string);
}

/**
 * The summary document (F13-A2): group name, period, balances, suggested transfers, the
 * expense table, and totals by category. Balances and transfers always count every entry, so the
 * page agrees with the Balances tab. The expense table and the category totals follow `range`.
 * Deleted expenses are left out.
 */
export function buildPrintModel(
  state: ProjectionState,
  range: SummaryRange,
  madeOn: string,
): PrintModel {
  const currency = state.group?.data.base_currency ?? '';
  const nameOf = (id: string) => state.members[id]?.data.name ?? '?';
  const balanceMap = computeBalances(state);

  const involved = new Set<string>();
  for (const [id, amount] of balanceMap) if (amount !== 0) involved.add(id);
  const balances: PrintBalance[] = columnMembers(state, involved).map((m) => {
    const amount = balanceMap.get(m.id) ?? 0;
    return {
      name: m.header,
      amount,
      text: formatSigned(amount, currency),
      direction: amount > 0 ? 'owed' : amount < 0 ? 'owes' : 'settled',
    };
  });

  const transfers: PrintTransfer[] = simplifyDebts(balanceMap).map((tr) => ({
    from: nameOf(tr.from),
    to: nameOf(tr.to),
    amount: tr.amount,
    text: s.transferLine(nameOf(tr.from), nameOf(tr.to), formatAmount(tr.amount, currency)),
  }));

  const inRange = (date: string) =>
    (range.from === null || date >= range.from) && (range.to === null || date <= range.to);
  const records = Object.values(state.expenses)
    .filter((e) => !e.deleted && inRange(e.data.expense_date))
    .sort(
      (a, b) => a.data.expense_date.localeCompare(b.data.expense_date) || a.id.localeCompare(b.id),
    );

  const expenses: PrintExpense[] = records.map((r) => {
    const e = r.data;
    const foreign = e.currency !== currency;
    return {
      id: r.id,
      date: e.expense_date,
      title: e.title,
      category: categoryDisplay(state, e.category_id).label,
      paidBy: e.payers.map((p) => nameOf(p.member_id)).join(PAYER_SEPARATOR),
      amountText: formatAmount(e.amount, e.currency, { withCode: foreign }),
      baseText: foreign ? formatAmount(e.base_amount, currency, { withCode: true }) : '',
      refund: e.amount < 0,
      provisional: foreign && e.rate_source === 'provisional',
    };
  });

  const summary = summarize(state, range);
  const categories: PrintCategory[] = summary.byCategory.map((c) => ({
    name: c.name,
    count: c.count,
    totalText: formatAmount(c.total, currency),
    percentText: c.percent > 0 ? formatPercent(c.percent) : '',
  }));

  const budget = budgetRows(state, range);
  const statusOf = (remaining: number | null): string | null =>
    remaining === null
      ? null
      : remaining < 0
        ? t.budget.over(formatAmount(-remaining, currency))
        : remaining === 0
          ? t.budget.exact
          : t.budget.left(formatAmount(remaining, currency));
  const budgets: PrintBudgets = {
    noteText: budget.month === null ? s.budgetsNeedMonth : s.budgetsNote(budget.month),
    rows: budget.rows.map((row) => ({
      name: row.name,
      amountText: formatAmount(row.amount, currency),
      spentText: row.spent === null ? null : formatAmount(row.spent, currency),
      statusText: statusOf(row.remaining),
      over: row.over,
    })),
  };

  return {
    groupName: state.group?.data.name ?? '',
    currency,
    periodText: periodText(
      range,
      records.map((r) => r.data.expense_date),
    ),
    madeOn: s.generated(madeOn),
    balances,
    transfers,
    expenses,
    categories,
    budgets,
    totalText: formatAmount(summary.total, currency),
    expenseCount: summary.count,
  };
}
