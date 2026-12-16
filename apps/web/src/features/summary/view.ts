import {
  budgetProgress,
  budgetReport,
  currencyExponent,
  type BudgetLine,
  type CategorySpend,
  type MonthSpend,
  type ProjectionState,
  type Summary,
  type SummaryRange,
} from '@balance/core';
import { categoryVisual, type CategoryVisual } from '../categories/visual';
import { formatAmount } from '../currency/format';
import { t } from '../../i18n';
import { daysIn, formatMonthShort, shiftMonth } from './dates';
import type { BudgetScope, ViewShape } from './drill';

/** Categories the By category card shows before "All N categories" (gap 69). */
export const TOP_CATEGORIES = 5;

/** A budget is "near" from this share of it on (gap 85: amber bar). */
const BUDGET_NEAR_PERCENT = 90;

/** By month shows this many months up to the last one, then "Show Jan – Jun" (gap 94). */
const RECENT_MONTHS = 6;

type Money = (amount: number, currency: string) => string;
type State = Pick<ProjectionState, 'categories' | 'budgets'>;

/** "€72", "€1,180": an amount rounded to whole units, for averages and bar labels. */
export const formatWhole: Money = (amount, currency) => {
  const unit = 10 ** currencyExponent(currency);
  return formatAmount(Math.round(amount / unit) * unit, currency).replace(/\.\d+$/, '');
};

/** "46%" for hundredths of a percent, "<1%" for a tiny share. */
export function formatWholePercent(hundredths: number): string {
  if (hundredths > 0 && hundredths < 50) return '<1%';
  return `${Math.floor((hundredths + 50) / 100)}%`;
}

/** Bar length in percent of `scale`, at most 100; negative totals count as none. */
const barOf = (total: number, scale: number) =>
  scale > 0 ? Math.min(100, (Math.max(0, total) / scale) * 100) : 0;

/**
 * The line under the total (boards Summaries, SummaryWeekOpened, SummaryCustom, SummaryDayOpened):
 * "23 expenses over 9 days, €72 a day" for a month (first to last day with spending), "16 expenses
 * over 7 days, €63 a day" for a week or a custom range with `whole` (all its days), "168 expenses
 * over 6 months" for months, "4 expenses" for a day.
 */
export function spanLine(
  result: Summary,
  shape: ViewShape,
  range: SummaryRange,
  whole = false,
): { text: string; perDay: string | null } {
  const s = t.summary;
  const count = s.expenseCount(result.count);
  const first = result.byDay[0]?.date;
  const last = result.byDay[result.byDay.length - 1]?.date;
  if (first === undefined || last === undefined || shape === 'day') {
    return { text: count, perDay: null };
  }
  if (shape === 'months') {
    return { text: s.overMonths(count, monthsIn(first, last)), perDay: null };
  }
  const days =
    whole && range.from !== null && range.to !== null
      ? daysIn(range.from, range.to)
      : daysIn(first, last);
  return {
    text: s.overDays(count, days),
    perDay: formatWhole(Math.round(result.total / days), result.currency),
  };
}

function monthsIn(from: string, to: string): number {
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  return index(to) - index(from) + 1;
}

/** Where a budgeted category stands: under, near (90% or more) or over its budget (gap 85). */
type BudgetLevel = 'under' | 'near' | 'over';

export interface CategoryRow {
  id: string;
  name: string;
  visual: CategoryVisual;
  /** "€279.20" or, with a budget, "€279.20 of €300". */
  amount: string;
  /** "43%"; null on a budgeted row, which shows "of €300" instead (gap 85). */
  share: string | null;
  /** Bar length in percent: of the largest category, or of the budget. */
  bar: number;
  budget: { level: BudgetLevel; note: string } | null;
  subcategories: readonly CategoryRow[];
}

/** A budget over the view's months: its level, the note, "of €300" and the total. */
function budgetOf(line: BudgetLine, currency: string, scope: BudgetScope) {
  const b = t.summary.budget;
  const progress = budgetProgress(line.amount * scope.months, line.spent);
  const near = progress.percent >= BUDGET_NEAR_PERCENT * 100;
  const level: BudgetLevel = progress.over ? 'over' : near ? 'near' : 'under';
  const of = formatWhole(progress.amount, currency);
  // Over a year the amounts are whole, as everywhere on the year view (board SummaryYear).
  const money = scope.months > 1 ? formatWhole : formatAmount;
  const rest = progress.over
    ? b.over(money(-progress.remaining, currency))
    : b.left(money(progress.remaining, currency));
  const note =
    scope.months > 1
      ? b.yearNote(formatWhole(line.amount, currency), scope.months, rest)
      : b.note(of, scope.period, rest);
  return { budget: { level, note }, of, total: progress.amount };
}

/**
 * The "Whole group" row at the top of By category (gap 83, board SummaryBudgets): the group budget
 * of the month, or null when there is none or the period has no budget scope.
 */
export function groupBudgetRow(
  state: State,
  result: Summary,
  scope: BudgetScope | null,
  whole = false,
): Omit<CategoryRow, 'visual'> | null {
  const line = scope === null ? null : budgetReport(state, result).group;
  if (scope === null || line === null) return null;
  const { budget, of, total } = budgetOf(line, result.currency, scope);
  const spent = (whole ? formatWhole : formatAmount)(Math.max(0, result.total), result.currency);
  return {
    id: 'group',
    name: t.common.wholeGroup,
    amount: t.summary.budget.of(spent, of),
    share: null,
    bar: barOf(result.total, total),
    budget,
    subcategories: [],
  };
}

/**
 * The rows of the By category card. `scope` says which budgets apply (a month, or a year at 12 ×
 * monthly), null for none. A budgeted category shows "€279.20 of €300", a bar measured against
 * the budget and a note; the others are measured against the largest category (a sub-category
 * against its parent). A year or all time shows whole amounts (board SummaryYear).
 */
export function categoryRows(
  state: State,
  result: Summary,
  scope: BudgetScope | null,
  whole = false,
): CategoryRow[] {
  const format = whole ? formatWhole : formatAmount;
  const lines = scope === null ? [] : budgetReport(state, result).categories;
  const budgets = new Map(lines.map((line) => [line.categoryId, line]));
  const row = (c: Omit<CategorySpend, 'subcategories'>, scale: number): CategoryRow => {
    const line = budgets.get(c.categoryId);
    const budget =
      line === undefined || scope === null ? null : budgetOf(line, result.currency, scope);
    const total = format(Math.max(0, c.total), result.currency);
    return {
      id: c.categoryId,
      name: c.name,
      visual: categoryVisual(state, c.categoryId),
      amount: budget === null ? total : t.summary.budget.of(total, budget.of),
      share: budget === null ? formatWholePercent(c.percent) : null,
      bar: barOf(c.total, budget?.total ?? scale),
      budget: budget?.budget ?? null,
      subcategories: [],
    };
  };
  const largest = Math.max(0, ...result.byCategory.map((c) => c.total));
  return result.byCategory.map((c) => ({
    ...row(c, largest),
    subcategories: c.subcategories.map((sub) => ({
      ...row(sub, c.total),
      name: sub.remainder ? t.summary.remainder(c.name) : sub.name,
      id: sub.remainder ? `${c.categoryId}/rest` : sub.categoryId,
    })),
  }));
}

export interface MonthRow {
  month: string;
  label: string;
  /** Whole amount. */
  amount: string;
  /** Bar length in percent of the largest month. */
  bar: number;
}

/** The By month card: the recent rows, and the older ones behind "Show Jan – Jun". */
export interface MonthBarsModel {
  recent: MonthRow[];
  older: MonthRow[];
}

/**
 * The rows of the By month card (boards SummaryYearCompact, SummaryYearExpanded): each month with
 * spending from the start of the range (or the first month with spending) to the month of
 * `today`, or the end of the range if earlier. The last `RECENT_MONTHS` months of that span show
 * first; months before them wait behind a button.
 */
export function monthBars(
  byMonth: readonly MonthSpend[],
  range: SummaryRange,
  today: string,
  currency: string,
): MonthBarsModel {
  const first = range.from?.slice(0, 7) ?? byMonth[0]?.month;
  if (first === undefined) return { recent: [], older: [] };
  const toMonth = range.to?.slice(0, 7) ?? today.slice(0, 7);
  const end = toMonth < today.slice(0, 7) ? toMonth : today.slice(0, 7);
  const largest = Math.max(0, ...byMonth.map((m) => m.total));
  const rows = [...byMonth]
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .filter((m) => m.total > 0 && m.month >= first && m.month <= end)
    .map((m) => ({
      month: m.month,
      label: formatMonthShort(m.month),
      amount: formatWhole(m.total, currency),
      bar: (m.total / largest) * 100,
    }));
  const start = shiftMonth(end, 1 - RECENT_MONTHS);
  return {
    recent: rows.filter((r) => r.month >= start),
    older: rows.filter((r) => r.month < start),
  };
}
