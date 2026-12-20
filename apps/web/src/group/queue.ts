import {
  applyPending,
  buildMemberAdded,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { buildEnvelope } from './events';
import { ClientEvent, newId, type MemberPeriod, type MemberUpdatedPayload } from '@balance/schema';
import { getDeviceId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/store';
import { saveEvent } from '../features/expenses/save';
import { loadState } from './local';

export class EventRejectedError extends Error {}

export interface Who {
  groupId: string;
  memberId: string;
}

/** Builds one event on the current state; one the projection refuses never reaches the outbox. */
export async function queueEvent(
  who: Who,
  build: (deviceId: string, state: ProjectionState) => ClientEvent,
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const event = build(deviceId, state);
  if (applyPending(state, [event]).failed.length > 0) {
    throw new EventRejectedError('The change does not fit the group state');
  }
  return saveEvent(event, db);
}

export type MemberChange =
  | { type: 'member.updated'; payload: MemberUpdatedPayload }
  | { type: 'member.period_changed'; payload: { periods: readonly MemberPeriod[] } }
  | { type: 'member.archived'; payload: { reason: 'manual' } }
  | { type: 'member.restored'; payload: Record<string, never> };

export async function saveMember(
  who: Who,
  member: MemberRecord,
  change: MemberChange,
  db: BalanceDb = getDb(),
) {
  await queueEvent(
    who,
    (deviceId) =>
      ClientEvent.parse({
        ...buildEnvelope(
          { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
          member.id,
          member.version,
        ),
        entity_type: 'member',
        ...change,
      }),
    db,
  );
}

/** Returns the new member's ID. */
export async function addMember(who: Who, name: string, joinDate: string): Promise<string> {
  const memberId = newId();
  const author = { groupId: who.groupId, authorMemberId: who.memberId };
  await queueEvent(who, (deviceId) =>
    buildMemberAdded({ ...author, deviceId, memberId, name, joinDate, now: new Date() }),
  );
  return memberId;
}
