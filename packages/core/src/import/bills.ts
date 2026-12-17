import {
  MAX_RECURRING_STEPS,
  type ExpenseCreatedPayload,
  type MemberId,
  type RecurringCreatedPayload,
} from '@balance/schema';
import { endedOn, findRepeats, nextRun, type RepeatRow, type RepeatSeries } from './repeats';

/**
 * Repeat bills of an import (17 Dec, "Repeat bills" step): rows of one name that come back once
 * a month become a recurring bill, and the rows become its runs, each with its own amount and
 * split. The bill itself only shapes the runs after the import.
 */

/** Amount kinds a repeat bill can have. */
export type RepeatAmountMode = RepeatSeries['amountMode'];

/** What the member chose for one series of the "Repeat bills" step. */
export interface RepeatChoice {
  /** `RepeatSeries.key`. */
  readonly key: string;
  readonly keep: boolean;
  /** Amount kind; the one found in the rows when left out. */
  readonly amountMode?: RepeatAmountMode;
}

/** One series of the file and what the import does with it. */
export interface PlannedRepeat extends RepeatSeries {
  /** True when the series becomes a recurring bill. Monthly series are kept unless switched off. */
  readonly keep: boolean;
  /** Amount kind of the bill: the member's choice or the one found. */
  readonly mode: RepeatAmountMode;
  /** Last run when the bill stopped before the file ends, else null. */
  readonly endDate: string | null;
  /** First run the bill adds after the import; null when it ended. */
  readonly nextRun: string | null;
  /** Average of the last three runs: the estimate of a varying bill. */
  readonly estimate: number;
}

/** The run that a built row stands for. */
export interface RunLink {
  readonly billId: string;
  readonly occurrence: string;
}

/** Each series of the expense rows, with the member's choices applied. */
export function planRepeats(
  rows: readonly RepeatRow[],
  choices: readonly RepeatChoice[] | undefined,
  fileEnd: string,
): PlannedRepeat[] {
  const byKey = new Map((choices ?? []).map((c) => [c.key, c]));
  return findRepeats(rows).map((s) => {
    const choice = byKey.get(s.key);
    const endDate = endedOn(s, fileEnd);
    const recent = s.runs.slice(-3);
    return {
      ...s,
      keep: choice?.keep ?? s.monthly,
      mode: choice?.amountMode ?? s.amountMode,
      endDate,
      nextRun: endDate === null ? nextRun(s) : null,
      estimate: Math.round(
        recent.reduce((sum, r) => sum + r.amount, 0) / Math.max(1, recent.length),
      ),
    };
  });
}

/** The payer of a run: the member who paid the most (the first on a tie). */
function mainPayer(p: ExpenseCreatedPayload): MemberId {
  let best = p.payers[0];
  for (const l of p.payers) if (best === undefined || l.amount > best.amount) best = l;
  return best?.member_id ?? ('' as MemberId);
}

/** Amount, payer and split of a run, as the bill keeps them. */
function termsOf(p: ExpenseCreatedPayload) {
  return { amount: p.amount, payer_member_id: mainPayer(p), preset_id: null, split: p.split };
}

const sameTerms = (a: ReturnType<typeof termsOf>, b: ReturnType<typeof termsOf>) =>
  a.amount === b.amount &&
  a.payer_member_id === b.payer_member_id &&
  JSON.stringify(a.split) === JSON.stringify(b.split);

/**
 * The `recurring.created` payload of a kept series from its runs' expense payloads, in run order.
 * Steps: the first run's terms hold from the first run, and each change of amount, payer or split
 * starts a step. Same and Varies: the last run's terms hold for every run after the import.
 */
export function billPayload(
  series: PlannedRepeat,
  runs: readonly { readonly occurrence: string; readonly payload: ExpenseCreatedPayload }[],
): RecurringCreatedPayload | null {
  const first = runs[0];
  const last = runs.at(-1);
  if (first === undefined || last === undefined) return null;
  const common = {
    title: series.title,
    currency: last.payload.currency,
    category_id: last.payload.category_id,
    frequency: 'monthly' as const,
    anchor_date: first.occurrence,
    day_of_month: series.day,
    end_date: series.endDate,
    pro_rata: false,
  };
  if (series.mode === 'steps') {
    const own = termsOf(first.payload);
    const steps: RecurringCreatedPayload['steps'] & object = [];
    let current = own;
    for (const run of runs.slice(1)) {
      const t = termsOf(run.payload);
      if (sameTerms(t, current)) continue;
      steps.push({ from: run.occurrence, ...t });
      current = t;
    }
    if (steps.length <= MAX_RECURRING_STEPS) return { ...common, ...own, steps };
  }
  const own = termsOf(last.payload);
  return series.mode === 'varies' ? { ...common, ...own, varies: true } : { ...common, ...own };
}
