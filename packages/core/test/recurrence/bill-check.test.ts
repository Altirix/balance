import { RecurringCreatedPayload } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { billCheckRuns, RunAmountError, withRunAmount } from '../../src/bill-check';
import { spreadBill } from '../../src/bill-spread';
import { buildOccurrenceExpense } from '../../src/recurring-expense';
import type { ProjectionState } from '../../src/projection/state';
import { KIND, uid } from '../projection/builders';

const A = uid(KIND.member, 1);
const B = uid(KIND.member, 2);
const BILL = uid(KIND.entity, 100);
const CATEGORY = uid(KIND.entity, 300);

function bill(patch: Record<string, unknown> = {}) {
  return RecurringCreatedPayload.parse({
    title: 'Electricity',
    amount: 6000,
    currency: 'GBP',
    payer_member_id: A,
    preset_id: null,
    split: {
      method: 'weight',
      inputs: {
        participants: [
          { member_id: A, thousandths: 2000 },
          { member_id: B, thousandths: 3000 },
        ],
      },
    },
    category_id: CATEGORY,
    frequency: 'monthly',
    anchor_date: '2024-07-27',
    day_of_month: 27,
    end_date: null,
    pro_rata: false,
    varies: true,
    ...patch,
  });
}

/** A group with one run of the bill on each date, made the way the worker makes them. */
function group(dates: readonly string[], b = bill()) {
  const expenses = Object.fromEntries(
    dates.map((date, i) => {
      const { payload } = buildOccurrenceExpense({
        billId: BILL,
        bill: b,
        occurrenceDate: date,
        baseCurrency: 'GBP',
        roster: { activeMemberIds: [A, B] },
      });
      const id = uid(KIND.entity, 1 + i);
      return [id, { id, version: 1, deleted: false, data: payload }];
    }),
  );
  return {
    expenses,
    recurring: { [BILL]: { id: BILL, version: 1, data: b } },
  } as unknown as ProjectionState;
}

const DATES = ['2024-07-27', '2024-08-27', '2024-09-27', '2024-10-27'];

describe('the days each run pays for (17 Dec, Check the bill)', () => {
  it('keeps the runs own periods when the bill ends inside the run it is put on', () => {
    const state = group(DATES);
    const runs = billCheckRuns(state, uid(KIND.entity, 4), '2024-11-20');
    expect(runs.map((r) => [r.date, r.start, r.end])).toEqual([
      ['2024-07-27', '2024-07-27', '2024-08-26'],
      ['2024-08-27', '2024-08-27', '2024-09-26'],
      ['2024-09-27', '2024-09-27', '2024-10-26'],
      ['2024-10-27', '2024-10-27', '2024-11-26'],
    ]);
  });

  it('moves every run one back when the bill is for the month before the run (billed behind)', () => {
    const state = group(DATES, bill({ varies: false }));
    // The bill of 27 Oct is for 27 Sep to 26 Oct.
    const runs = billCheckRuns(state, uid(KIND.entity, 4), '2024-10-26');
    expect(runs.map((r) => [r.date, r.start, r.end])).toEqual([
      ['2024-08-27', '2024-07-27', '2024-08-26'],
      ['2024-09-27', '2024-08-27', '2024-09-26'],
      ['2024-10-27', '2024-09-27', '2024-10-26'],
    ]);
    // A credit for 16 Aug to 22 Sep lands on the runs of 27 Aug and 27 Sep, by days.
    const spread = spreadBill(
      [{ kind: 'credit', amount: 1234, from: '2024-08-16', to: '2024-09-22' }],
      runs,
    );
    expect(spread.changes.map((c) => [c.id, c.after - c.before])).toEqual([
      [uid(KIND.entity, 2), -357],
      [uid(KIND.entity, 3), -877],
    ]);
  });

  it('gives nothing for an expense that is not a run of a bill', () => {
    expect(billCheckRuns(group(DATES), uid(KIND.entity, 99), null)).toEqual([]);
  });
});

describe('a run with the amount the bill says', () => {
  const run = (b = bill()) => group(['2024-08-27'], b).expenses[uid(KIND.entity, 1)]?.data;

  it('keeps who paid and the split, and drops the estimate mark', () => {
    const before = run();
    expect(before?.estimate).toBe(true);
    const after = withRunAmount(before!, 8050, 'GBP');
    expect(after.amount).toBe(8050);
    expect(after.estimate).toBeUndefined();
    expect(after.payers).toEqual([{ member_id: A, amount: 8050, base_amount: 8050 }]);
    expect(after.shares.map((s) => s.amount).sort()).toEqual([3220, 4830]);
  });

  it('scales an exact split by the largest remainder rule', () => {
    const exact = bill({
      varies: false,
      split: {
        method: 'exact',
        inputs: {
          participants: [
            { member_id: A, amount: 2000 },
            { member_id: B, amount: 4000 },
          ],
        },
      },
    });
    const after = withRunAmount(run(exact)!, 1001, 'GBP');
    expect(after.split).toEqual({
      method: 'exact',
      inputs: {
        participants: [
          { member_id: A, amount: 334 },
          { member_id: B, amount: 667 },
        ],
      },
    });
  });

  it('refuses a run in another currency', () => {
    expect(() => withRunAmount(run()!, 100, 'EUR')).toThrow(RunAmountError);
  });
});
