import { z } from 'zod';
import { MAX_TITLE_LENGTH } from '../limits';
import { CategoryId, MemberId, PresetId } from '../ids';
import { CurrencyCode, IsoDate, PositiveMinorAmount, Split, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Recurring bill frequencies (D18). */
export const Frequency = z.enum(['weekly', 'monthly', 'yearly']);
/** Frequency type. */
export type Frequency = z.infer<typeof Frequency>;

/**
 * Full recurring bill state. Exactly one of `preset_id` and `split` is set.
 * Check (trivial cross-field): `end_date` is not before `anchor_date`.
 */
export const RecurringStatePayload = z
  .strictObject({
    title: label(MAX_TITLE_LENGTH),
    amount: PositiveMinorAmount,
    currency: CurrencyCode,
    payer_member_id: MemberId,
    preset_id: PresetId.nullable(),
    split: Split.nullable(),
    category_id: CategoryId,
    frequency: Frequency,
    anchor_date: IsoDate,
    day_of_month: z.int().min(1).max(31).nullable(),
    end_date: IsoDate.nullable(),
    pro_rata: z.boolean(),
  })
  .refine((r) => (r.preset_id === null) !== (r.split === null), {
    message: 'Set exactly one of preset_id and split',
    path: ['split'],
  })
  .refine((r) => r.end_date === null || r.end_date >= r.anchor_date, {
    message: 'End date is before anchor date',
    path: ['end_date'],
  });

/** Payload of `recurring.created`. */
export const RecurringCreatedPayload = RecurringStatePayload;
/** `recurring.created` payload type. */
export type RecurringCreatedPayload = z.infer<typeof RecurringCreatedPayload>;

/** Payload of `recurring.updated`: same fields as `recurring.created`. */
export const RecurringUpdatedPayload = RecurringStatePayload;
/** `recurring.updated` payload type. */
export type RecurringUpdatedPayload = z.infer<typeof RecurringUpdatedPayload>;

/** Payload of `recurring.resumed`: first date from which the bill posts again. */
export const RecurringResumedPayload = z.strictObject({ resume_from: IsoDate });
/** `recurring.resumed` payload type. */
export type RecurringResumedPayload = z.infer<typeof RecurringResumedPayload>;

const entity = z.literal('recurring');

/** Event bodies for the recurring bill entity. */
export const recurringEventBodies = [
  eventBody('recurring.created', entity, RecurringCreatedPayload),
  eventBody('recurring.updated', entity, RecurringUpdatedPayload),
  eventBody('recurring.paused', entity, EmptyPayload),
  eventBody('recurring.resumed', entity, RecurringResumedPayload),
  eventBody('recurring.deleted', entity, EmptyPayload),
] as const;
