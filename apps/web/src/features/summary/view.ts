import { formatMonthShort, shiftMonth } from '../../group/format';
import {
  budgetProgress,
  budgetReport,
  currencyExponent,
  summarize,
  type BudgetLine,
  type CategorySpend,
  type MonthSpend,
  type CountedState,
  type ProjectionState,
  type Summary,
  type SummaryRange,
} from '@balance/core';
import { categoryVisual, type CategoryVisual } from '../../components/category-visual';
import { formatAmount } from '../../components/money';
import { t } from '../../i18n';
import { daysIn } from './dates';
import type { BudgetScope, ViewShape } from './drill';

/** Categories the By category card shows before "All N categories" (gap 69). */
export const TOP_CATEGORIES = 5;
/** A budget is "near" from this share of it on (gap 85: amber bar). */
const BUDGET_NEAR_PERCENT = 90;
/** By month shows this many months up to the last one, then "Show Jan – Jun" (gap 94). */
const RECENT_MONTHS = 6;

type Money = (amount: number, currency: string) => string;
type State = Pick<ProjectionState, 'categories' | 'budgets'>;

// A state is replaced, never changed: each summary is worked out once per state and range.
const summaries = new WeakMap<ProjectionState, Map<string, Summary>>();

export function summaryOf(state: CountedState, range: SummaryRange): Summary {
  const key = `${range.from ?? ''}/${range.to ?? ''}`;
  const byRange = summaries.get(state) ?? new Map<string, Summary>();
  summaries.set(state, byRange);
  const summary = byRange.get(key) ?? summarize(state, range);
  byRange.set(key, summary);
  return summary;
}

/** "€72", "€1,180": rounded to whole units, for averages and bar labels. */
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

const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

/**
 * The line under the total: "23 expenses over 9 days, €72 a day" for a month (first to last day
 * with spending), a week or custom range with `whole` counts all its days, "168 expenses over 6
 * months" for months, "4 expenses" for a day.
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
    return { text: s.overMonths(count, monthIndex(last) - monthIndex(first) + 1), perDay: null };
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
  budget: { level: 'under' | 'near' | 'over'; note: string } | null;
  subcategories: readonly CategoryRow[];
}

/** A budget over the view's months: its level and note, "of €300", and the budget total. */
function budgetOf(line: BudgetLine, currency: string, scope: BudgetScope) {
  const b = t.summary.budget;
  const progress = budgetProgress(line.amount * scope.months, line.spent);
  const near = progress.percent >= BUDGET_NEAR_PERCENT * 100;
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
  const level = progress.over ? 'over' : near ? 'near' : 'under';
  return { budget: { level, note } satisfies CategoryRow['budget'], of, total: progress.amount };
}

/** The "Whole group" row at the top of By category (gap 83): null without a group budget. */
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
 * The rows of By category. A budgeted category (per `scope`) shows "€279.20 of €300" and a bar
 * against its budget; the others are measured against the largest category, a sub-category
 * against its parent. `whole` shows whole amounts (year and all time, board SummaryYear).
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

interface MonthRow {
  month: string;
  label: string;
  /** Whole amount. */
  amount: string;
  /** Bar length in percent of the largest month. */
  bar: number;
}

/** By month: the recent rows, and the older ones behind "Show Jan – Jun". */
export interface MonthBarsModel {
  recent: MonthRow[];
  older: MonthRow[];
}

/**
 * Each month with spending from the start of the range (or the first such month) to the end of
 * the range or this month, whichever is earlier. The last `RECENT_MONTHS` show first.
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
