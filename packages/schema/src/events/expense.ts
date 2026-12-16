import { z } from 'zod/mini';
import { MAX_ITEM_ASSIGNMENTS_PER_EVENT, MAX_TITLE_LENGTH } from '../limits';
import { CategoryId, ExpenseId, ItemId, MemberId, PresetId, RecurringBillId } from '../ids';
import {
  CurrencyCode,
  IsoDate,
  ExpenseItems,
  MAX_WEIGHT_THOUSANDTHS,
  MinorAmount,
  Note,
  Payer,
  Rate,
  RateSource,
  Share,
  Split,
  label,
  uniqueBy,
  uniqueMemberList,
} from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Full expense state, carried by `expense.created` and `expense.updated`.
 * Amount is a non-zero integer. A negative amount is a refund (04 Algorithms section 2.6).
 * Sum rules I04, I05, I14 are checked in core.
 * `refund_of` (optional) links a refund to the expense it gives money back for (I29, D39). Absent
 * on every event from before the link existed and on a refund entered on its own, so
 * `schema_version` is unchanged. Rules that need the group state are checked in core.
 * Checks (structural cross-field): every payer and share amount has the sign of the expense
 * amount or is 0 (no mixed signs); `recurring_bill_id` and `occurrence_date` go together; an
 * expense with `refund_of` has a negative amount and no recurring bill.
 */
export const ExpenseCreatedPayload = z
  .strictObject({
    title: label(MAX_TITLE_LENGTH),
    expense_date: IsoDate,
    category_id: CategoryId,
    amount: MinorAmount.check(z.refine((n) => n !== 0, 'Expense amount must not be 0')),
    currency: CurrencyCode,
    rate: Rate,
    rate_source: RateSource,
    /**
     * Published date of the provider rate used (04 Algorithms section 4.1): the expense date, or
     * the latest earlier published day (D12). Optional: absent for a manual rate and in events
     * from before rate dates existed.
     */
    rate_date: z.optional(IsoDate),
    base_amount: MinorAmount,
    payers: uniqueMemberList(Payer).check(z.minLength(1)),
    split: Split,
    shares: uniqueMemberList(Share).check(z.minLength(1)),
    items: ExpenseItems,
    preset_id: z.nullable(PresetId),
    recurring_bill_id: z.nullable(RecurringBillId),
    occurrence_date: z.nullable(IsoDate),
    note: Note,
    refund_of: z.optional(ExpenseId),
    /**
     * A run of a bill whose amount varies, posted with an estimate (16 Dec "Varies"). It counts
     * like any expense. Saving the expense again without it marks the real bill as put in.
     */
    estimate: z.optional(z.literal(true)),
  })
  .check(
    z.refine(
      (e) =>
        [...e.payers, ...e.shares].every(
          (line) => line.amount === 0 || line.amount > 0 === e.amount > 0,
        ),
      {
        message: 'Payer and share amounts must have the sign of the expense amount',
        path: ['shares'],
      },
    ),
    z.refine((e) => (e.recurring_bill_id === null) === (e.occurrence_date === null), {
      message: 'recurring_bill_id and occurrence_date go together',
      path: ['occurrence_date'],
    }),
    z.refine((e) => e.refund_of === undefined || (e.amount < 0 && e.recurring_bill_id === null), {
      message: 'A linked refund has a negative amount and no recurring bill',
      path: ['refund_of'],
    }),
    z.refine((e) => e.estimate === undefined || e.recurring_bill_id !== null, {
      message: 'Only a run of a recurring bill is an estimate',
      path: ['estimate'],
    }),
  );
export type ExpenseCreatedPayload = z.infer<typeof ExpenseCreatedPayload>;

/** Base amount for one payer or share line after a rate is confirmed. */
export const BaseAmountLine = z.strictObject({
  member_id: MemberId,
  base_amount: MinorAmount,
});

/**
 * Payload of `expense.rate_confirmed` (D13): final rate and new base amounts. `rate_date` is the
 * published date of the final rate; optional, so events from before rate dates existed stay valid.
 */
export const ExpenseRateConfirmedPayload = z.strictObject({
  rate: Rate,
  rate_date: z.optional(IsoDate),
  base_amount: MinorAmount,
  payers: uniqueMemberList(BaseAmountLine).check(z.minLength(1)),
  shares: uniqueMemberList(BaseAmountLine).check(z.minLength(1)),
});
export type ExpenseRateConfirmedPayload = z.infer<typeof ExpenseRateConfirmedPayload>;

/**
 * One row of `expense.items_assigned`: the new weight of one member on one receipt line.
 * Weight 0 removes the member from the line. Any other weight adds the member or changes the
 * weight (weights are integers, default 1, as on `ItemAssignee`).
 */
export const ItemAssignmentChange = z.strictObject({
  item_id: ItemId,
  member_id: MemberId,
  weight: z.int().check(z.gte(0), z.lte(MAX_WEIGHT_THOUSANDTHS)),
});
export type ItemAssignmentChange = z.infer<typeof ItemAssignmentChange>;

/**
 * Payload of `expense.items_assigned` (D21): tap-to-assign rows for an item split. The fold
 * applies each row to the line with that `item_id` (last writer wins for each item and member, by
 * seq) and derives the shares. Rows for a line that no longer exists change nothing.
 */
export const ExpenseItemsAssignedPayload = z.strictObject({
  assignments: z.array(ItemAssignmentChange).check(
    z.maxLength(MAX_ITEM_ASSIGNMENTS_PER_EVENT, { abort: true }),
    z.minLength(1),
    z.refine(
      uniqueBy((row: ItemAssignmentChange) => `${row.item_id}/${row.member_id}`),
      'Duplicate item and member pair',
    ),
  ),
});
export type ExpenseItemsAssignedPayload = z.infer<typeof ExpenseItemsAssignedPayload>;

const entity = z.literal('expense');

/** Event bodies for the expense entity. */
export const expenseEventBodies = [
  eventBody('expense.created', entity, ExpenseCreatedPayload),
  eventBody('expense.updated', entity, ExpenseCreatedPayload),
  eventBody('expense.rate_confirmed', entity, ExpenseRateConfirmedPayload),
  eventBody('expense.deleted', entity, EmptyPayload),
  eventBody('expense.restored', entity, EmptyPayload),
  eventBody('expense.items_assigned', entity, ExpenseItemsAssignedPayload),
] as const;
