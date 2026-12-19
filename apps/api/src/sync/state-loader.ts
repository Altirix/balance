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

export interface LoadedGroupState {
  state: ProjectionState;
  headEventId: string | null;
}

/** A snapshot store (O9) can replace the folding loader behind this. */
export interface GroupStateLoader {
  /** The caller holds the group row lock. */
  load(tx: Transaction, groupId: string, headSeq: number): Promise<LoadedGroupState>;
  /** Never for a rolled back transaction. */
  remember(groupId: string, loaded: LoadedGroupState): void;
}

export interface FoldReport {
  groupId: string;
  fromSeq: number;
  toSeq: number;
}

export interface FoldingStateLoaderOptions {
  maxGroups?: number;
  maxBytes?: number;
  pageEvents?: number;
  onFold?: (report: FoldReport) => void;
}

interface CacheEntry {
  loaded: LoadedGroupState;
  bytes: number;
}

function eventBytes(row: EventRow): number {
  const json = JSON.stringify(row.payload).length;
  return STATE_CACHE_EVENT_OVERHEAD_BYTES + json * STATE_CACHE_PAYLOAD_HEAP_FACTOR;
}

/**
 * LRU of folded states (F2): an entry is reused only while the stored event at its seq still has
 * its head ID. Cold folds page and yield to the event loop.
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
