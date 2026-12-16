import type { ClientEvent, StoredEvent } from '@balance/schema';
import { isBatchMemberEvent } from './apply/batch';
import { getRecord } from './records';
import type { AppliedEvent, ProjectionState } from './state';

/** Server fields that the server adds at append. */
export interface ServerStamp {
  readonly seq: number;
  readonly serverTs: string;
}

/** Envelope fields that decide the version and the conflict flag. */
type VersionKey = Pick<
  ClientEvent,
  'type' | 'entity_type' | 'entity_id' | 'batch_id' | 'base_version'
>;

/** Current version of the event's entity, counting staged events of the same open batch. */
export function currentEntityVersion(state: ProjectionState, event: VersionKey): number {
  const version = getRecord(state, event.entity_type, event.entity_id)?.version ?? 0;
  if (!isBatchMemberEvent(event)) return version;
  const staged = state.stagedBatches[event.batch_id] ?? [];
  return version + staged.filter((e) => e.entity_id === event.entity_id).length;
}

/**
 * Conflict flag for a new event (D07): the base version differs from the current version.
 * `expense.rate_confirmed` and `expense.items_assigned` never conflict. `expense.updated` on a
 * deleted expense always does.
 */
export function conflictFlag(state: ProjectionState, event: VersionKey): boolean {
  if (
    event.type === 'expense.rate_confirmed' ||
    event.type === 'settlement.rate_confirmed' ||
    event.type === 'expense.items_assigned'
  ) {
    return false;
  }
  if (event.type === 'expense.updated' && getRecord(state, 'expense', event.entity_id)?.deleted) {
    return true;
  }
  return event.base_version !== currentEntityVersion(state, event);
}

/** Adds the resolved version and conflict flag to a client event. `seq` stays null. */
export function resolveClientEvent(state: ProjectionState, event: ClientEvent): AppliedEvent {
  return {
    ...event,
    seq: null,
    entity_version: currentEntityVersion(state, event) + 1,
    conflict: conflictFlag(state, event),
  } as AppliedEvent;
}

/**
 * Adds the server fields to a client event as the server does at append: `seq`, `server_ts`,
 * `entity_version` (current version plus 1), and `conflict`. Pure; the caller picks the seq.
 */
export function stampEvent(
  state: ProjectionState,
  event: ClientEvent,
  stamp: ServerStamp,
): StoredEvent {
  return {
    ...event,
    seq: stamp.seq,
    server_ts: stamp.serverTs,
    entity_version: currentEntityVersion(state, event) + 1,
    conflict: conflictFlag(state, event),
  } as StoredEvent;
}
