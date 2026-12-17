import { describe, expect, it } from 'vitest';
import type { ClientEvent, RecurringCreatedPayload } from '@balance/schema';
import { planSettleUpImport, type ImportPlan } from '../../src/index';
import { fileNets, importSettleUp, parseSettleUp, settleUpOptions } from './settleup-helpers';

const HEAD = 'Who paid,Amount,Currency,For whom,Purpose,Category,Date & time';

/** A made-up house: rent each month with one rise, power that changes, and odd takeaways. */
function houseFile() {
  const lines = [HEAD];
  for (let i = 0; i < 12; i += 1) {
    const month = String((i % 12) + 1).padStart(2, '0');
    const rent = i < 8 ? '900.00' : '950.00';
    lines.push(`Ana,${rent},GBP,Ana;Ben;Cy,Rent ${month},🏠,2025-${month}-16`);
    lines.push(`Ben,${String(40 + ((i * 7) % 30))}.50,GBP,Ana;Ben;Cy,Power,💡,2025-${month}-27`);
  }
  // A second rent row in December: a copy, it stays an expense.
  lines.push('Ana,950.00,GBP,Ana;Ben;Cy,Rent,🏠,2025-12-18');
  for (const d of ['2025-01-03', '2025-04-20', '2025-04-28', '2025-09-11']) {
    lines.push(`Cy,25.00,GBP,Ana;Ben;Cy,Pizza,🍕,${d}`);
  }
  return parseSettleUp(lines.join('\n'));
}

const bills = (plan: ImportPlan) =>
  plan.events.flatMap((e) =>
    e.type === 'recurring.created' ? [{ id: e.entity_id, payload: e.payload }] : [],
  );

const runsOf = (plan: ImportPlan, billId: string) =>
  plan.events.flatMap((e: ClientEvent) =>
    e.type === 'expense.created' && e.payload.recurring_bill_id === billId
      ? [e.payload.occurrence_date]
      : [],
  );

describe('repeat bills in an import', () => {
  it('makes each monthly name a bill whose runs are its rows, and keeps balances exact', () => {
    const file = houseFile();
    const plan = planSettleUpImport(file, settleUpOptions(file));
    expect(plan.ready).toBe(true);
    expect(plan.repeats.map((r) => [r.title, r.keep, r.mode])).toEqual([
      ['Power', true, 'varies'],
      ['Rent', true, 'steps'],
      ['Pizza', false, 'same'],
    ]);
    expect(plan.counts).toMatchObject({ recurringBills: 2, runs: 24, expenses: 29 });

    const [power, rent] = bills(plan);
    const rentBill = rent?.payload as RecurringCreatedPayload;
    expect(rentBill).toMatchObject({
      title: 'Rent',
      frequency: 'monthly',
      anchor_date: '2025-01-16',
      day_of_month: 16,
      amount: 90000,
      end_date: null,
    });
    expect(rentBill.steps?.map((s) => [s.from, s.amount])).toEqual([['2025-09-16', 95000]]);
    expect(power?.payload).toMatchObject({ varies: true, day_of_month: 27, amount: 5750 });
    expect(runsOf(plan, rent?.id ?? '')).toHaveLength(12);

    // Bills come right after the members, before any run.
    const types = plan.events.map((e) => e.type);
    expect(types.indexOf('recurring.created')).toBeLessThan(types.indexOf('expense.created'));

    const state = importSettleUp(plan, fileNets(file));
    expect(Object.keys(state.recurring)).toHaveLength(2);
    expect(state.batches[plan.batchId]?.entities).toHaveLength(plan.counts.events - 1);
  });

  it('follows the choices: a bill switched off stays expenses, a kind can change', () => {
    const file = houseFile();
    const found = planSettleUpImport(file, settleUpOptions(file)).repeats;
    const key = (title: string) => found.find((r) => r.title === title)?.key ?? '';
    const plan = planSettleUpImport(
      file,
      settleUpOptions(file, {
        repeats: [
          { key: key('Power'), keep: false },
          { key: key('Rent'), keep: true, amountMode: 'same' },
          { key: key('Pizza'), keep: true },
        ],
      }),
    );
    expect(plan.ready).toBe(true);
    expect(plan.counts).toMatchObject({ recurringBills: 2, runs: 16 });
    const [rent, pizza] = bills(plan);
    expect(rent?.payload).toMatchObject({ title: 'Rent', amount: 95000 });
    expect(rent?.payload.steps).toBeUndefined();
    expect(pizza?.payload.title).toBe('Pizza');
    importSettleUp(plan, fileNets(file));
  });

  it('ends a bill whose rows stop long before the file does, and says when the next run is', () => {
    const lines = [HEAD];
    for (let m = 1; m <= 6; m += 1) {
      lines.push(`Ana,30.00,GBP,Ana;Ben,Internet,📶,2025-0${String(m)}-21`);
    }
    lines.push('Ben,10.00,GBP,Ana;Ben,Snacks,🍿,2026-01-15');
    const file = parseSettleUp(lines.join('\n'));
    const plan = planSettleUpImport(file, settleUpOptions(file));
    expect(plan.repeats[0]).toMatchObject({ endDate: '2025-06-21', nextRun: null });
    expect(bills(plan)[0]?.payload.end_date).toBe('2025-06-21');
  });
});
