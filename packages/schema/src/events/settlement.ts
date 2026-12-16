import { z } from 'zod';
import { MemberId } from '../ids';
import { CurrencyCode, IsoDate, MinorAmount, Note, PositiveMinorAmount, Rate } from '../primitives';
import { EmptyPayload, eventBody } from './common';
import { PaymentProvider } from './member';

/** How a settlement was paid: `manual` or a payment provider name. */
export const SettlementMethod = z.enum(['manual', ...PaymentProvider.options]);
/** Settlement method type. */
export type SettlementMethod = z.infer<typeof SettlementMethod>;

/** Full settlement state. Amount is greater than 0 and the members differ (I08). */
export const SettlementStatePayload = z
  .strictObject({
    from_member_id: MemberId,
    to_member_id: MemberId,
    amount: PositiveMinorAmount,
    currency: CurrencyCode,
    rate: Rate,
    base_amount: MinorAmount,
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

const entity = z.literal('settlement');

/** Event bodies for the settlement entity. */
export const settlementEventBodies = [
  eventBody('settlement.created', entity, SettlementCreatedPayload),
  eventBody('settlement.updated', entity, SettlementUpdatedPayload),
  eventBody('settlement.deleted', entity, EmptyPayload),
  eventBody('settlement.restored', entity, EmptyPayload),
] as const;
