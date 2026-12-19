import type { ClientEvent, StoredEvent } from '@balance/schema';
import { ownEntry } from '../lookup';
import { applyResolved, isBatchMemberEvent } from './apply';
import { Draft, tailIndex } from './draft';
import { ProjectionError } from './errors';
import {
  emptyState,
  getRecord,
  type AppliedEvent,
  type IndexedState,
  type ProjectionState,
} from './state';

/**
 * False for a duplicate delivery (seq at or below `lastSeq`, a no-op, D06). Throws
 * `OPTIMISTIC_STATE` on a state with pending events and `SEQ_GAP` for a gap (I02).
 */
function isNext(state: ProjectionState, event: StoredEvent): boolean {
  if (state.pendingEventIds.length > 0) {
    const message =
      'apply confirmed events to the confirmed state, then layer pending events again';
    throw new ProjectionError('OPTIMISTIC_STATE', message, event.id);
  }
  if (event.seq <= state.lastSeq) return false;
  if (event.seq !== state.lastSeq + 1) {
    const message = `seq ${event.seq} after ${state.lastSeq}; seq is gap-free`;
    throw new ProjectionError('SEQ_GAP', message, event.id);
  }
  return true;
}

function applyConfirmed(draft: Draft, event: StoredEvent): void {
  applyResolved(draft, event);
  draft.setLastSeq(event.seq);
}

/** Applies one confirmed event. Never changes `state`; to apply many use `applyEvents`. */
export function applyEvent(state: ProjectionState, event: StoredEvent): ProjectionState {
  return applyEvents(state, [event]);
}

/** Applies confirmed events in seq order on one draft, skipping those already applied. */
export function applyEvents(
  state: ProjectionState,
  events: readonly StoredEvent[],
): ProjectionState {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  let draft: Draft | null = null;
  for (const event of sorted) {
    if (!isNext(draft ?? state, event)) continue;
    draft ??= new Draft(state);
    applyConfirmed(draft, event);
  }
  return draft === null ? state : draft.finish();
}

/** Folds a confirmed log into the current state (D04). Linear in the log size. */
export function project(
  events: readonly StoredEvent[],
  groupId: string | null = null,
): ProjectionState {
  return applyEvents(emptyState(groupId), events);
}

/**
 * Applies confirmed events one at a time, for a caller that reads the state between events and
 * goes on after a rejected one (server push validation). A rejected `apply` changes nothing.
 */
export class ProjectionBuilder {
  private readonly draft: Draft;

  constructor(base: ProjectionState) {
    this.draft = new Draft(base);
  }

  /** Live view of the current state: it changes on the next `apply`, so do not keep it. */
  get state(): IndexedState {
    return this.draft;
  }

  apply(event: StoredEvent): void {
    if (!isNext(this.draft, event)) return;
    this.draft.begin();
    try {
      applyConfirmed(this.draft, event);
    } catch (error) {
      this.draft.rollback();
      throw error;
    }
    this.draft.commit();
  }

  /** The current state as a plain, unchanging state. O(1); the builder stays usable. */
  finish(): ProjectionState {
    return this.draft.finish();
  }
}

/** Server fields that the server adds at append. */
export interface ServerStamp {
  readonly seq: number;
  readonly serverTs: string;
}

type VersionKey = Pick<
  ClientEvent,
  'type' | 'entity_type' | 'entity_id' | 'batch_id' | 'base_version'
>;

/** Events of each entity in a staged batch, so stamping a batch of n events is O(n). */
const stagedCounts = tailIndex(
  () => new Map<string, number>(),
  (counts, event: AppliedEvent) =>
    counts.set(event.entity_id, (counts.get(event.entity_id) ?? 0) + 1),
);

/** Current version of the event's entity, counting staged events of the same open batch. */
export function currentEntityVersion(state: ProjectionState, event: VersionKey): number {
  const version = getRecord(state, event.entity_type, event.entity_id)?.version ?? 0;
  if (!isBatchMemberEvent(event)) return version;
  const staged = ownEntry(state.stagedBatches, event.batch_id);
  return staged === undefined
    ? version
    : version + (stagedCounts(staged).get(event.entity_id) ?? 0);
}

/**
 * Conflict flag for a new event (D07): the base version is not the current version. Rate
 * confirmations (planned on the current version) and item assignments (rows merge) never
 * conflict; an update of a deleted expense always does.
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

/** Adds the server fields to a client event as the server does at append. */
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

/** A pending event that does not apply on the current confirmed state. */
export interface PendingFailure {
  readonly event: ClientEvent;
  readonly error: ProjectionError;
}

/** Confirmed state with pending client events on top, for the UI. */
export interface OptimisticView {
  /** Records that pending events changed have `lastSeq` null. */
  readonly state: ProjectionState;
  /** IDs of pending events that applied, in local order. */
  readonly applied: readonly string[];
  /** Pending events that failed, for example after a newer change from another device. */
  readonly failed: readonly PendingFailure[];
}

/**
 * Layers pending outbox events on a confirmed state in local order (02 Architecture section 4),
 * with versions and conflict flags as the server would give them. Events in `confirmedIds` are
 * skipped, so the view can be recomputed after a push returns.
 */
export function applyPending(
  confirmed: ProjectionState,
  pending: readonly ClientEvent[],
  confirmedIds: ReadonlySet<string> = new Set(),
): OptimisticView {
  const draft = new Draft(confirmed);
  const applied: string[] = [];
  const failed: PendingFailure[] = [];
  for (const event of pending) {
    if (confirmedIds.has(event.id)) continue;
    draft.begin();
    try {
      const resolved: AppliedEvent = {
        ...event,
        seq: null,
        entity_version: currentEntityVersion(draft, event) + 1,
        conflict: conflictFlag(draft, event),
      };
      applyResolved(draft, resolved);
      draft.addPending(event.id);
      draft.commit();
      applied.push(event.id);
    } catch (error) {
      draft.rollback();
      if (!(error instanceof ProjectionError)) throw error;
      failed.push({ event, error });
    }
  }
  return { state: applied.length === 0 ? confirmed : draft.finish(), applied, failed };
}
