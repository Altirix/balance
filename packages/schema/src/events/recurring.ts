import { z } from 'zod/mini';
import { MAX_TITLE_LENGTH } from '../limits';
import { CategoryId, MemberId, PresetId } from '../ids';
import { CurrencyCode, IsoDate, PositiveMinorAmount, Split, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Recurring bill frequencies (D18). */
export const Frequency = z.enum(['weekly', 'monthly', 'yearly']);
export type Frequency = z.infer<typeof Frequency>;

/**
 * Full recurring bill state, carried by `recurring.created` and `recurring.updated`. Exactly one of `preset_id` and `split` is set.
 * Check (trivial cross-field): `end_date` is not before `anchor_date`.
 */
export const RecurringCreatedPayload = z
  .strictObject({
    title: label(MAX_TITLE_LENGTH),
    amount: PositiveMinorAmount,
    currency: CurrencyCode,
    payer_member_id: MemberId,
    preset_id: z.nullable(PresetId),
    split: z.nullable(Split),
    category_id: CategoryId,
    frequency: Frequency,
    anchor_date: IsoDate,
    day_of_month: z.nullable(z.int().check(z.gte(1), z.lte(31))),
    end_date: z.nullable(IsoDate),
    pro_rata: z.boolean(),
  })
  .check(
    z.refine((r) => (r.preset_id === null) !== (r.split === null), {
      message: 'Set exactly one of preset_id and split',
      path: ['split'],
    }),
    z.refine((r) => r.end_date === null || r.end_date >= r.anchor_date, {
      message: 'End date is before anchor date',
      path: ['end_date'],
    }),
  );
export type RecurringCreatedPayload = z.infer<typeof RecurringCreatedPayload>;

/** Payload of `recurring.resumed`: first date from which the bill posts again. */
export const RecurringResumedPayload = z.strictObject({ resume_from: IsoDate });
export type RecurringResumedPayload = z.infer<typeof RecurringResumedPayload>;

const entity = z.literal('recurring');

/** Event bodies for the recurring bill entity. */
export const recurringEventBodies = [
  eventBody('recurring.created', entity, RecurringCreatedPayload),
  eventBody('recurring.updated', entity, RecurringCreatedPayload),
  eventBody('recurring.paused', entity, EmptyPayload),
  eventBody('recurring.resumed', entity, RecurringResumedPayload),
  eventBody('recurring.deleted', entity, EmptyPayload),
] as const;
