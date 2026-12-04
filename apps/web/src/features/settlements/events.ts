import { ClientEvent, newId } from '@balance/schema';
import type { SettlementRecord } from '@balance/core';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** Who writes the event and where. The base currency is the group's. */
export interface EventContext extends EventAuthor {
  baseCurrency: string;
}

export interface NewSettlement {
  from: string;
  to: string;
  /** Base minor units. */
  amount: number;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
}

/** `settlement.created` in the base currency (rate 1), paid by hand. */
export function buildSettlementCreated(ctx: EventContext, s: NewSettlement): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(ctx, newId(), 0),
    type: 'settlement.created',
    entity_type: 'settlement',
    payload: {
      from_member_id: s.from,
      to_member_id: s.to,
      amount: s.amount,
      currency: ctx.baseCurrency,
      rate: '1',
      base_amount: s.amount,
      settled_date: s.date,
      method: 'manual',
      note: null,
    },
  });
}

/** `settlement.updated` with a new amount. Base version is the version the member saw. */
export function buildSettlementUpdated(
  ctx: EventContext,
  record: SettlementRecord,
  amount: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(ctx, record.id, record.version),
    type: 'settlement.updated',
    entity_type: 'settlement',
    payload: { ...record.data, amount, base_amount: amount },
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
