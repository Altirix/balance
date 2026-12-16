import { ClientEvent, newId } from '@balance/schema';
import { convertMinor, type SettlementRecord } from '@balance/core';
import type { ReadyRate } from '../expenses/rate-draft';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** Who writes the event and where. The base currency is the group's. */
export interface EventContext extends EventAuthor {
  baseCurrency: string;
}

/** A payment in another currency than the group currency (F04): the rate, and the base amount. */
export interface ForeignPayment {
  currency: string;
  rate: ReadyRate;
  /** The amount in base minor units: `convertMinor(amount, rate)` (BASE_MATCHES_RATE). */
  baseAmount: number;
}

export interface NewSettlement {
  from: string;
  to: string;
  /** Minor units of `foreign.currency`, or of the base currency without `foreign`. */
  amount: number;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  foreign?: ForeignPayment;
}

/**
 * `settlement.created`, paid by hand. In the base currency the rate is 1. In another currency
 * it carries the rate, its source and date, and the base amount (docs/04 section 5.1).
 */
export function buildSettlementCreated(
  ctx: EventContext,
  s: NewSettlement,
  settlementId: string = newId(),
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(ctx, settlementId, 0),
    type: 'settlement.created',
    entity_type: 'settlement',
    payload: {
      from_member_id: s.from,
      to_member_id: s.to,
      amount: s.amount,
      ...(s.foreign === undefined
        ? { currency: ctx.baseCurrency, rate: '1', base_amount: s.amount }
        : {
            currency: s.foreign.currency,
            rate: s.foreign.rate.rate,
            rate_source: s.foreign.rate.source,
            ...(s.foreign.rate.rateDate === null ? {} : { rate_date: s.foreign.rate.rateDate }),
            base_amount: s.foreign.baseAmount,
          }),
      settled_date: s.date,
      method: 'manual',
      note: null,
    },
  });
}

/**
 * `settlement.updated` with a new amount. Base version is the version the member saw. A payment
 * in another currency keeps its rate and gets a new base amount from `convertMinor`.
 */
export function buildSettlementUpdated(
  ctx: EventContext,
  record: SettlementRecord,
  amount: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(ctx, record.id, record.version),
    type: 'settlement.updated',
    entity_type: 'settlement',
    payload: {
      ...record.data,
      amount,
      base_amount:
        record.data.currency === ctx.baseCurrency
          ? amount
          : convertMinor(amount, record.data.rate, record.data.currency, ctx.baseCurrency),
    },
  });
}

/** `settlement.deleted`. The record stays in the log (D05). */
export function buildSettlementDeleted(ctx: EventContext, record: SettlementRecord): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(ctx, record.id, record.version),
    type: 'settlement.deleted',
    entity_type: 'settlement',
    payload: {},
  });
}
