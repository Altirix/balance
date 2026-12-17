import {
  applyPending,
  buildMemberAdded,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { buildEnvelope } from './envelope';
import { ClientEvent, newId, type MemberPeriod, type MemberUpdatedPayload } from '@balance/schema';
import { getDeviceId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/schema';
import { saveEvent } from '../features/expenses/save';
import { loadState } from './local';

/** The event does not fit the group state, so it was not queued. */
class EventRejectedError extends Error {}

/** Who writes an event: this device and the member it is. */
export interface Who {
  groupId: string;
  memberId: string;
}

/**
 * Build one event on top of the current state, check that the projection accepts it, then write
 * it to the outbox. The sync engine pushes it later. Throws `EventRejectedError` when the
 * projection refuses the event, so a bad change never reaches the outbox.
 */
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

/** A change of one member, as its event type and full payload. */
export type MemberChange =
  | { type: 'member.updated'; payload: MemberUpdatedPayload }
  | { type: 'member.period_changed'; payload: { periods: readonly MemberPeriod[] } }
  | { type: 'member.archived'; payload: { reason: 'manual' } }
  | { type: 'member.restored'; payload: Record<string, never> };

/** Queues a change of a member, on top of the version this device read. */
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

/** Adds a member who moves in on `joinDate` (`member.added`). Returns the new member's ID. */
export async function addMember(who: Who, name: string, joinDate: string): Promise<string> {
  const memberId = newId();
  const author = { groupId: who.groupId, authorMemberId: who.memberId };
  await queueEvent(who, (deviceId) =>
    buildMemberAdded({ ...author, deviceId, memberId, name, joinDate, now: new Date() }),
  );
  return memberId;
}

/** What the roster shows for a member on a day. */
