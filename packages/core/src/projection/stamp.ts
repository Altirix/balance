import { ownEntry } from '../lookup';
import { at } from '../lookup';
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

interface StagedCount {
  length: number;
  last: AppliedEvent | undefined;
  readonly byEntity: Map<string, number>;
}

/**
 * Per-entity counts of a staged batch list, keyed by the list object. Staged lists only grow
 * (a draft may also undo its own appends; the last element is checked), so a cached count is extended with the new tail
 * instead of being recounted: stamping a batch of n events costs O(n), not O(n squared).
 */
const stagedCounts = new WeakMap<readonly AppliedEvent[], StagedCount>();

function stagedCount(staged: readonly AppliedEvent[], entityId: string): number {
  let entry = stagedCounts.get(staged);
  if (
    entry === undefined ||
    entry.length > staged.length ||
    staged[entry.length - 1] !== entry.last
  ) {
    entry = { length: 0, last: undefined, byEntity: new Map() };
    stagedCounts.set(staged, entry);
  }
  for (let i = entry.length; i < staged.length; i++) {
    const id = at(staged, i).entity_id;
    entry.byEntity.set(id, (entry.byEntity.get(id) ?? 0) + 1);
  }
  entry.length = staged.length;
  entry.last = staged[staged.length - 1];
  return entry.byEntity.get(entityId) ?? 0;
}

/** Current version of the event's entity, counting staged events of the same open batch. */
export function currentEntityVersion(state: ProjectionState, event: VersionKey): number {
  const version = getRecord(state, event.entity_type, event.entity_id)?.version ?? 0;
  if (!isBatchMemberEvent(event)) return version;
  const staged = ownEntry(state.stagedBatches, event.batch_id);
  return staged === undefined ? version : version + stagedCount(staged, event.entity_id);
}

/**
 * Conflict flag for a new event (D07): the base version differs from the current version.
 * `expense.rate_confirmed`, `settlement.rate_confirmed`, and `expense.items_assigned` never
 * conflict: the first two are planned on the current version, and assignment rows merge per
 * line and member. `expense.updated` on a deleted expense always does.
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
  };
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
  };
}
