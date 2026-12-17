import { ExpenseCreatedPayload } from '@balance/schema';
import type { BillRun } from './bill-spread';
import { addDays } from './calendar';
import { allocate } from './money';
import type { ProjectionState } from './projection/state';
import { splitMemberIds, validateExpenseInvariants } from './projection/invariants';
import { nextOccurrence } from './recurrence';
import { computeShares } from './split';

/*
 * Putting a supplier's bill on a recurring bill (17 Dec, "Check the bill").
 *
 * Which days a run pays for. A run's own period runs from its date to the day before the next
 * run. Suppliers bill either ahead (broadband: the bill of the 12th is for the 26th on) or
 * behind (energy: the bill of the 27th is for the month that ended on the 26th). The bill is put
 * on one run, the one it was opened from: that run pays for the run period that holds the bill's
 * last day, and every other run moves the same number of runs along. So an energy bill put on
 * the 27 Feb run makes each run pay for the month before it, and a broadband bill put on the
 * run it is for leaves the periods as they are.
 */

/** A run of a recurring bill as the check screen shows it. */
export interface BillCheckRun extends BillRun {
  readonly date: string;
  /** Version of the run's expense: the edit is made from it. */
  readonly version: number;
}

/** Runs of a bill that are not deleted, by date. */
function runsOf(state: ProjectionState, billId: string) {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted && e.data.recurring_bill_id === billId && e.data.occurrence_date)
    .sort((a, b) => (a.data.occurrence_date ?? '').localeCompare(b.data.occurrence_date ?? ''));
}

/**
 * The runs of the bill that `anchorId` is a run of, each with the days it pays for (see the rule
 * above). `billEnd` is the last day of the supplier bill's period, or null when it has none: the
 * runs then keep their own periods. Runs that move past either end get no period and are left out.
 */
export function billCheckRuns(
  state: ProjectionState,
  anchorId: string,
  billEnd: string | null,
): BillCheckRun[] {
  const anchor = state.expenses[anchorId];
  const billId = anchor?.data.recurring_bill_id;
  if (anchor === undefined || billId === null || billId === undefined) return [];
  const runs = runsOf(state, billId);
  const bill = state.recurring[billId]?.data;
  const periods = runs.map((run, i) => {
    const start = run.data.occurrence_date as string;
    const next =
      runs[i + 1]?.data.occurrence_date ??
      (bill === undefined ? null : nextOccurrence(bill, start)) ??
      addDays(start, 31);
    return { start, end: addDays(next, -1) };
  });
  const at = runs.findIndex((r) => r.id === anchorId);
  const holding =
    billEnd === null ? -1 : periods.findIndex((p) => p.start <= billEnd && billEnd <= p.end);
  const shift = holding < 0 ? 0 : at - holding;
  return runs.flatMap((run, i) => {
    const period = periods[i - shift];
    if (period === undefined) return [];
    return [
      {
        id: run.id,
        date: run.data.occurrence_date as string,
        version: run.version,
        start: period.start,
        end: period.end,
        amount: run.data.amount,
        estimate: run.data.estimate === true,
      },
    ];
  });
}

/** Thrown by `withRunAmount` for a run it cannot change. */
export class RunAmountError extends Error {
  constructor(readonly code: 'item_split' | 'other_currency' | 'invalid') {
    super(code);
    this.name = 'RunAmountError';
  }
}

/**
 * The run's expense with a new amount, as the bill says. Who paid and the split stay: payers
 * and an exact split are scaled to the new amount by the largest remainder rule, other splits
 * are worked out again. The estimate mark goes, as the real bill is in. Only runs in the group's
 * currency with a split other than items; else throws `RunAmountError`.
 */
export function withRunAmount(
  expense: ExpenseCreatedPayload,
  amount: number,
  baseCurrency: string,
): ExpenseCreatedPayload {
  if (expense.currency !== baseCurrency) throw new RunAmountError('other_currency');
  if (expense.split.method === 'item') throw new RunAmountError('item_split');
  const scale = <T extends { member_id: string; amount: number }>(rows: readonly T[]) => {
    const parts = allocate(
      amount,
      rows.map((r) => r.member_id),
      rows.map((r) => Math.abs(r.amount)),
    );
    return rows.map((r, i) => ({ ...r, amount: parts[i] ?? 0 }));
  };
  const split =
    expense.split.method === 'exact'
      ? {
          method: 'exact' as const,
          inputs: { participants: scale(expense.split.inputs.participants) },
        }
      : expense.split;
  const shares = computeShares(amount, split, { memberIds: splitMemberIds(split) });
  const rest: Partial<ExpenseCreatedPayload> = { ...expense };
  delete rest.estimate;
  const parsed = ExpenseCreatedPayload.safeParse({
    ...rest,
    amount,
    base_amount: amount,
    payers: scale(expense.payers).map((p) => ({ ...p, base_amount: p.amount })),
    split,
    shares: shares.map((s) => ({
      member_id: s.member_id,
      amount: s.amount,
      base_amount: s.amount,
    })),
  });
  if (!parsed.success) throw new RunAmountError('invalid');
  if (validateExpenseInvariants(parsed.data, { baseCurrency }).length > 0) {
    throw new RunAmountError('invalid');
  }
  return parsed.data;
}
