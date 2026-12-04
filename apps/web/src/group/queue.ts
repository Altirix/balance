import { applyPending, type ProjectionState } from '@balance/core';
import type { ClientEvent } from '@balance/schema';
import { getDeviceId } from '../db/identity';
import { getDb, type BalanceDb } from '../db/schema';
import { saveEvent } from '../features/expenses/save';
import { loadState } from './local';

/** The event does not fit the group state, so it was not queued. */
export class EventRejectedError extends Error {}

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
