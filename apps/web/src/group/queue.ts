import { saveEvent } from '../sync/outbox';
import {
  applyPending,
  buildMemberAdded,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import { changeOf, eventOf, type EntityChange } from './events';
import {
  type ClientEvent,
  newId,
  type MemberPeriod,
  type MemberUpdatedPayload,
} from '@balance/schema';
import { getDeviceId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/store';
import { loadState } from './local';

export class EventRejectedError extends Error {}

export interface Who {
  groupId: string;
  memberId: string;
}

/** What a change builds: entity changes (enveloped here) or ready events, queued in order. */
type Built = EntityChange | ClientEvent;

const isEvent = (built: Built): built is ClientEvent => 'entity_id' in built;

/**
 * The one way an edit reaches the outbox, offline like every edit: builds the events on the current
 * state, checks that the projection accepts them all in order, then queues them. Nothing is queued
 * when one does not fit. Returns the last event.
 */
export async function queueEvents(
  who: Who,
  build:
    | Built
    | readonly Built[]
    | ((state: ProjectionState, deviceId: string) => Built | readonly Built[]),
  db: BalanceDb = getDb(),
): Promise<ClientEvent> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
  const made = typeof build === 'function' ? build(state, deviceId) : build;
  const events = (Array.isArray(made) ? made : [made]).map((b: Built) =>
    isEvent(b) ? b : eventOf(author, b),
  );
  if (applyPending(state, events).failed.length > 0) {
    throw new EventRejectedError('The change does not fit the group state');
  }
  let last: ClientEvent | null = null;
  for (const event of events) last = await saveEvent(event, db);
  if (last === null) throw new EventRejectedError('Nothing to queue');
  return last;
}

/** Queues one change; resolves to nothing, so a form's submit can take it. */
export async function queueChange(who: Who, ...change: Parameters<typeof changeOf>): Promise<void> {
  await queueEvents(who, changeOf(...change));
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
  await queueEvents(
    who,
    { entity_type: 'member', id: member.id, version: member.version, ...change },
    db,
  );
}

/** Returns the new member's ID. */
export async function addMember(who: Who, name: string, joinDate: string): Promise<string> {
  const memberId = newId();
  const author = { groupId: who.groupId, authorMemberId: who.memberId };
  await queueEvents(who, (_state, deviceId) =>
    buildMemberAdded({ ...author, deviceId, memberId, name, joinDate, now: new Date() }),
  );
  return memberId;
}
