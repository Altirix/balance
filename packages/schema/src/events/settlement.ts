import { z } from 'zod/mini';
import { MemberId } from '../ids';
import { CurrencyCode, IsoDate, Note, PositiveMinorAmount, Rate, RateSource } from '../primitives';
import { EmptyPayload, eventBody } from './common';
import { PaymentProvider } from './member';

/** How a settlement was paid: `manual` or a payment provider name. */
export const SettlementMethod = z.enum(['manual', ...PaymentProvider.options]);
export type SettlementMethod = z.infer<typeof SettlementMethod>;

/**
 * Full settlement state. Carried by `settlement.created` and `settlement.updated`. Amount is greater than 0 and the members differ (I08). A settlement in
 * another currency converts like an expense (04 Algorithms section 5.1). `rate_source` and
 * `rate_date` are optional, so events from before rate dates existed stay valid: no `rate_source` means the
 * rate is final (never replaced by `settlement.rate_confirmed`).
 */
export const SettlementCreatedPayload = z
  .strictObject({
    from_member_id: MemberId,
    to_member_id: MemberId,
    amount: PositiveMinorAmount,
    currency: CurrencyCode,
    rate: Rate,
    rate_source: z.optional(RateSource),
    /** Published date of the provider rate used (see `ExpenseCreatedPayload.rate_date`). */
    rate_date: z.optional(IsoDate),
    base_amount: PositiveMinorAmount,
    settled_date: IsoDate,
    method: SettlementMethod,
    note: Note,
  })
  .check(
    z.refine((s) => s.from_member_id !== s.to_member_id, {
      message: 'From and to members must differ',
      path: ['to_member_id'],
    }),
  );
export type SettlementCreatedPayload = z.infer<typeof SettlementCreatedPayload>;

/**
 * Payload of `settlement.rate_confirmed` (D13): the final rate of a provisional settlement and
 * its new base amount. The original amount and currency never change.
 */
export const SettlementRateConfirmedPayload = z.strictObject({
  rate: Rate,
  rate_date: z.optional(IsoDate),
  base_amount: PositiveMinorAmount,
});
export type SettlementRateConfirmedPayload = z.infer<typeof SettlementRateConfirmedPayload>;

const entity = z.literal('settlement');

/** Event bodies for the settlement entity. */
export const settlementEventBodies = [
  eventBody('settlement.created', entity, SettlementCreatedPayload),
  eventBody('settlement.updated', entity, SettlementCreatedPayload),
  eventBody('settlement.rate_confirmed', entity, SettlementRateConfirmedPayload),
  eventBody('settlement.deleted', entity, EmptyPayload),
  eventBody('settlement.restored', entity, EmptyPayload),
] as const;
