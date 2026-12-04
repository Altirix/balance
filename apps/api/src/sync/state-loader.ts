import { and, asc, eq, gt, lte } from 'drizzle-orm';
import { applyEvents, emptyState, type ProjectionState } from '@balance/core';
import { STATE_CACHE_MAX_GROUPS } from '../constants';
import type { Transaction } from '../db/client';
import { events } from '../db/schema/index';
import { rowToStoredEvent } from '../db/stored-event';

/** Projected state of a group log and the ID of the event at its head seq (null at seq 0). */
export interface LoadedGroupState {
  state: ProjectionState;
  headEventId: string | null;
}

/**
 * Source of a group's current projected state for push validation. M1 folds the log with
 * `@balance/core`; a snapshot store (O9) can replace it behind this interface.
 */
export interface GroupStateLoader {
  /**
   * Returns the state of the group's log up to `headSeq`, read through `tx`. The caller holds the
   * group row lock, so the log does not change while this runs.
   */
  load(tx: Transaction, groupId: string, headSeq: number): Promise<LoadedGroupState>;
  /** Offers a state after a committed append. Never call it for a rolled back transaction. */
  remember(groupId: string, loaded: LoadedGroupState): void;
}

/**
 * Loader that folds the log with core `applyEvents` and keeps the last state of each group in an
 * in-memory LRU cache keyed by group ID and head seq. A cached state at seq L is reused only when
 * the stored event at seq L still has the cached head event ID (a purged and re-created group
 * cannot reuse it); then only the events after L are folded.
 */
export function createFoldingStateLoader(maxGroups = STATE_CACHE_MAX_GROUPS): GroupStateLoader {
  const cache = new Map<string, LoadedGroupState>();

  const put = (groupId: string, loaded: LoadedGroupState): void => {
    cache.delete(groupId);
    cache.set(groupId, loaded);
    while (cache.size > maxGroups) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  const headIdAt = async (
    tx: Transaction,
    groupId: string,
    seq: number,
  ): Promise<string | null> => {
    const [row] = await tx
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.groupId, groupId), eq(events.seq, seq)))
      .limit(1);
    return row?.id ?? null;
  };

  return {
    async load(tx, groupId, headSeq) {
      let base: LoadedGroupState = { state: emptyState(groupId), headEventId: null };
      const hit = cache.get(groupId);
      if (hit !== undefined && hit.state.lastSeq > 0 && hit.state.lastSeq <= headSeq) {
        if ((await headIdAt(tx, groupId, hit.state.lastSeq)) === hit.headEventId) base = hit;
      }
      if (base.state.lastSeq === headSeq) {
        put(groupId, base);
        return base;
      }
      const rows = await tx
        .select()
        .from(events)
        .where(
          and(
            eq(events.groupId, groupId),
            gt(events.seq, base.state.lastSeq),
            lte(events.seq, headSeq),
          ),
        )
        .orderBy(asc(events.seq));
      const loaded: LoadedGroupState = {
        state: applyEvents(base.state, rows.map(rowToStoredEvent)),
        headEventId: rows.at(-1)?.id ?? base.headEventId,
      };
      put(groupId, loaded);
      return loaded;
    },
    remember(groupId, loaded) {
      const hit = cache.get(groupId);
      if (hit === undefined || hit.state.lastSeq <= loaded.state.lastSeq) put(groupId, loaded);
    },
  };
}
