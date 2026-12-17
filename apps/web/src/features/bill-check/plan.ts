import {
  billCheckRuns,
  RunAmountError,
  spreadBill,
  withRunAmount,
  type BillCheckRun,
  type BillLine,
  type ProjectionState,
} from '@balance/core';
import type { ExpenseCreatedPayload } from '@balance/schema';

/*
 * What a supplier's bill does to the runs of a recurring bill (17 Dec, Check the bill): the lines
 * as read (or fixed by hand) are spread over the runs by days (`spreadBill`), and each run that
 * changes gets its new expense. A run the bill brings to nothing is deleted, as an expense cannot
 * be 0. Pure: the screen shows the plan, `saveBillCheck` makes the edits.
 */

/** A line of the bill on the check screen. */
export interface CheckLine extends BillLine {
  readonly label: string;
}

export type RunProblem = 'item_split' | 'other_currency' | 'invalid';

export interface RunPlan {
  readonly run: BillCheckRun;
  readonly after: number;
  /** True when the bill replaces the run's estimate. */
  readonly replacesEstimate: boolean;
  /** The new expense; null when the run is deleted or cannot change. */
  readonly payload: ExpenseCreatedPayload | null;
  /** Why the run cannot change, or null. */
  readonly problem: RunProblem | null;
}

export interface CheckPlan {
  readonly runs: readonly RunPlan[];
  /** Part of the lines (signed) on days no run pays for. */
  readonly outside: number;
  /** Charges less credits. */
  readonly net: number;
  readonly charges: number;
}

/** Charges less credits, and the charges alone. */
export function lineSums(lines: readonly BillLine[]): { net: number; charges: number } {
  let net = 0;
  let charges = 0;
  for (const line of lines) {
    if (line.kind === 'charge') charges += line.amount;
    net += line.kind === 'charge' ? line.amount : -line.amount;
  }
  return { net, charges };
}

/** True when the lines make the bill's total, as the reader checked it (net or charges alone). */
export function addsUp(lines: readonly BillLine[], total: number | null): boolean {
  if (total === null) return false;
  const { net, charges } = lineSums(lines);
  return net === total || charges === total;
}

/** The last day the bill covers: the end of its period, else of its latest line. */
export function billEnd(period: { to: string } | null, lines: readonly BillLine[]): string | null {
  if (period !== null) return period.to;
  return lines.reduce<string | null>((end, l) => (end === null || l.to > end ? l.to : end), null);
}

export function planBillCheck(input: {
  state: ProjectionState;
  runId: string;
  lines: readonly CheckLine[];
  period: { from: string; to: string } | null;
  baseCurrency: string;
}): CheckPlan {
  const runs = billCheckRuns(input.state, input.runId, billEnd(input.period, input.lines));
  const spread = spreadBill(input.lines, runs);
  const byId = new Map(runs.map((r) => [r.id, r]));
  const planned = spread.changes.flatMap((change): RunPlan[] => {
    const run = byId.get(change.id);
    const data = input.state.expenses[change.id]?.data;
    if (run === undefined || data === undefined) return [];
    if (change.after === change.before && !change.replacesEstimate) return [];
    const base = { run, after: change.after, replacesEstimate: change.replacesEstimate };
    if (change.after === 0) return [{ ...base, payload: null, problem: null }];
    try {
      const payload = withRunAmount(data, change.after, input.baseCurrency);
      return [{ ...base, payload, problem: null }];
    } catch (error) {
      if (!(error instanceof RunAmountError)) throw error;
      return [{ ...base, payload: null, problem: error.code }];
    }
  });
  return {
    runs: planned,
    outside: spread.outside.reduce((sum, part) => sum + part, 0),
    ...lineSums(input.lines),
  };
}

/** The runs Save changes: every run with a new expense or deleted, none with a problem. */
export function savedRuns(plan: CheckPlan): RunPlan[] {
  return plan.runs.filter((r) => r.problem === null);
}
