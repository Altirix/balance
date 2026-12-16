import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { and, asc, eq, gt, lte } from 'drizzle-orm';
import { emptyState, ProjectionBuilder, type ProjectionState } from '@balance/core';
import {
  STATE_CACHE_EVENT_OVERHEAD_BYTES,
  STATE_CACHE_MAX_BYTES,
  STATE_CACHE_MAX_GROUPS,
  STATE_CACHE_PAYLOAD_HEAP_FACTOR,
  STATE_LOAD_PAGE_EVENTS,
} from '../constants';
import type { Transaction } from '../db/client';
import { events, type EventRow } from '../db/schema/index';
import { rowToStoredEvent } from '../db/stored-event';

/** Projected state of a group log and the ID of the event at its head seq (null at seq 0). */
export interface LoadedGroupState {
  state: ProjectionState;
  headEventId: string | null;
}

/**
 * Source of a group's current projected state for push validation. The default loader folds the log with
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

/** One fold of stored events by the loader: a cold fold starts at seq 0. */
export interface FoldReport {
  groupId: string;
  /** Seq of the state the fold started from (0 for a cold fold). */
  fromSeq: number;
  /** Seq of the folded state. */
  toSeq: number;
}

/** Settings of `createFoldingStateLoader`. Limits default to the constants in `constants.ts`. */
export interface FoldingStateLoaderOptions {
  /** Most groups kept. */
  maxGroups?: number;
  /** Approximate heap budget of all kept states, in bytes. */
  maxBytes?: number;
  /** Events read and folded per step of a fold. */
  pageEvents?: number;
  /** Called after each fold of stored events, for metrics and tests. */
  onFold?: (report: FoldReport) => void;
}

interface CacheEntry {
  loaded: LoadedGroupState;
  /** Approximate heap bytes of the state. */
  bytes: number;
}

/** Approximate heap bytes that one stored event adds to a projected state. */
function eventBytes(row: EventRow): number {
  const json = JSON.stringify(row.payload).length;
  return STATE_CACHE_EVENT_OVERHEAD_BYTES + json * STATE_CACHE_PAYLOAD_HEAP_FACTOR;
}

/**
 * Loader that folds the log with core `@balance/core` and keeps the state of each group in an
 * in-memory LRU cache (security review F2). An entry at seq L is reused only when L is at or
 * below the head and the stored event at seq L still has the cached head event ID (a purged and
 * re-created group, or a state from a transaction that did not commit, cannot reuse it); then
 * only the events after L are folded. Each push offers its new state through `remember`, so a
 * steady stream of pushes never refolds. The cache is bounded by group count and by approximate
 * bytes; the least recently used entries go first.
 *
 * A miss folds the log once, in pages of `pageEvents` rows, yielding to the event loop between
 * pages, so other groups' requests keep running during a cold fold of a large group.
 */
export function createFoldingStateLoader(
  options: FoldingStateLoaderOptions = {},
): GroupStateLoader {
  const maxGroups = options.maxGroups ?? STATE_CACHE_MAX_GROUPS;
  const maxBytes = options.maxBytes ?? STATE_CACHE_MAX_BYTES;
  const pageEvents = options.pageEvents ?? STATE_LOAD_PAGE_EVENTS;
  const cache = new Map<string, CacheEntry>();
  let totalBytes = 0;

  const drop = (groupId: string): void => {
    const entry = cache.get(groupId);
    if (entry === undefined) return;
    totalBytes -= entry.bytes;
    cache.delete(groupId);
  };

  const put = (groupId: string, entry: CacheEntry): void => {
    drop(groupId);
    cache.set(groupId, entry);
    totalBytes += entry.bytes;
    // Oldest first; the entry just stored is the newest and is never evicted here.
    for (const oldest of cache.keys()) {
      if (cache.size <= maxGroups && totalBytes <= maxBytes) break;
      if (oldest === groupId) break;
      drop(oldest);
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

  const usable = async (
    tx: Transaction,
    groupId: string,
    headSeq: number,
  ): Promise<CacheEntry | undefined> => {
    const hit = cache.get(groupId);
    if (hit === undefined) return undefined;
    const { state, headEventId } = hit.loaded;
    if (state.lastSeq > 0 && state.lastSeq <= headSeq) {
      if ((await headIdAt(tx, groupId, state.lastSeq)) === headEventId) return hit;
    }
    drop(groupId);
    return undefined;
  };

  return {
    async load(tx, groupId, headSeq) {
      const hit = await usable(tx, groupId, headSeq);
      const base: CacheEntry = hit ?? {
        loaded: { state: emptyState(groupId), headEventId: null },
        bytes: 0,
      };
      const fromSeq = base.loaded.state.lastSeq;
      if (fromSeq === headSeq) {
        put(groupId, base);
        return base.loaded;
      }
      const builder = new ProjectionBuilder(base.loaded.state);
      let headEventId = base.loaded.headEventId;
      let bytes = base.bytes;
      let after = fromSeq;
      while (after < headSeq) {
        if (after > fromSeq) await yieldToEventLoop();
        const rows = await tx
          .select()
          .from(events)
          .where(and(eq(events.groupId, groupId), gt(events.seq, after), lte(events.seq, headSeq)))
          .orderBy(asc(events.seq))
          .limit(pageEvents);
        const last = rows.at(-1);
        if (last === undefined) break;
        for (const row of rows) {
          builder.apply(rowToStoredEvent(row));
          bytes += eventBytes(row);
        }
        headEventId = last.id;
        after = last.seq;
      }
      const loaded: LoadedGroupState = { state: builder.finish(), headEventId };
      options.onFold?.({ groupId, fromSeq, toSeq: loaded.state.lastSeq });
      put(groupId, { loaded, bytes });
      return loaded;
    },
    remember(groupId, loaded) {
      const hit = cache.get(groupId);
      if (hit !== undefined && hit.loaded.state.lastSeq > loaded.state.lastSeq) return;
      // Bytes of the appended events are estimated from the entry's average per event.
      const known = hit === undefined ? 0 : hit.loaded.state.lastSeq;
      const perEvent =
        hit === undefined || known === 0
          ? STATE_CACHE_EVENT_OVERHEAD_BYTES
          : Math.max(STATE_CACHE_EVENT_OVERHEAD_BYTES, hit.bytes / known);
      const bytes = (hit?.bytes ?? 0) + (loaded.state.lastSeq - known) * perEvent;
      put(groupId, { loaded, bytes });
    },
  };
}
