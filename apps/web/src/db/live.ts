import { useEffect, useMemo, useReducer, useRef } from 'react';
import { flushSync } from 'react-dom';

/*
 * Live queries: a query of the database that runs again when a store it read has changed, in
 * this tab or in another one of the app. The stores a query reads are noted while it runs (a
 * read by other code at the same time is noted too: that only costs an extra run).
 */

type Stores = ReadonlySet<string>;

const listeners = new Set<(stores: Stores) => void>();
const running = new Set<Set<string>>();
const channel =
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('balance-db-changes');

function deliver(stores: Stores): void {
  for (const listener of listeners) listener(stores);
}

/** Store names from a message of another tab, or null for a message of any other shape. */
function storesOf(data: unknown): Stores | null {
  return Array.isArray(data) && data.every((name) => typeof name === 'string')
    ? new Set(data)
    : null;
}

// Another tab of the app sends the names of the stores it changed. Anything else is dropped.
channel?.addEventListener('message', (event: MessageEvent<unknown>) => {
  const stores = storesOf(event.data);
  if (stores !== null) deliver(stores);
});
// Node (tests) would otherwise keep running for the channel.
(channel as { unref?: () => void } | null)?.unref?.();

/** A store is read: the live queries that are running depend on it. */
export function noteRead(store: string): void {
  for (const reads of running) reads.add(store);
}

/** Stores changed and their transaction committed: live queries that read them run again. */
export function announce(stores: Iterable<string>): void {
  const changed = new Set(stores);
  if (changed.size === 0) return;
  deliver(changed);
  channel?.postMessage([...changed]);
}

export interface Subscription {
  unsubscribe(): void;
}

interface Observer<T> {
  /** A result, with the stores the query read for it. */
  next: (value: T, reads: Stores) => void;
  error?: (cause: unknown) => void;
}

export interface LiveQuery<T> {
  subscribe(observer: Observer<T>): Subscription;
}

/** A query that gives its result now and again after every change of a store it read. */
export function liveQuery<T>(query: () => Promise<T>): LiveQuery<T> {
  return {
    subscribe({ next, error = () => undefined }) {
      let reads = new Set<string>();
      let busy = false;
      let again = false;
      let closed = false;
      const run = async () => {
        if (busy) {
          again = true;
          return;
        }
        busy = true;
        const noted = new Set<string>();
        running.add(noted);
        try {
          const value = await query();
          reads = noted;
          if (!closed) next(value, reads);
        } catch (cause) {
          reads = noted;
          if (!closed) error(cause);
        } finally {
          running.delete(noted);
          busy = false;
        }
        if (again && !closed) {
          again = false;
          void run();
        }
      };
      const listener = (stores: Stores) => {
        if ([...stores].some((s) => reads.has(s))) void run();
      };
      listeners.add(listener);
      void run();
      return {
        unsubscribe() {
          closed = true;
          listeners.delete(listener);
        },
      };
    },
  };
}

/** Last results of keyed live queries, until a store they read changes. */
const kept = new Map<string, { value: unknown; reads: Stores }>();
listeners.add((stores) => {
  for (const [key, { reads }] of kept) {
    if ([...stores].some((s) => reads.has(s))) kept.delete(key);
  }
});

/*
 * A screen move (app/screen-move.ts) takes its picture of the new screen once the screen's live
 * queries have their first results, so the screen moves in whole instead of filling in after.
 */
let loading = 0;
let holding = false;
const loaded = new Set<() => void>();

function settle(): void {
  loading -= 1;
  if (loading > 0) return;
  for (const done of loaded) done();
  loaded.clear();
}

/**
 * Resolves once every live query that has started has its first result, or after `limitMs`:
 * a slow query then fills in on screen. While it waits, results draw at once.
 */
export function whenLoaded(limitMs: number): Promise<void> {
  if (loading === 0) return Promise.resolve();
  holding = true;
  return new Promise<void>((resolve) => {
    const done = () => {
      holding = false;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      loaded.delete(done);
      done();
    }, limitMs);
    loaded.add(done);
  });
}

/**
 * The result of a live query in a component: `initial` until the first result, then the latest.
 * A change of `deps` starts the query again; the last result stays until the new one comes.
 * A query that fails throws its error in the component. With a `key`, a component that mounts
 * later starts from the last result under that key while it is still current, so a screen that
 * opens again shows its data at once instead of loading.
 */
export function useLiveQuery<T, D = undefined>(
  query: () => Promise<T> | T,
  deps: readonly unknown[] = [],
  initial?: D,
  key?: string,
): T | D {
  const start = key === undefined ? undefined : kept.get(key);
  const latest = useRef<{ value: T | D; error: unknown }>({
    value: start === undefined ? (initial as D) : (start.value as T),
    error: null,
  });
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps
  const live = useMemo(() => liveQuery(async () => query()), deps);
  useEffect(() => {
    // A result kept from before draws at once; any other first result is waited for by a move.
    let first = key === undefined || !kept.has(key);
    if (first) loading += 1;
    const show = () => {
      if (holding) flushSync(rerender);
      else rerender();
      if (first) {
        first = false;
        settle();
      }
    };
    const subscription = live.subscribe({
      next: (value, reads) => {
        if (key !== undefined) kept.set(key, { value, reads });
        latest.current = { value, error: null };
        show();
      },
      error: (error) => {
        latest.current = { ...latest.current, error };
        show();
      },
    });
    return () => {
      subscription.unsubscribe();
      if (first) {
        first = false;
        settle();
      }
    };
  }, [live, key]);
  if (latest.current.error !== null) throw latest.current.error;
  return latest.current.value;
}
