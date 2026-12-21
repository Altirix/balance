import { z } from 'zod/mini';
import { MAX_RECURRING_STEPS, MAX_TITLE_LENGTH } from '../limits';
import { CategoryId, MemberId, PresetId } from '../ids';
import { CurrencyCode, IsoDate, PositiveMinorAmount, Split, label } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/** Recurring bill frequencies (D18). */
export const Frequency = z.enum(['daily', 'weekly', 'monthly', 'yearly']);
export type Frequency = z.infer<typeof Frequency>;

/**
 * One amount step of a recurring bill: from `from` on, runs use this amount, payer and split
 * instead of the bill's own (16 Dec "Steps"). Exactly one of `preset_id` and `split` is set.
 */
export const RecurringStep = z
  .strictObject({
    from: IsoDate,
    amount: PositiveMinorAmount,
    payer_member_id: MemberId,
    preset_id: z.nullable(PresetId),
    split: z.nullable(Split),
  })
  .check(
    z.refine((s) => (s.preset_id === null) !== (s.split === null), {
      message: 'Set exactly one of preset_id and split',
      path: ['split'],
    }),
  );
export type RecurringStep = z.infer<typeof RecurringStep>;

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
    /**
     * Amount steps, oldest first, each after the anchor date and after the step before it. The
     * bill's own amount, payer and split hold from the anchor date until the first step.
     */
    steps: z.optional(z.array(RecurringStep).check(z.maxLength(MAX_RECURRING_STEPS))),
    /**
     * True when the amount changes with each bill (utilities): a run posts an estimate, the
     * average of the last 3 runs that hold a real amount, or the amount in force when there are
     * none. The expense is marked `estimate` until someone puts in the real bill.
     */
    varies: z.optional(z.boolean()),
    /**
     * Where the estimate of a varying bill comes from (16 Dec, Direct Debit bills): `recent`, the
     * average of the last real bills (the default), or `amount`, the amount in force (a monthly
     * Direct Debit while the real bill comes every few months).
     */
    estimate_from: z.optional(z.enum(['recent', 'amount'])),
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
    z.refine(
      (r) =>
        (r.steps ?? []).every(
          (step, i, all) => step.from > (i === 0 ? r.anchor_date : (all[i - 1]?.from ?? '')),
        ),
      { message: 'Steps start after the anchor date, oldest first, one per date', path: ['steps'] },
    ),
    z.refine((r) => r.estimate_from === undefined || r.varies === true, {
      message: 'Only a varying bill has an estimate source',
      path: ['estimate_from'],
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
