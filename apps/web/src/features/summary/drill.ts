import {
  dayOfMonth,
  formatDate,
  formatDayMonth,
  formatMonth,
  formatMonthName,
  formatMonthShort,
  formatWeekday,
} from '../../group/format';
import type { SummaryRange } from '@balance/core';
import { z } from 'zod/mini';
import { t } from '../../i18n';
import { daysIn, monthRange, rangeFor, type RangeKey } from './dates';

// What the Summary shows (gaps 86, 95): a period from the control, a custom range, or a month,
// week or day opened from it. Opened views stack, so Back returns to the one before.
const PRESET_KEYS = ['thisMonth', 'thisYear', 'all'] as const satisfies readonly RangeKey[];
type PresetKey = (typeof PRESET_KEYS)[number];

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

/** `days`: the day grid; `months`: month bars; `week`: seven day bars; `day`: its expenses. */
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

/** How a view names itself: long in the header pill, short in the breadcrumb (gap 98, C2). */
const NAMES = {
  header: {
    month: formatMonth,
    day: (date: string) => `${formatWeekday(date)} ${formatDate(date)}`,
    span: formatSpan,
  },
  crumb: {
    month: formatMonthShort,
    day: (date: string) => `${formatWeekday(date)} ${dayOfMonth(date)}`,
    span: (from: string, to: string) =>
      `${from.slice(0, 7) === to.slice(0, 7) ? dayOfMonth(from) : formatDayMonth(from)} – ${formatDayMonth(to)}`,
  },
};

function nameOf(names: (typeof NAMES)['header'], view: SummaryView, today: string): string {
  switch (view.kind) {
    case 'preset':
      if (view.key === 'all') return t.summary.ranges.allTime;
      return view.key === 'thisYear' ? today.slice(0, 4) : names.month(today.slice(0, 7));
    case 'month':
      return names.month(view.month);
    case 'day':
      return names.day(view.date);
    default:
      return names.span(view.from, view.to);
  }
}

/** The header pill: "Jun 2026", "2026", "All time", "1 – 7 Jun 2026", "Mon 8 Jun 2026". */
export const headerOf = (view: SummaryView, today: string) => nameOf(NAMES.header, view, today);
/** A breadcrumb step: "2026", "Jun", "8 – 14 Jun", "Mon 8". */
export const crumbOf = (view: SummaryView, today: string) => nameOf(NAMES.crumb, view, today);

/**
 * The budgets that apply to a view (budgets are monthly, user 13 Dec): `months` times the monthly
 * budget, and the words that end the note. A month or a range inside one: that month. This year:
 * 12 months. All time, a week, a day, or a range over several months: none.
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

/** What a tap on Custom starts with: the 1st of this month to today. */
export function defaultCustom(today: string): SummaryView {
  return { kind: 'custom', from: `${today.slice(0, 7)}-01`, to: today };
}
