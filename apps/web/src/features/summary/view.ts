import {
  budgetProgress,
  budgetReport,
  type BudgetLine,
  type CategorySpend,
  type MonthSpend,
  type ProjectionState,
  type Summary,
  type SummaryRange,
} from '@balance/core';
import { categoryVisual, type CategoryVisual } from '../categories/visual';
import { formatAmount } from '../currency/format';
import { decimalsOf } from '../settlements/money';
import { formatMonth, formatMonthShort } from './range';
import type { RangeKey } from './constants';
import { t } from '../../i18n';

/** Categories the By category card shows before "All N categories" (gap 69). */
export const TOP_CATEGORIES = 5;

/** A budget is "near" from this share of it on (gap 85: amber bar). */
export const BUDGET_NEAR_PERCENT = 90;

const DAY_MS = 86_400_000;

/** "€72", "€1,180": an amount rounded to whole units, for averages and bar labels. */
export function formatWhole(amount: number, currency: string): string {
  const unit = 10 ** decimalsOf(currency);
  return formatAmount(Math.round(amount / unit) * unit, currency).replace(/\.\d+$/, '');
}

/** The period in the header pill: "Jun 2026", "2026" or "All time". */
export function periodLabel(key: RangeKey, range: SummaryRange): string {
  if (key === 'all' || range.from === null) return t.summary.ranges.allTime;
  if (key === 'thisYear') return range.from.slice(0, 4);
  return formatMonth(range.from.slice(0, 7));
}

function months(from: string, to: string): number {
  const [fy = 0, fm = 1] = from.split('-').map(Number);
  const [ty = 0, tm = 1] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/**
 * The line under the total (board Summaries): "23 expenses over 9 days, €72 a day" for a month,
 * "168 expenses over 6 months" for a year or all time. The span runs from the first to the last
 * day (or month) with spending.
 */
export function spanLine(result: Summary, key: RangeKey): { text: string; perDay: string | null } {
  const s = t.summary;
  const count = s.expenseCount(result.count);
  const first = result.byDay[0]?.date;
  const last = result.byDay[result.byDay.length - 1]?.date;
  if (first === undefined || last === undefined) return { text: count, perDay: null };
  if (key === 'thisYear' || key === 'all') {
    return { text: s.overMonths(count, months(first, last)), perDay: null };
  }
  const days = Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS) + 1;
  return {
    text: s.overDays(count, days),
    perDay: formatWhole(Math.round(result.total / days), result.currency),
  };
}

/** Where a budgeted category stands: under, near (90% or more) or over its budget (gap 85). */
export type BudgetLevel = 'under' | 'near' | 'over';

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

/** "46%" for hundredths of a percent, "<1%" for a tiny share. */
export function formatWholePercent(hundredths: number): string {
  if (hundredths > 0 && hundredths < 50) return '<1%';
  return `${Math.floor((hundredths + 50) / 100)}%`;
}

/**
 * The budgets that apply to the shown period: monthly budgets, times `months` (a year is 12 ×
 * monthly, user 13 Dec). `period` ends the note: "this month", "in May", "a year".
 */
export interface BudgetScope {
  period: string;
  months: number;
}

function budgetOf(line: BudgetLine, currency: string, scope: BudgetScope) {
  const b = t.summary.budget;
  const progress = budgetProgress(line.amount * scope.months, line.spent);
  const level: BudgetLevel = progress.over
    ? 'over'
    : progress.percent >= BUDGET_NEAR_PERCENT * 100
      ? 'near'
      : 'under';
  const amount = formatWhole(progress.amount, currency);
  const rest = progress.over
    ? b.over(formatAmount(-progress.remaining, currency))
    : b.left(formatAmount(progress.remaining, currency));
  return { level, note: b.note(amount, scope.period, rest), of: amount, total: progress.amount };
}

/**
 * The "Whole group" row at the top of By category (gap 83, board SummaryBudgets): the group budget
 * of the month, or null when there is none or the period is not one month.
 */
export function groupBudgetRow(
  state: Pick<ProjectionState, 'categories' | 'budgets'>,
  result: Summary,
  scope: BudgetScope | null,
  whole = false,
): Omit<CategoryRow, 'visual'> | null {
  if (scope === null) return null;
  const line = budgetReport(state, result).group;
  if (line === null) return null;
  const budget = budgetOf(line, result.currency, scope);
  return {
    id: 'group',
    name: t.summary.wholeGroup,
    amount: t.summary.budget.of(
      (whole ? formatWhole : formatAmount)(Math.max(0, result.total), result.currency),
      budget.of,
    ),
    share: null,
    bar: budget.total > 0 ? Math.min(100, (Math.max(0, result.total) / budget.total) * 100) : 0,
    budget: { level: budget.level, note: budget.note },
    subcategories: [],
  };
}

/**
 * The rows of the By category card. `scope` says which budgets apply (a month, or a year at 12 ×
 * monthly), null for none. A budgeted category shows "€279.20 of €300", a bar measured against the
 * budget and a note; the others are measured against the largest category. A year or all time shows whole amounts (board SummaryYear).
 */
export function categoryRows(
  state: Pick<ProjectionState, 'categories' | 'budgets'>,
  result: Summary,
  scope: BudgetScope | null,
  whole = false,
): CategoryRow[] {
  const format = whole ? formatWhole : formatAmount;
  const budgets = new Map<string, BudgetLine>();
  if (scope !== null) {
    for (const line of budgetReport(state, result).categories) {
      if (line.categoryId !== null) budgets.set(line.categoryId, line);
    }
  }
  const largest = Math.max(0, ...result.byCategory.map((c) => c.total));
  const row = (c: Omit<CategorySpend, 'subcategories'>, parentTotal: number): CategoryRow => {
    const line = budgets.get(c.categoryId);
    const budget =
      line === undefined || scope === null ? null : budgetOf(line, result.currency, scope);
    const total = format(Math.max(0, c.total), result.currency);
    const scale = budget === null ? parentTotal : budget.total;
    return {
      id: c.categoryId,
      name: c.name,
      visual: categoryVisual(state, c.categoryId),
      amount: budget === null ? total : t.summary.budget.of(total, budget.of),
      share: budget === null ? formatWholePercent(c.percent) : null,
      bar: scale > 0 ? Math.min(100, (Math.max(0, c.total) / scale) * 100) : 0,
      budget: budget === null ? null : { level: budget.level, note: budget.note },
      subcategories: [],
    };
  };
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
  /** Whole amount, or null for a month with no spending ("–"). */
  amount: string | null;
  /** Bar length in percent of the largest month. */
  bar: number;
}

function nextMonth(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** By month shows this many months up to the last one, then "Show Jan – Jun" (gap 94). */
export const RECENT_MONTHS = 6;

/** The By month card: the recent rows, and the older ones behind "Show Jan – Jun". */
export interface MonthBarsModel {
  recent: MonthRow[];
  older: MonthRow[];
}

/**
 * The rows of the By month card (boards SummaryYearCompact, SummaryYearExpanded): each month with
 * spending from the start of the range (or the first month with spending) to the month of
 * `today`, or the end of the range. Months with nothing are hidden. The last `RECENT_MONTHS`
 * months show first; months before them wait behind a button.
 */
export function monthBars(
  byMonth: readonly MonthSpend[],
  range: SummaryRange,
  today: string,
  currency: string,
): MonthBarsModel {
  const all = monthRows(byMonth, range, today, currency);
  const last = all[all.length - 1]?.month;
  const spent = all.filter((r) => r.amount !== null);
  if (last === undefined) return { recent: [], older: [] };
  let start = last;
  for (let n = 1; n < RECENT_MONTHS; n += 1) start = previousMonth(start);
  return {
    recent: spent.filter((r) => r.month >= start),
    older: spent.filter((r) => r.month < start),
  };
}

function previousMonth(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * The rows of the By month card (board SummaryYear): every month from the start of the range
 * (or the first month with spending) to the month of `today`, or the end of the range.
 */
function monthRows(
  byMonth: readonly MonthSpend[],
  range: SummaryRange,
  today: string,
  currency: string,
): MonthRow[] {
  const first = range.from?.slice(0, 7) ?? byMonth[0]?.month;
  if (first === undefined) return [];
  const end = [range.to?.slice(0, 7), today.slice(0, 7)]
    .filter((m): m is string => m !== undefined)
    .sort()[0] as string;
  const totals = new Map(byMonth.map((m) => [m.month, m.total]));
  const largest = Math.max(0, ...byMonth.map((m) => m.total));
  const rows: MonthRow[] = [];
  for (let month = first; month <= end; month = nextMonth(month)) {
    const total = totals.get(month) ?? 0;
    rows.push({
      month,
      label: formatMonthShort(month),
      amount: total > 0 ? formatWhole(total, currency) : null,
      bar: largest > 0 && total > 0 ? (total / largest) * 100 : 0,
    });
  }
  return rows;
}
