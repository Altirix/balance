import type { ClientEvent } from '@balance/schema';
import { applyResolved } from './apply/index';
import { Draft } from './draft';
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
 * (02 Architecture section 3). Versions and conflict flags are computed as the server would.
 * Events in `confirmedIds` are skipped, so the view can be recomputed after a push returns.
 * To recompute, call it again with the new confirmed state and the remaining outbox.
 * Never changes `confirmed`; the cost is linear in the pending events (one draft, see `Draft`).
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
      applyResolved(draft, resolveClientEvent(draft, event));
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
