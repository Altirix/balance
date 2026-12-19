import type { SummaryRange } from '@balance/core';
import { z } from 'zod/mini';
import { t } from '../../i18n';
import {
  dayOfMonth,
  daysIn,
  formatDate,
  formatDayMonth,
  formatMonth,
  formatMonthName,
  formatMonthShort,
  formatWeekday,
  monthRange,
  rangeFor,
  type RangeKey,
} from './dates';

/**
 * What the Summary shows (gaps 86, 95): a period from the control, a custom range, or a month,
 * week or day opened from it. Opened views stack, so Back returns to the one before.
 */
const PRESET_KEYS = ['thisMonth', 'thisYear', 'all'] as const satisfies readonly RangeKey[];
export type PresetKey = (typeof PRESET_KEYS)[number];

export const isPresetKey = (key: RangeKey): key is PresetKey =>
  PRESET_KEYS.some((preset) => preset === key);

const fromTo = { from: z.string(), to: z.string() };
const SummaryViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preset'), key: z.enum(PRESET_KEYS) }),
  z.object({ kind: z.literal('custom'), ...fromTo }),
  z.object({ kind: z.literal('month'), month: z.string() }),
  z.object({ kind: z.literal('week'), ...fromTo }),
  z.object({ kind: z.literal('day'), date: z.string() }),
]);
export type SummaryView = z.infer<typeof SummaryViewSchema>;

const Asked = z.object({ open: SummaryViewSchema });

/** The view another screen asks the Summary to open (router state `{ open }`), if any. */
export function askedView(routerState: unknown): SummaryView | undefined {
  const asked = Asked.safeParse(routerState);
  return asked.success ? asked.data.open : undefined;
}

/**
 * The layout of a view: `days` is the day grid (a month, or a custom range up to two months),
 * `months` the month bars (a year, all time, a longer custom range), `week` seven day bars, `day`
 * the day's expenses.
 */
export type ViewShape = 'days' | 'months' | 'week' | 'day';

/** A custom range up to this many days shows the day grid; a longer one shows months. */
const CUSTOM_DAYS_MAX = 62;

export function rangeOfView(view: SummaryView, today: string): SummaryRange {
  switch (view.kind) {
    case 'preset':
      return rangeFor(view.key, today);
    case 'month':
      return monthRange(view.month);
    case 'day':
      return { from: view.date, to: view.date };
    default:
      return { from: view.from, to: view.to };
  }
}

export function shapeOf(view: SummaryView): ViewShape {
  switch (view.kind) {
    case 'preset':
      return view.key === 'thisMonth' ? 'days' : 'months';
    case 'custom':
      return daysIn(view.from, view.to) <= CUSTOM_DAYS_MAX ? 'days' : 'months';
    case 'month':
      return 'days';
    default:
      return view.kind;
  }
}

/** "1 – 7 Jun 2026", "29 Jun – 5 Jul 2026", "29 Dec 2025 – 4 Jan 2026". */
export function formatSpan(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${formatDate(from)} – ${formatDate(to)}`;
  if (from.slice(0, 7) !== to.slice(0, 7)) return `${formatDayMonth(from)} – ${formatDate(to)}`;
  return `${dayOfMonth(from)} – ${formatDate(to)}`;
}

/** A span without its year: "1 – 7 Jun", "29 Jun – 5 Jul". */
function spanShort(from: string, to: string): string {
  const start = from.slice(0, 7) === to.slice(0, 7) ? dayOfMonth(from) : formatDayMonth(from);
  return `${start} – ${formatDayMonth(to)}`;
}

/** A preset's name: "All time", "2026", or its month through `month`. */
function presetName(key: PresetKey, today: string, month: (m: string) => string): string {
  if (key === 'all') return t.summary.ranges.allTime;
  return key === 'thisYear' ? today.slice(0, 4) : month(today.slice(0, 7));
}

/** The view in the header pill: "Jun 2026", "2026", "All time", "1 – 7 Jun 2026", "Mon 8 Jun 2026". */
export function headerOf(view: SummaryView, today: string): string {
  switch (view.kind) {
    case 'preset':
      return presetName(view.key, today, formatMonth);
    case 'month':
      return formatMonth(view.month);
    case 'day':
      return `${formatWeekday(view.date)} ${formatDate(view.date)}`;
    default:
      return formatSpan(view.from, view.to);
  }
}

/** A step of the breadcrumb on an opened view (gap 98, C2): "2026", "Jun", "8 – 14 Jun", "Mon 8". */
export function crumbOf(view: SummaryView, today: string): string {
  switch (view.kind) {
    case 'preset':
      return presetName(view.key, today, formatMonthShort);
    case 'month':
      return formatMonthShort(view.month);
    case 'day':
      return `${formatWeekday(view.date)} ${dayOfMonth(view.date)}`;
    default:
      return spanShort(view.from, view.to);
  }
}

/**
 * The budgets that apply to a view (budgets are monthly, user 13 Dec): `months` times the monthly
 * budget, and the words that end the note. A month or a range inside one month: that month
 * ("this month", "in May"). This year: 12 months ("a year"). All time, a week, a day, or a range
 * over several months: none.
 */
export interface BudgetScope {
  period: string;
  months: number;
}

export function budgetScopeOf(view: SummaryView, today: string): BudgetScope | null {
  const b = t.summary.budget;
  if (view.kind === 'preset' && view.key === 'thisYear') return { period: b.aYear, months: 12 };
  if (view.kind === 'week' || view.kind === 'day') return null;
  const { from, to } = rangeOfView(view, today);
  const month = from?.slice(0, 7);
  if (month === undefined || to?.slice(0, 7) !== month) return null;
  const period = month === today.slice(0, 7) ? b.thisMonth : b.inMonth(formatMonthName(month));
  return { period, months: 1 };
}

/** The custom range a tap on Custom starts with: the 1st of this month to today. */
export function defaultCustom(today: string): SummaryView {
  return { kind: 'custom', from: `${today.slice(0, 7)}-01`, to: today };
}
