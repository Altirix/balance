import type { DaySpend, SummaryRange } from '@balance/core';
import { addDays, daysIn } from './dates';

/** The grid shows at most this many weeks: the ones that end with the last day of spending. */
export const HEAT_MAX_WEEKS = 14;

/** One day of the heat grid. Level 0 is no spending (or refunds only), 4 is the busiest day. */
export interface HeatDay {
  readonly date: string;
  readonly total: number;
  readonly count: number;
  readonly level: 0 | 1 | 2 | 3 | 4;
}

export interface HeatModel {
  /** Rows of seven cells, Monday first. `null` pads the first and the last week. */
  readonly weeks: readonly (readonly (HeatDay | null)[])[];
  /** The day with the most spending, the first one on a tie. */
  readonly peak: HeatDay;
  /** True when the range had more weeks than the grid shows. */
  readonly capped: boolean;
}

/** Monday is 0, Sunday is 6. */
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const monday = (date: string) => addDays(date, -weekday(date));
const sunday = (date: string) => addDays(date, 6 - weekday(date));
const min = (a: string, b: string) => (a < b ? a : b);

/** Level of a day: its share of the peak, in four steps. A day with no positive spending is 0. */
function levelOf(total: number, peak: number): HeatDay['level'] {
  if (total <= 0) return 0;
  const steps = (total / peak) * 4;
  return steps <= 1 ? 1 : steps <= 2 ? 2 : steps <= 3 ? 3 : 4;
}

/**
 * The heat grid of a summary: every day from the start of the range (or the first day of
 * spending) to its end (or the last day of spending), in weeks that start on Monday. When the
 * range holds `today`, it ends with this week's Sunday (gap 81). A long range keeps the last
 * `HEAT_MAX_WEEKS` weeks. Null when no day has positive spending.
 */
export function heatModel(
  byDay: readonly DaySpend[],
  range: SummaryRange,
  today = '',
): HeatModel | null {
  const first = byDay[0]?.date;
  const last = byDay[byDay.length - 1]?.date;
  const peakTotal = Math.max(0, ...byDay.map((d) => d.total));
  if (first === undefined || last === undefined || peakTotal <= 0) return null;

  let start = range.from ?? first;
  let end = range.to ?? last;
  if (today >= start && today <= end) end = min(end, sunday(today));
  let gridStart = monday(start);
  let gridEnd = sunday(end);
  const capped = daysIn(gridStart, gridEnd) > HEAT_MAX_WEEKS * 7;
  if (capped) {
    end = min(end, sunday(last));
    gridEnd = sunday(end);
    gridStart = addDays(gridEnd, 1 - HEAT_MAX_WEEKS * 7);
    if (start < gridStart) start = gridStart;
  }

  const days = new Map(byDay.map((d) => [d.date, d]));
  const weeks: (HeatDay | null)[][] = [];
  let peak: HeatDay | null = null;
  for (let date = gridStart; date <= gridEnd; date = addDays(date, 1)) {
    if (weekday(date) === 0) weeks.push([]);
    let day: HeatDay | null = null;
    if (date >= start && date <= end) {
      const spend = days.get(date);
      const total = spend?.total ?? 0;
      day = { date, total, count: spend?.count ?? 0, level: levelOf(total, peakTotal) };
      if (peak === null || total > peak.total) peak = day;
    }
    weeks[weeks.length - 1]?.push(day);
  }
  return peak === null || peak.total <= 0 ? null : { weeks, peak, capped };
}

/** One cell of the grid: a day, or a pad (null), with the date it stands for. */
export interface HeatCell {
  readonly date: string;
  readonly day: HeatDay | null;
}

/** The cells of a week with their dates, so a pad has a date too (its key in a list). */
export function weekCells(week: readonly (HeatDay | null)[]): HeatCell[] {
  const at = week.findIndex((d) => d !== null);
  const known = week[at];
  return week.map((day, i) => ({
    date: day?.date ?? (known ? addDays(known.date, i - at) : ''),
    day,
  }));
}

const MOVES: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/**
 * The day a key moves to from `from` in the heat grid: the arrows step a day or a week, Home and
 * End go to the first and last day. `null` when the key is not a move; `undefined` when the move
 * runs off the grid.
 */
export function heatMove(
  days: readonly HeatDay[],
  from: HeatDay,
  key: string,
): HeatDay | undefined | null {
  const step = MOVES[key];
  if (step !== undefined) return days[days.indexOf(from) + step];
  if (key === 'Home') return days[0];
  if (key === 'End') return days[days.length - 1];
  return null;
}
