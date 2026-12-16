import type { DaySpend, SummaryRange } from '@balance/core';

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

const DAY_MS = 86_400_000;

function toTime(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function toDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** Monday is 0, Sunday is 6. */
function weekday(time: number): number {
  return (new Date(time).getUTCDay() + 6) % 7;
}

/** Level of a day: its share of the peak, in four steps. A day with no positive spending is 0. */
function levelOf(total: number, peak: number): HeatDay['level'] {
  if (total <= 0 || peak <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((total / peak) * 4))) as HeatDay['level'];
}

/** The last day of the grid: the range's end, or the Sunday of this week when it holds today (gap 81). */
function endOf(start: number, end: number, today: string | undefined): number {
  if (today === undefined || today === '') return end;
  const now = toTime(today);
  return now >= start && now <= end ? Math.min(end, now + (6 - weekday(now)) * DAY_MS) : end;
}

/**
 * The heat grid of a summary: every day from the start of the range (or the first day of
 * spending) to its end (or the last day of spending), in weeks that start on Monday. A long range
 * keeps the last `HEAT_MAX_WEEKS` weeks. Null when no day has positive spending.
 */
export function heatModel(
  byDay: readonly DaySpend[],
  range: SummaryRange,
  today?: string,
): HeatModel | null {
  const spent = byDay.filter((d) => d.total > 0);
  const first = byDay[0];
  const last = byDay[byDay.length - 1];
  if (spent.length === 0 || first === undefined || last === undefined) return null;
  const peakTotal = Math.max(...spent.map((d) => d.total));

  let start = toTime(range.from ?? first.date);
  let end = endOf(start, toTime(range.to ?? last.date), today);
  // Align to whole weeks: Monday before the start, Sunday after the end.
  let gridStart = start - weekday(start) * DAY_MS;
  let gridEnd = end + (6 - weekday(end)) * DAY_MS;
  let capped = false;
  if ((gridEnd - gridStart) / DAY_MS + 1 > HEAT_MAX_WEEKS * 7) {
    capped = true;
    const lastTime = toTime(last.date);
    end = Math.min(end, lastTime + (6 - weekday(lastTime)) * DAY_MS);
    gridEnd = end + (6 - weekday(end)) * DAY_MS;
    gridStart = gridEnd - (HEAT_MAX_WEEKS * 7 - 1) * DAY_MS;
    start = Math.max(start, gridStart);
  }

  const days = new Map(byDay.map((d) => [d.date, d]));
  const weeks: (HeatDay | null)[][] = [];
  let peak: HeatDay | null = null;
  for (let time = gridStart; time <= gridEnd; time += DAY_MS) {
    if (weekday(time) === 0) weeks.push([]);
    const week = weeks[weeks.length - 1];
    if (week === undefined) continue;
    if (time < start || time > end) {
      week.push(null);
      continue;
    }
    const date = toDate(time);
    const spend = days.get(date);
    const day: HeatDay = {
      date,
      total: spend?.total ?? 0,
      count: spend?.count ?? 0,
      level: levelOf(spend?.total ?? 0, peakTotal),
    };
    if (peak === null || day.total > peak.total) peak = day;
    week.push(day);
  }
  if (peak === null || peak.total <= 0) return null;
  return { weeks, peak, capped };
}

/** "Mon 8 June" for a `YYYY-MM-DD` date. */
export function formatDayLong(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(toTime(date)));
}

/** "Mon 8 Jun" for a `YYYY-MM-DD` date. */
export function formatDayShort(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(toTime(date)));
}

/** "Mon 8" for a `YYYY-MM-DD` date: the peak under the heat grid. */
export function formatDayBrief(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(toTime(date)));
}

/** The day of the month, "8". */
export function dayOfMonth(date: string): string {
  return String(Number(date.slice(8, 10)));
}
