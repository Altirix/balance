import { dayNumber, parseCalendarDate } from './calendar';
import { allocate } from './money';

/*
 * Spreading a supplier's bill over the runs of a recurring bill (16 Dec, the bill reader).
 *
 * A bill is a list of lines. Each line is a charge or a credit of an amount over a date range
 * (or on one day). Suppliers bill periods that do not match the runs: a six-monthly water bill
 * covers six monthly Direct Debit runs, a rebill reverses eight months and charges the span again
 * in two long lines, a credit reverses charges from a year ago. One rule covers all of them:
 *
 *   1. Each line is spread over the days it covers, and each run gets the share of the days that
 *      fall in its period. Shares are whole pence by the largest remainder method, so the shares
 *      of a line add up to the line. Days of a line that no run covers stay with the bill as
 *      `outside` (a period before the first run, or after the last).
 *   2. A line with one day goes whole to the run whose period holds that day.
 *   3. Per run, the shares of all lines add up to the run's net change from this bill.
 *   4. A run that still counts an estimate takes the net change as its real amount (the first
 *      real bill replaces the estimate). Any other run adds it to its amount (a later rebill or
 *      credit corrects what is there). A run with no share is left out: nothing changes.
 *
 * Pure. Amounts are minor units; charges are positive, credits negative in the result.
 */

/** One line of a supplier's bill. */
export interface BillLine {
  readonly kind: 'charge' | 'credit';
  /** Minor units, positive. A credit lowers the runs it covers. */
  readonly amount: number;
  /** First day the line covers, `YYYY-MM-DD`. */
  readonly from: string;
  /** Last day the line covers, inclusive. The same as `from` for a one day line. */
  readonly to: string;
}

/** One run of the recurring bill, with the period it pays for. */
export interface BillRun {
  readonly id: string;
  /** First day of the run's period, `YYYY-MM-DD`. */
  readonly start: string;
  /** Last day of the run's period, inclusive. */
  readonly end: string;
  /** What the run counts now, minor units. */
  readonly amount: number;
  /** True while the run counts an estimate: the bill replaces it. */
  readonly estimate: boolean;
}

/** What one bill does to one run. */
export interface RunChange {
  readonly id: string;
  readonly before: number;
  readonly after: number;
  /** The run's share of each line that touches it, by line index. Sums to the net change. */
  readonly shares: readonly { readonly line: number; readonly amount: number }[];
  /** True when the bill replaced an estimate. */
  readonly replacesEstimate: boolean;
}

export interface BillSpread {
  /** The runs the bill touches, in the order given. */
  readonly changes: readonly RunChange[];
  /** Per line, the part (signed) that falls on days no run covers. */
  readonly outside: readonly number[];
}

const OUTSIDE = '\u0000outside';

function day(text: string): number {
  return dayNumber(parseCalendarDate(text));
}

/** Days `[from, to]` and `[start, end]` have in common (all inclusive). */
function overlap(from: number, to: number, start: number, end: number): number {
  return Math.max(0, Math.min(to, end) - Math.max(from, start) + 1);
}

/** Spreads the lines of one bill over the runs (see the rules above). */
export function spreadBill(lines: readonly BillLine[], runs: readonly BillRun[]): BillSpread {
  const periods = runs.map((run) => ({ run, start: day(run.start), end: day(run.end) }));
  const shares = new Map<string, { line: number; amount: number }[]>();
  const outside: number[] = [];
  lines.forEach((line, index) => {
    const from = day(line.from);
    const to = Math.max(from, day(line.to));
    const signed = line.kind === 'credit' ? -line.amount : line.amount;
    const ids: string[] = [];
    const weights: number[] = [];
    let covered = 0;
    for (const { run, start, end } of periods) {
      const days = overlap(from, to, start, end);
      if (days === 0) continue;
      ids.push(run.id);
      weights.push(days);
      covered += days;
    }
    const uncovered = to - from + 1 - covered;
    if (uncovered > 0) {
      ids.push(OUTSIDE);
      weights.push(uncovered);
    }
    const parts = allocate(signed, ids, weights);
    let rest = 0;
    ids.forEach((id, i) => {
      const amount = parts[i] ?? 0;
      if (id === OUTSIDE) {
        rest = amount;
        return;
      }
      const list = shares.get(id) ?? [];
      list.push({ line: index, amount });
      shares.set(id, list);
    });
    outside.push(rest);
  });
  const changes: RunChange[] = [];
  for (const run of runs) {
    const list = shares.get(run.id);
    if (list === undefined) continue;
    const net = list.reduce((sum, s) => sum + s.amount, 0);
    changes.push({
      id: run.id,
      before: run.amount,
      after: run.estimate ? net : run.amount + net,
      shares: list,
      replacesEstimate: run.estimate,
    });
  }
  return { changes, outside };
}
