import { z } from 'zod';
import { MemberId } from '../ids';
import { CurrencyCode, IsoDate, Note, PositiveMinorAmount, Rate, RateSource } from '../primitives';
import { EmptyPayload, eventBody } from './common';
import { PaymentProvider } from './member';

/** How a settlement was paid: `manual` or a payment provider name. */
export const SettlementMethod = z.enum(['manual', ...PaymentProvider.options]);
/** Settlement method type. */
export type SettlementMethod = z.infer<typeof SettlementMethod>;

/**
 * Full settlement state. Amount is greater than 0 and the members differ (I08). A settlement in
 * another currency converts like an expense (04 Algorithms section 5.1). `rate_source` and
 * `rate_date` are optional, so events from before rate dates existed stay valid: no `rate_source` means the
 * rate is final (never replaced by `settlement.rate_confirmed`).
 */
export const SettlementStatePayload = z
  .strictObject({
    from_member_id: MemberId,
    to_member_id: MemberId,
    amount: PositiveMinorAmount,
    currency: CurrencyCode,
    rate: Rate,
    rate_source: RateSource.optional(),
    /** Published date of the provider rate used (see `ExpenseStatePayload.rate_date`). */
    rate_date: IsoDate.optional(),
    base_amount: PositiveMinorAmount,
    settled_date: IsoDate,
    method: SettlementMethod,
    note: Note,
  })
  .refine((s) => s.from_member_id !== s.to_member_id, {
    message: 'From and to members must differ',
    path: ['to_member_id'],
  });

/** Payload of `settlement.created`. */
export const SettlementCreatedPayload = SettlementStatePayload;
/** `settlement.created` payload type. */
export type SettlementCreatedPayload = z.infer<typeof SettlementCreatedPayload>;

/** Payload of `settlement.updated`: same fields as `settlement.created`. */
export const SettlementUpdatedPayload = SettlementStatePayload;
/** `settlement.updated` payload type. */
export type SettlementUpdatedPayload = z.infer<typeof SettlementUpdatedPayload>;

/**
 * Payload of `settlement.rate_confirmed` (D13): the final rate of a provisional settlement and
 * its new base amount. The original amount and currency never change.
 */
export const SettlementRateConfirmedPayload = z.strictObject({
  rate: Rate,
  rate_date: IsoDate.optional(),
  base_amount: PositiveMinorAmount,
});
/** `settlement.rate_confirmed` payload type. */
export type SettlementRateConfirmedPayload = z.infer<typeof SettlementRateConfirmedPayload>;

const entity = z.literal('settlement');

/** Event bodies for the settlement entity. */
export const settlementEventBodies = [
  eventBody('settlement.created', entity, SettlementCreatedPayload),
  eventBody('settlement.updated', entity, SettlementUpdatedPayload),
  eventBody('settlement.rate_confirmed', entity, SettlementRateConfirmedPayload),
  eventBody('settlement.deleted', entity, EmptyPayload),
  eventBody('settlement.restored', entity, EmptyPayload),
] as const;
