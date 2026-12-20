import type { ProjectionState } from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { buildEnvelope } from '../group/events';
import { queueEvent, type Who } from '../group/queue';

/** One event of an entity, against the version the change started from (0 for a new one). */
export interface EntityChange {
  entity_type: string;
  type: string;
  id: string;
  version: number;
  payload: unknown;
}

/**
 * Queues one event of the member `who`, offline like every edit. A function builds it on the
 * current state; the projection checks it before it reaches the outbox.
 */
export async function queueChange(
  who: Who,
  change: EntityChange | ((state: ProjectionState) => EntityChange),
): Promise<void> {
  await queueEvent(who, (deviceId, state) => {
    const { id, version, ...body } = typeof change === 'function' ? change(state) : change;
    const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
    return ClientEvent.parse({ ...buildEnvelope(author, id, version), ...body });
  });
}
