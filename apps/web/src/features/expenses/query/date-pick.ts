import type { Picked } from './pick';
import type { ParsedQuery } from './model';
import { addDays, parseDateValue, type DaySpan } from './values';
import { ENGLISH_SEARCH_WORDS } from '../search/words';

/*
 * The Date sheet of the filter row (board ExpensesDatePicker): which dates the query picks now,
 * and the operator a pick writes. Range writes `date:3jun..7jun`, Day `date:3jun`, After
 * `after:3jun`, Before `before:3jun` (the day itself is not included in After and Before).
 */

export type DateMode = 'range' | 'day' | 'after' | 'before';

export interface DatePick {
  mode: DateMode;
  /** The first day picked, or null before any tap. */
  from: string | null;
  /** The last day of a range, or null while only the first is picked. Day/After/Before: = from. */
  to: string | null;
}

export const DATE_MODES: readonly DateMode[] = ['range', 'day', 'after', 'before'];

/** What the query picks for the Date sheet: its top-level date operators and the first one's dates. */
export function datePickedOf(parsed: ParsedQuery): { pick: DatePick | null; picked: Picked } {
  let pick: DatePick | null = null;
  const spans: Picked['spans'] = [];
  for (const node of parsed.terms) {
    if (node.kind !== 'filter' || node.filter.key !== 'date') continue;
    spans.push({ start: node.start, end: node.end });
    if (pick !== null) continue;
    const { span, how } = node.filter;
    if (how === 'after') pick = { mode: 'after', from: span.to, to: span.to };
    else if (how === 'before') pick = { mode: 'before', from: span.from, to: span.from };
    else pick = { mode: span.from === span.to ? 'day' : 'range', from: span.from, to: span.to };
  }
  return { pick, picked: { ids: [], spans } };
}

/** A day as the operator writes it: `3jun` when that reads back as this day, else `3jun2025`. */
export function dateWord(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const month = (ENGLISH_SEARCH_WORDS.months[m - 1] ?? '').slice(0, 3);
  const short = `${d}${month}`;
  return parseDateValue(short, today)?.from === day ? short : `${short}${y}`;
}

/** The operator of a pick, or '' while it is not complete. */
export function dateOperatorOf(pick: DatePick, today: string): string {
  if (pick.from === null) return '';
  const from = dateWord(pick.from, today);
  switch (pick.mode) {
    case 'after':
      return `after:${from}`;
    case 'before':
      return `before:${from}`;
    case 'day':
      return `date:${from}`;
    default:
      if (pick.to === null) return '';
      return pick.to === pick.from ? `date:${from}` : `date:${from}..${dateWord(pick.to, today)}`;
  }
}

/** A tap on a day: Range takes a first then a last day, and a third tap starts again. */
export function tapDay(pick: DatePick, day: string): DatePick {
  if (pick.mode !== 'range') return { ...pick, from: day, to: day };
  if (pick.from === null || pick.to !== null) return { ...pick, from: day, to: null };
  return day < pick.from ? { ...pick, from: day, to: pick.from } : { ...pick, to: day };
}

/** A change of mode keeps the first day picked. */
export function withMode(pick: DatePick, mode: DateMode): DatePick {
  if (mode === 'range') return { mode, from: pick.from, to: pick.to };
  return { mode, from: pick.from, to: pick.from };
}

export type DatePreset = 'today' | 'week' | 'month' | 'lastMonth' | 'year';

export const DATE_PRESETS: readonly DatePreset[] = ['today', 'week', 'month', 'lastMonth', 'year'];

/** The days of a preset chip; the week starts on Monday. */
export function presetSpan(preset: DatePreset, today: string): DaySpan {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  const lastOf = (yy: number, mm: number) =>
    addDays(mm === 12 ? first(yy + 1, 1) : first(yy, mm + 1), -1);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'week': {
      const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      const monday = addDays(today, -weekday);
      return { from: monday, to: addDays(monday, 6) };
    }
    case 'month':
      return { from: first(y, m), to: lastOf(y, m) };
    case 'lastMonth': {
      const [ly, lm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { from: first(ly, lm), to: lastOf(ly, lm) };
    }
    default:
      return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
}

/** The weeks of a month for the calendar, Monday first; null pads the days of other months. */
export function monthWeeks(year: number, month: number): (string | null)[][] {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = first; day.slice(5, 7) === first.slice(5, 7); day = addDays(day, 1))
    days.push(day);
  while (days.length % 7 !== 0) days.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}
