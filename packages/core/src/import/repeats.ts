import { addDays, dayNumber, parseCalendarDate } from '../calendar';

/*
 * Repeat bills in an imported history (17 Dec, import "Repeat bills"). Apps like Settle Up have
 * no recurring bills: people type the rent in every month. This finds the rows that come back
 * once a month under one name, so the import can make each a recurring bill whose runs are those
 * rows. Pure and source-free: the import gives the expense rows, this gives the series.
 *
 * Rules:
 *   1. Rows group by name (case, digits, month names and punctuation left out: "Rent Aug",
 *      "rent - september 2024" and "RENT" are one name) and currency. A group needs `minRows`.
 *   2. The bill day is the day of the month most rows fall on. The group repeats monthly when
 *      most of its rows are within `slackDays` of that day (a bill paid a day late still counts).
 *   3. Each row claims the free run nearest to it, up to three months away (rows are often typed
 *      in late, several at once). A run is never taken twice: a row with no free run near it
 *      stays a plain expense (`extra`).
 *   4. The amount is `same` when all runs agree, `steps` when it changes only a few times and each
 *      amount holds for some runs (rent going up once a year), else `varies` (utilities).
 */

export interface RepeatRow {
  /** The caller's index of the row. */
  readonly index: number;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  readonly title: string;
  /** Minor units of the row's currency. */
  readonly amount: number;
  readonly currency: string;
}

export interface RepeatRun {
  readonly index: number;
  /** The run date the row stands for: the bill day of its month. */
  readonly occurrence: string;
  readonly amount: number;
}

export interface RepeatSeries {
  /** Names the series in the import options: its name key and currency. */
  readonly key: string;
  /** The name as most rows write it. */
  readonly title: string;
  readonly currency: string;
  /** False when the rows come back with no set day: listed, but not a bill unless picked. */
  readonly monthly: boolean;
  /** Day of the month the bill runs on, 1 to 31. */
  readonly day: number;
  /** Rows that become runs, in date order. */
  readonly runs: readonly RepeatRun[];
  /** Rows in a month whose run another row holds: they stay plain expenses. */
  readonly extra: readonly number[];
  readonly amountMode: 'same' | 'steps' | 'varies';
  /** Amount from each run where it changes, the first included. One entry for `same`. */
  readonly steps: readonly { readonly from: string; readonly amount: number }[];
}

export interface RepeatOptions {
  /** Fewest rows of one name to look at. Default 4. */
  readonly minRows?: number;
  /** Days a row may be from the bill day and still count as on it. Default 3. */
  readonly slackDays?: number;
}

const MONTHS =
  /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g;

/** Words of a name with no dates, prices or notes in brackets: "Energy · 16th Apr [18p/kWh]" → "Energy ·". */
function plainWords(title: string): string {
  // Brackets hold no bracket of their own kind, so a run of "[" fails fast (no backtracking).
  return title
    .replace(/\[[^[\]]*\]|\([^()]*\)/g, ' ')
    .split(/\s+/)
    .filter((word) => !/\d/.test(word))
    .join(' ')
    .replace(new RegExp(MONTHS.source, 'gi'), ' ');
}

/** The name rows are grouped by: no case, digits, month names or punctuation. */
export function repeatKey(title: string): string {
  return plainWords(title.toLowerCase())
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** The name a bill gets: the words of its rows' name that have letters, dates and notes left out. */
function billTitle(title: string): string {
  const words = plainWords(title)
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w))
    .join(' ');
  return words === '' ? title.trim() : words;
}

function monthStart(date: string, shift: number): { year: number; month: number } {
  const d = parseCalendarDate(date);
  const index = d.year * 12 + (d.month - 1) + shift;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The bill day of a month, clamped to its last day. */
function runIn(year: number, month: number, day: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const d = Math.min(day, last);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Days between two days of the month, the short way round (the 30th and the 1st are 1 apart). */
function dayGap(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 31 - d);
}

/** The day most rows are near: each day scores the rows within `slack` of it. */
function billDay(days: readonly number[], slack: number): number {
  let best = 1;
  let bestScore = -1;
  for (let day = 1; day <= 31; day += 1) {
    let score = 0;
    for (const d of days) if (dayGap(d, day) <= slack) score += slack + 1 - dayGap(d, day);
    if (score > bestScore) {
      best = day;
      bestScore = score;
    }
  }
  return best;
}

function mostCommon(values: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** Farthest a row may be from the run it stands for: rows typed in late, in a batch. */
const MAX_CLAIM_DAYS = 100;

/** Rule 3: each row takes the nearest free run, up to three months away. */
function claimRuns(rows: readonly RepeatRow[], day: number, slackDays: number) {
  const taken = new Set<string>();
  const runs: RepeatRun[] = [];
  const extra: number[] = [];
  const slotsOf = (row: RepeatRow) => {
    const at = dayNumber(parseCalendarDate(row.date));
    return [-3, -2, -1, 0, 1, 2, 3].map((shift) => {
      const m = monthStart(row.date, shift);
      const occurrence = runIn(m.year, m.month, day);
      return { occurrence, offset: dayNumber(parseCalendarDate(occurrence)) - at };
    });
  };
  const claim = (row: RepeatRow, occurrence: string) => {
    taken.add(occurrence);
    runs.push({ index: row.index, occurrence, amount: row.amount });
  };
  // Pass 1: rows on (or within slack of) a run day take that run. A second row near a run
  // already taken is a second copy: it stays an expense.
  const late: RepeatRow[] = [];
  const perDate = new Map<string, number>();
  for (const row of rows) perDate.set(row.date, (perDate.get(row.date) ?? 0) + 1);
  for (const row of rows) {
    // Rows typed in together on one date are late rows for several months, not copies.
    if ((perDate.get(row.date) ?? 0) > 1) {
      late.push(row);
      continue;
    }
    const near = slotsOf(row).filter((o) => Math.abs(o.offset) <= slackDays);
    const free = near.find((o) => !taken.has(o.occurrence));
    if (free !== undefined) claim(row, free.occurrence);
    else if (near.length > 0) extra.push(row.index);
    else late.push(row);
  }
  // Pass 2: a row off its run day takes the nearest free run. Rows typed in together on one date
  // were typed in late, so they take the nearest free runs before that date first.
  for (const row of late) {
    const free = slotsOf(row).filter(
      (o) => !taken.has(o.occurrence) && Math.abs(o.offset) <= MAX_CLAIM_DAYS,
    );
    const batch = (perDate.get(row.date) ?? 0) > 1;
    const nearest = [...free].sort(
      (x, y) => Math.abs(x.offset) - Math.abs(y.offset) || x.offset - y.offset,
    )[0];
    const pick = batch ? (free.filter((o) => o.offset <= 0).at(-1) ?? nearest) : nearest;
    if (pick === undefined) extra.push(row.index);
    else claim(row, pick.occurrence);
  }
  runs.sort((a, b) => a.occurrence.localeCompare(b.occurrence));
  extra.sort((a, b) => a - b);
  return { runs, extra };
}

/** A bill seen for less than half a year is more likely a habit (takeaways) than a bill. */
const MIN_MONTHLY_RUNS = 6;

/** Rule 2: six runs or more, in most months from the first to the last, and few months with two rows. */
function isMonthly(runs: readonly RepeatRun[], extra: number): boolean {
  if (runs.length < MIN_MONTHLY_RUNS) return false;
  const first = runs[0];
  const last = runs.at(-1);
  if (first === undefined || last === undefined) return false;
  const a = parseCalendarDate(first.occurrence);
  const b = parseCalendarDate(last.occurrence);
  const months = (b.year - a.year) * 12 + (b.month - a.month) + 1;
  return runs.length * 10 >= months * 7 && extra * 4 <= runs.length;
}

/** Rule 4. */
function amountsOf(runs: readonly RepeatRun[]): Pick<RepeatSeries, 'amountMode' | 'steps'> {
  const steps: { from: string; amount: number }[] = [];
  for (const run of runs) {
    if (steps.at(-1)?.amount !== run.amount) {
      steps.push({ from: run.occurrence, amount: run.amount });
    }
  }
  if (steps.length <= 1) return { amountMode: 'same', steps };
  const fewChanges = steps.length - 1 <= Math.max(2, Math.floor(runs.length / 6));
  // Each amount holds for three runs or more on average: a step, not noise.
  const holds = runs.length / steps.length >= 3;
  return fewChanges && holds ? { amountMode: 'steps', steps } : { amountMode: 'varies', steps };
}

/** The repeat bills of a history (see the rules above), biggest first. */
export function findRepeats(
  rows: readonly RepeatRow[],
  options: RepeatOptions = {},
): RepeatSeries[] {
  const minRows = options.minRows ?? 4;
  const slack = options.slackDays ?? 3;
  const groups = new Map<string, RepeatRow[]>();
  for (const row of rows) {
    const key = repeatKey(row.title);
    if (key === '') continue;
    const id = `${key}\u0000${row.currency}`;
    const list = groups.get(id) ?? [];
    list.push(row);
    groups.set(id, list);
  }
  const out: RepeatSeries[] = [];
  for (const [id, list] of groups) {
    if (list.length < minRows) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index);
    // Each date once: rows typed in together on one day don't pick the bill day.
    const days = [...new Set(sorted.map((r) => r.date))].map((d) => parseCalendarDate(d).day);
    const day = billDay(days, slack);
    const { runs, extra } = claimRuns(sorted, day, slack);
    out.push({
      key: id,
      title: billTitle(mostCommon(sorted.map((r) => r.title.trim()))),
      currency: sorted[0]?.currency ?? '',
      monthly: isMonthly(runs, extra.length),
      day,
      runs,
      extra,
      ...amountsOf(runs),
    });
  }
  return out.sort((a, b) => b.runs.length - a.runs.length || a.title.localeCompare(b.title));
}

/** The run after the last one: the first run the bill adds itself after the import. */
export function nextRun(series: Pick<RepeatSeries, 'runs' | 'day'>): string | null {
  const last = series.runs.at(-1);
  if (last === undefined) return null;
  const m = monthStart(last.occurrence, 1);
  return runIn(m.year, m.month, series.day);
}

/**
 * Days after its last run that a bill with no newer row counts as ended: half a year, because
 * people often stop typing a bill months before they stop using the app (the bill goes on).
 */
const ENDED_AFTER_DAYS = 183;

/**
 * The last run of a bill that stopped before the file ends (an old supplier): no run comes after
 * it. Null when the bill still runs.
 */
export function endedOn(series: Pick<RepeatSeries, 'runs'>, fileEnd: string): string | null {
  const last = series.runs.at(-1);
  if (last === undefined) return null;
  return addDays(last.occurrence, ENDED_AFTER_DAYS) < fileEnd ? last.occurrence : null;
}
