import type { StoredEvent } from '@balance/schema';
import { applyResolved } from './apply/index';
import { ProjectionError } from './errors';
import { emptyState, type ProjectionState } from './state';

/**
 * Applies one confirmed event and returns the new state. Never changes `state`.
 * An event with `seq` at or below `state.lastSeq` is a duplicate delivery and a no-op
 * (idempotent push and pull, D06). A gap in seq throws `SEQ_GAP` (I02).
 */
export function applyEvent(state: ProjectionState, event: StoredEvent): ProjectionState {
  if (state.pendingEventIds.length > 0) {
    throw new ProjectionError(
      'OPTIMISTIC_STATE',
      'apply confirmed events to the confirmed state, then layer pending events again',
      event.id,
    );
  }
  if (event.seq <= state.lastSeq) return state;
  if (event.seq !== state.lastSeq + 1) {
    throw new ProjectionError(
      'SEQ_GAP',
      `seq ${event.seq} after ${state.lastSeq}; seq is gap-free`,
      event.id,
    );
  }
  return { ...applyResolved(state, event), lastSeq: event.seq };
}

/** Applies confirmed events in seq order. Events at or below `state.lastSeq` are skipped. */
export function applyEvents(
  state: ProjectionState,
  events: readonly StoredEvent[],
): ProjectionState {
  return [...events].sort((a, b) => a.seq - b.seq).reduce(applyEvent, state);
}

/** Folds a confirmed log by seq into the current state (D04). */
export function project(
  events: readonly StoredEvent[],
  groupId: string | null = null,
): ProjectionState {
  return applyEvents(emptyState(groupId), events);
}
