import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  countedState,
  planRefund,
  planRollback,
  summarize,
} from '../../src/index';
import { body, expensePayload, flatGroup, KIND, uid } from '../projection/builders';

const TRIP = uid(KIND.entity, 951);
const REFUND = uid(KIND.entity, 952);

/** Ana paid 30.00 for a trip on 24 Dec, shared equally with Ben. */
function groupWithTrip() {
  const { log, ana, ben } = flatGroup();
  const trip = expensePayload(
    3000,
    ana,
    [
      [ana, 1500],
      [ben, 1500],
    ],
    { expense_date: '2026-12-24' },
  );
  const created = log.add(TRIP, body('expense.created', trip));
  const benOwes = (today: string) => computeBalances(countedState(log.state, today)).get(ben);
  return { log, trip, created, benOwes };
}

describe('an expense dated after today', () => {
  it('leaves balances alone until its date', () => {
    const { benOwes } = groupWithTrip();

    expect(benOwes('2026-12-23')).toBe(0);
    expect(benOwes('2026-12-24')).toBe(-1500);
  });

  it('is not spending until its date', () => {
    const { log } = groupWithTrip();

    expect(summarize(countedState(log.state, '2026-12-23')).total).toBe(0);
    expect(summarize(countedState(log.state, '2026-12-24')).total).toBe(3000);
  });

  it('keeps its refund waiting too, so a refund never counts alone', () => {
    const { log, benOwes } = groupWithTrip();
    const refund = planRefund(log.state, TRIP, { amount: 3000, date: '2026-12-20', note: null });
    log.add(REFUND, body('expense.created', refund));

    expect(benOwes('2026-12-20')).toBe(0);
    expect(benOwes('2026-12-24')).toBe(0);
  });

  it('has no balance effect when its edit is undone before its date', () => {
    const { log, trip, created } = groupWithTrip();
    log.add(TRIP, body('expense.updated', { ...trip, title: 'Train' }));
    const target = { id: created.id, entity_type: 'expense', entity_id: TRIP } as const;

    const { preview } = planRollback(log.state, target, { today: '2026-12-20' });

    expect([...preview.balanceEffect]).toEqual([]);
  });
});
