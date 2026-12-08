import { describe, expect, it } from 'vitest';
import { ExpenseCreatedPayload, ExpenseUpdatedPayload, newId } from '../src/index';
import { expenseState, ids, refundState } from './fixtures';

/*
 * The optional link of a refund to the expense it gives money back for (I29, D39). Events from
 * before the link existed have no `refund_of` and parse as before; a linked refund is negative
 * and never names a recurring bill.
 */

describe('refund_of on an expense state', () => {
  it('leaves old events as they are: no link on an expense or a refund entered on its own', () => {
    for (const payload of [expenseState, refundState]) {
      const parsed = ExpenseCreatedPayload.parse(payload);
      expect('refund_of' in parsed).toBe(false);
    }
  });

  it('keeps the link of a negative expense on create and on update', () => {
    const linked = { ...refundState, refund_of: ids.expense };
    expect(ExpenseCreatedPayload.parse(linked).refund_of).toBe(ids.expense);
    expect(ExpenseUpdatedPayload.parse(linked).refund_of).toBe(ids.expense);
  });

  it('refuses a link on a positive expense', () => {
    const result = ExpenseCreatedPayload.safeParse({ ...expenseState, refund_of: ids.expense });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['refund_of']);
  });

  it('refuses a link on a recurring run', () => {
    const run = { ...refundState, recurring_bill_id: ids.recurring, occurrence_date: '2026-01-05' };
    expect(ExpenseCreatedPayload.safeParse(run).success).toBe(true);
    expect(ExpenseCreatedPayload.safeParse({ ...run, refund_of: ids.expense }).success).toBe(false);
  });

  it.each([
    ['not an ID', 'expense-1'],
    ['an upper case ID', newId().toUpperCase()],
    ['null', null],
    ['a number', 7],
  ])('refuses a link that is %s', (_label, value) => {
    expect(ExpenseCreatedPayload.safeParse({ ...refundState, refund_of: value }).success).toBe(
      false,
    );
  });
});
