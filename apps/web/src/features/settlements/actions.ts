import type { ProjectionState, SettlementRecord } from '@balance/core';
import { getDeviceId } from '../../db/identity';
import { dateInZone, deviceTimeZone } from '../../group/events';
import { saveEvent } from '../expenses/save';
import {
  buildSettlementCreated,
  buildSettlementDeleted,
  buildSettlementUpdated,
  type EventContext,
  type ForeignPayment,
} from './events';

export interface ActionScope {
  state: ProjectionState;
  groupId: string;
  /** The member this device is. */
  memberId: string;
}

async function contextOf(scope: ActionScope, now: Date): Promise<EventContext> {
  return {
    groupId: scope.groupId,
    deviceId: await getDeviceId(),
    authorMemberId: scope.memberId,
    baseCurrency: scope.state.group?.data.base_currency ?? 'GBP',
    now,
  };
}

/** Today's date in the group time zone (D28). */
export function todayOf(state: ProjectionState, now: Date = new Date()): string {
  return dateInZone(state.group?.data.time_zone ?? deviceTimeZone(), now);
}

/**
 * Record a payment: `settlement.created` with today's date. `foreign` is set when the payment is
 * in another currency than the group currency; `amount` is then in that currency.
 */
export async function recordSettlement(
  scope: ActionScope,
  payment: { from: string; to: string; amount: number; foreign?: ForeignPayment },
  now: Date = new Date(),
  /** A fixed payment ID, for a form that already holds photos of the new payment (M3-10). */
  settlementId?: string,
): Promise<void> {
  const ctx = await contextOf(scope, now);
  await saveEvent(
    buildSettlementCreated(ctx, { ...payment, date: todayOf(scope.state, now) }, settlementId),
  );
}

/** Change the amount of a payment: `settlement.updated`. */
export async function editSettlementAmount(
  scope: ActionScope,
  record: SettlementRecord,
  amount: number,
  now: Date = new Date(),
): Promise<void> {
  await saveEvent(buildSettlementUpdated(await contextOf(scope, now), record, amount));
}

/** Delete a payment: `settlement.deleted`. */
export async function removeSettlement(
  scope: ActionScope,
  record: SettlementRecord,
  now: Date = new Date(),
): Promise<void> {
  await saveEvent(buildSettlementDeleted(await contextOf(scope, now), record));
}
