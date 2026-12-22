import { memberName } from '../expenses/data';
import {
  computeBalances,
  simplifyDebts,
  summarize,
  type CountedState,
  type SummaryRange,
} from '@balance/core';
import { formatDate, formatMonthLong } from '../../group/format';
import { t } from '../../i18n';
import { formatAmount, formatSigned } from '../../components/money';
import { categoryDisplay } from '../expenses/list';
import { formatPercent } from '../summary';
import { balanceDirection, budgetRows, columnMembers, payerNames } from './rows';

const s = t.exportData.print;

/** The period of the range. With no bounds, the dates of the first and the last expense. */
function periodText(range: SummaryRange, sortedDates: readonly string[]): string {
  const { from, to } =
    range.from === null && range.to === null
      ? { from: sortedDates[0] ?? null, to: sortedDates.at(-1) ?? null }
      : range;
  if (from !== null && to !== null) return s.periodRange(formatDate(from), formatDate(to));
  if (from !== null) return s.periodFrom(formatDate(from));
  if (to !== null) return s.periodUntil(formatDate(to));
  return s.periodAll;
}

/** "£20.00 left", "Over budget by £10.00", "Budget used up exactly", or null with no month. */
function budgetStatus(remaining: number | null, currency: string): string | null {
  if (remaining === null) return null;
  if (remaining < 0) return t.budget.over(formatAmount(-remaining, currency));
  return remaining === 0 ? t.budget.exact : t.budget.left(formatAmount(remaining, currency));
}

/**
 * Everything the summary document (F13-A2) shows, as text and numbers: group name, period,
 * balances, suggested transfers, the expense table, totals by category, and budgets. Balances and
 * transfers count every entry, so the page agrees with the Balances tab; the rest follows `range`.
 */
export function buildPrintModel(state: CountedState, range: SummaryRange, madeOn: string) {
  const currency = state.group?.data.base_currency ?? '';
  const nameOf = (id: string) => memberName(state, id);
  const balances = computeBalances(state);
  const inRange = (date: string) =>
    (range.from === null || date >= range.from) && (range.to === null || date <= range.to);
  const records = Object.values(state.expenses)
    .filter((e) => !e.deleted && inRange(e.data.expense_date))
    .sort(
      (a, b) => a.data.expense_date.localeCompare(b.data.expense_date) || a.id.localeCompare(b.id),
    );
  const summary = summarize(state, range);
  const budget = budgetRows(state, range);

  return {
    groupName: state.group?.data.name ?? '',
    currency,
    periodText: periodText(range, records.map((r) => r.data.expense_date).sort()),
    madeOn: s.generated(formatDate(madeOn)),
    balances: columnMembers(state, balances).map((m) => {
      const amount = balances.get(m.id) ?? 0;
      return {
        name: m.header,
        amount,
        text: formatSigned(amount, currency),
        direction: balanceDirection(amount),
      };
    }),
    transfers: simplifyDebts(balances).map((tr) => ({
      key: `${tr.from}:${tr.to}`,
      from: nameOf(tr.from),
      to: nameOf(tr.to),
      amount: tr.amount,
      text: s.transferLine(nameOf(tr.from), nameOf(tr.to), formatAmount(tr.amount, currency)),
    })),
    expenses: records.map(({ id, data: e }) => {
      const foreign = e.currency !== currency;
      return {
        id,
        date: formatDate(e.expense_date),
        title: e.title,
        category: categoryDisplay(state, e.category_id).label,
        paidBy: payerNames(state, e.payers),
        amountText: formatAmount(e.amount, e.currency, { withCode: foreign }),
        /** Empty when the expense is in the group currency. */
        baseText: foreign ? formatAmount(e.base_amount, currency, { withCode: true }) : '',
        refund: e.amount < 0,
        provisional: foreign && e.rate_source === 'provisional',
      };
    }),
    categories: summary.byCategory.map((c) => ({
      key: c.categoryId,
      name: c.name,
      count: c.count,
      totalText: formatAmount(c.total, currency),
      percentText: c.percent > 0 ? formatPercent(c.percent) : '',
    })),
    budgets: {
      noteText:
        budget.month === null ? s.budgetsNeedMonth : s.budgetsNote(formatMonthLong(budget.month)),
      rows: budget.rows.map((row) => ({
        key: row.key,
        name: row.name,
        amountText: formatAmount(row.amount, currency),
        spentText: row.spent === null ? null : formatAmount(row.spent, currency),
        statusText: budgetStatus(row.remaining, currency),
        over: row.over,
      })),
    },
    totalText: formatAmount(summary.total, currency),
    expenseCount: summary.count,
  };
}
