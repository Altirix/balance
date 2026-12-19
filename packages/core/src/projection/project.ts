import type { StoredEvent } from '@balance/schema';
import { applyResolved } from './apply/index';
import { Draft } from './draft';
import { ProjectionError } from './errors';
import { emptyState, type IndexedState, type ProjectionState } from './state';

/**
 * Seq checks of a confirmed event on a state. Returns false for a duplicate delivery (seq at or
 * below `lastSeq`, a no-op, D06). Throws `OPTIMISTIC_STATE` on a state with pending events and
 * `SEQ_GAP` for a gap in seq (I02).
 */
function isNext(state: ProjectionState, event: StoredEvent): boolean {
  if (state.pendingEventIds.length > 0) {
    throw new ProjectionError(
      'OPTIMISTIC_STATE',
      'apply confirmed events to the confirmed state, then layer pending events again',
      event.id,
    );
  }
  if (event.seq <= state.lastSeq) return false;
  if (event.seq !== state.lastSeq + 1) {
    throw new ProjectionError(
      'SEQ_GAP',
      `seq ${event.seq} after ${state.lastSeq}; seq is gap-free`,
      event.id,
    );
  }
  return true;
}

function applyConfirmed(draft: Draft, event: StoredEvent): void {
  applyResolved(draft, event);
  draft.setLastSeq(event.seq);
}

/**
 * Applies one event and returns the new state. Never changes `state`.
 * An event with `seq` at or below `state.lastSeq` is a duplicate delivery and a no-op
 * (idempotent push and pull, D06). A gap in seq throws `SEQ_GAP` (I02).
 * Costs one copy of the maps the event touches; to apply many events use `applyEvents`.
 */
export function applyEvent(state: ProjectionState, event: StoredEvent): ProjectionState {
  if (!isNext(state, event)) return state;
  const draft = new Draft(state);
  applyConfirmed(draft, event);
  return draft.finish();
}

/**
 * Applies confirmed events in seq order. Events at or below `state.lastSeq` are skipped.
 * One draft for the whole call (copy-on-write, see `Draft`), so the cost is linear in the number
 * of events plus one copy of each map they touch. Never changes `state`.
 */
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

/** Folds a confirmed log by seq into the current state (D04). Linear in the log size. */
export function project(
  events: readonly StoredEvent[],
  groupId: string | null = null,
): ProjectionState {
  return applyEvents(emptyState(groupId), events);
}

/**
 * Applies confirmed events one at a time to a private working copy, for a caller that must read
 * the state between events and keep going after a rejected event (server push validation).
 * Each `apply` is atomic: when it throws, the builder is as before the call. Amortised cost per
 * event is independent of the state size; the first write to each map copies it once.
 */
export class ProjectionBuilder {
  private readonly draft: Draft;

  /** Starts from `base`, which is never changed. */
  constructor(base: ProjectionState) {
    this.draft = new Draft(base);
  }

  /**
   * Live read-only view of the current state, for checks and stamping between events. It changes
   * on the next `apply`: do not keep it. Use `finish` for a state to keep. Its lookups
   * (`IndexedState`) cost O(1) after the first read.
   */
  get state(): IndexedState {
    return this.draft;
  }

  /** Applies one confirmed event like `applyEvent`. On a throw nothing changes. */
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

  /** Returns the current state as a plain, unchanging state. O(1); the builder stays usable. */
  finish(): ProjectionState {
    return this.draft.finish();
  }
}
