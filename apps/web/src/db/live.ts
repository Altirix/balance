import { useEffect, useMemo, useReducer, useRef } from 'react';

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

channel?.addEventListener('message', (event: MessageEvent<string[]>) => {
  deliver(new Set(event.data));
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
    const subscription = live.subscribe({
      next: (value, reads) => {
        if (key !== undefined) kept.set(key, { value, reads });
        latest.current = { value, error: null };
        rerender();
      },
      error: (error) => {
        latest.current = { ...latest.current, error };
        rerender();
      },
    });
    return () => subscription.unsubscribe();
  }, [live, key]);
  if (latest.current.error !== null) throw latest.current.error;
  return latest.current.value;
}
