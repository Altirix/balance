import { convertMinor, type MemberRecord, type SettlementRecord } from '@balance/core';
import { ClientEvent, newId, type PaymentHandle } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';
import { todayOf } from '../../group/events';
import { queueEvent, type Who } from '../../group/queue';
import type { ReadyRate } from '../expenses/rate-draft';
import { saveMember } from '../../group/queue';

/** A payment in another currency than the group currency (F04): its rate and base amount. */
interface ForeignPayment {
  currency: string;
  rate: ReadyRate;
  /** `convertMinor(amount, rate)` in base minor units (BASE_MATCHES_RATE). */
  baseAmount: number;
}

export type SettlementChange =
  | {
      kind: 'created';
      id?: string;
      from: string;
      to: string;
      /** Minor units of `foreign.currency`, else of the group currency. */
      amount: number;
      date: string;
      foreign?: ForeignPayment;
    }
  | {
      kind: 'updated';
      record: SettlementRecord;
      amount: number;
      /** A new settled date. Only for a payment in the group currency, whose rate is 1. */
      date?: string;
    }
  | { kind: 'deleted'; record: SettlementRecord };

/**
 * The event of a payment change (docs/04 section 5.1). A new payment in the group currency has
 * rate 1; in another currency it carries the rate, its source and date, and the base amount. A
 * new amount keeps the stored rate and converts again. A deleted payment stays in the log (D05).
 */
export function settlementEvent(
  author: EventAuthor,
  baseCurrency: string,
  change: SettlementChange,
): ClientEvent {
  const base = { entity_type: 'settlement' };
  if (change.kind === 'created') {
    const { foreign: f, amount } = change;
    return ClientEvent.parse({
      ...buildEnvelope(author, change.id ?? newId(), 0),
      ...base,
      type: 'settlement.created',
      payload: {
        from_member_id: change.from,
        to_member_id: change.to,
        amount,
        ...(f === undefined
          ? { currency: baseCurrency, rate: '1', base_amount: amount }
          : {
              currency: f.currency,
              rate: f.rate.rate,
              rate_source: f.rate.source,
              ...(f.rate.rateDate === null ? {} : { rate_date: f.rate.rateDate }),
              base_amount: f.baseAmount,
            }),
        settled_date: change.date,
        method: 'manual',
        note: null,
      },
    });
  }
  const { record } = change;
  const envelope = { ...buildEnvelope(author, record.id, record.version), ...base };
  if (change.kind === 'deleted') {
    return ClientEvent.parse({ ...envelope, type: 'settlement.deleted', payload: {} });
  }
  const { currency, rate } = record.data;
  return ClientEvent.parse({
    ...envelope,
    type: 'settlement.updated',
    payload: {
      ...record.data,
      ...(change.date === undefined ? {} : { settled_date: change.date }),
      amount: change.amount,
      base_amount:
        currency === baseCurrency
          ? change.amount
          : convertMinor(change.amount, rate, currency, baseCurrency),
    },
  });
}

/** Queue a payment change. A new payment gets today's date in the group time zone. */
export async function saveSettlement(
  who: Who,
  change: SettlementChange | Omit<Extract<SettlementChange, { kind: 'created' }>, 'date'>,
): Promise<void> {
  await queueEvent(who, (deviceId, state) =>
    settlementEvent(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      state.group?.data.base_currency ?? 'GBP',
      change.kind === 'created' ? { date: todayOf(state), ...change } : change,
    ),
  );
}

/** Save a member's full list of payment details: `member.updated`; the name stays. */
export async function saveHandles(
  who: Who,
  member: MemberRecord,
  handles: readonly PaymentHandle[],
): Promise<void> {
  const payload = { name: member.data.name, payment_handles: [...handles] };
  await saveMember(who, member, { type: 'member.updated', payload });
}
