import { z } from 'zod';
import { MAX_TITLE_LENGTH } from '../limits';
import { CategoryId, MemberId, PresetId, RecurringBillId } from '../ids';
import {
  CurrencyCode,
  IsoDate,
  ExpenseItems,
  MinorAmount,
  Note,
  Payer,
  Rate,
  RateSource,
  Share,
  Split,
  label,
  uniqueMemberList,
} from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Full expense state, carried by `expense.created` and `expense.updated`.
 * Amount is a non-zero integer. A negative amount is a refund (04 Algorithms section 2.6).
 * Sum rules I04, I05, I14 are checked in core.
 * Checks (structural cross-field): every payer and share amount has the sign of the expense
 * amount or is 0 (no mixed signs); `recurring_bill_id` and `occurrence_date` go together.
 */
export const ExpenseStatePayload = z
  .strictObject({
    title: label(MAX_TITLE_LENGTH),
    expense_date: IsoDate,
    category_id: CategoryId,
    amount: MinorAmount.refine((n) => n !== 0, 'Expense amount must not be 0'),
    currency: CurrencyCode,
    rate: Rate,
    rate_source: RateSource,
    /**
     * Published date of the provider rate used (04 Algorithms section 4.1): the expense date, or
     * the latest earlier published day (D12). Optional: absent for a manual rate and in events
     * from before M3-04.
     */
    rate_date: IsoDate.optional(),
    base_amount: MinorAmount,
    payers: uniqueMemberList(Payer).min(1),
    split: Split,
    shares: uniqueMemberList(Share).min(1),
    items: ExpenseItems,
    preset_id: PresetId.nullable(),
    recurring_bill_id: RecurringBillId.nullable(),
    occurrence_date: IsoDate.nullable(),
    note: Note,
  })
  .refine(
    (e) =>
      [...e.payers, ...e.shares].every(
        (line) => line.amount === 0 || line.amount > 0 === e.amount > 0,
      ),
    {
      message: 'Payer and share amounts must have the sign of the expense amount',
      path: ['shares'],
    },
  )
  .refine((e) => (e.recurring_bill_id === null) === (e.occurrence_date === null), {
    message: 'recurring_bill_id and occurrence_date go together',
    path: ['occurrence_date'],
  });

/** Payload of `expense.created`. */
export const ExpenseCreatedPayload = ExpenseStatePayload;
/** `expense.created` payload type. */
export type ExpenseCreatedPayload = z.infer<typeof ExpenseCreatedPayload>;

/** Payload of `expense.updated`: same fields as `expense.created`. */
export const ExpenseUpdatedPayload = ExpenseStatePayload;
/** `expense.updated` payload type. */
export type ExpenseUpdatedPayload = z.infer<typeof ExpenseUpdatedPayload>;

/** Base amount for one payer or share line after a rate is confirmed. */
export const BaseAmountLine = z.strictObject({
  member_id: MemberId,
  base_amount: MinorAmount,
});

/**
 * Payload of `expense.rate_confirmed` (D13): final rate and new base amounts. `rate_date` is the
 * published date of the final rate; optional, so events from before M3-04 stay valid.
 */
export const ExpenseRateConfirmedPayload = z.strictObject({
  rate: Rate,
  rate_date: IsoDate.optional(),
  base_amount: MinorAmount,
  payers: uniqueMemberList(BaseAmountLine).min(1),
  shares: uniqueMemberList(BaseAmountLine).min(1),
});
/** `expense.rate_confirmed` payload type. */
export type ExpenseRateConfirmedPayload = z.infer<typeof ExpenseRateConfirmedPayload>;

const entity = z.literal('expense');

/** Event bodies for the expense entity. */
export const expenseEventBodies = [
  eventBody('expense.created', entity, ExpenseCreatedPayload),
  eventBody('expense.updated', entity, ExpenseUpdatedPayload),
  eventBody('expense.rate_confirmed', entity, ExpenseRateConfirmedPayload),
  eventBody('expense.deleted', entity, EmptyPayload),
  eventBody('expense.restored', entity, EmptyPayload),
] as const;
