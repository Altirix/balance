import type { ClientEvent } from '@balance/schema';
import { applyResolved } from './apply/index';
import { ProjectionError } from './errors';
import { resolveClientEvent } from './stamp';
import type { ProjectionState } from './state';

/** A pending event that does not apply on the current confirmed state. */
export interface PendingFailure {
  readonly event: ClientEvent;
  readonly error: ProjectionError;
}

/** Confirmed state with pending client events on top, for the UI. */
export interface OptimisticView {
  /** State with pending changes. Records changed by them have `lastSeq` null. */
  readonly state: ProjectionState;
  /** IDs of pending events that applied, in local order. */
  readonly applied: readonly string[];
  /** Pending events that failed, for example after a newer change from another device. */
  readonly failed: readonly PendingFailure[];
}

/**
 * Layers pending outbox events (no seq yet) on a confirmed state, in local order
 * (02 Architecture section 4). Versions and conflict flags are computed as the server would.
 * Events in `confirmedIds` are skipped, so the view can be recomputed after a push returns.
 * To recompute, call it again with the new confirmed state and the remaining outbox.
 */
export function applyPending(
  confirmed: ProjectionState,
  pending: readonly ClientEvent[],
  confirmedIds: ReadonlySet<string> = new Set(),
): OptimisticView {
  let state = confirmed;
  const applied: string[] = [];
  const failed: PendingFailure[] = [];
  for (const event of pending) {
    if (confirmedIds.has(event.id)) continue;
    try {
      const next = applyResolved(state, resolveClientEvent(state, event));
      state = { ...next, pendingEventIds: [...next.pendingEventIds, event.id] };
      applied.push(event.id);
    } catch (error) {
      if (!(error instanceof ProjectionError)) throw error;
      failed.push({ event, error });
    }
  }
  return { state, applied, failed };
}
