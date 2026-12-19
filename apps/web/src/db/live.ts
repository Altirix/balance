import { useReducer, useRef, useSyncExternalStore } from 'react';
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
if (channel !== null && canUnref(channel)) channel.unref();

function canUnref(value: object): value is { unref: () => void } {
  return 'unref' in value && typeof value.unref === 'function';
}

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
          start();
        }
      };
      // `run` catches what the query throws; only `next` or `error` throwing could reach here.
      const start = () => {
        run().catch(error);
      };
      const listener = (stores: Stores) => {
        if (touches(stores, reads)) start();
      };
      listeners.add(listener);
      start();
      return {
        unsubscribe() {
          closed = true;
          listeners.delete(listener);
        },
      };
    },
  };
}

function touches(changed: Stores, reads: Stores): boolean {
  return [...changed].some((store) => reads.has(store));
}

/** The last result of a live query, kept for a component that mounts later (`useLiveQuery`). */
export interface LiveCache<T> {
  last: { value: T; reads: Stores } | null;
}

const caches = new Set<LiveCache<unknown>>();
listeners.add((stores) => {
  for (const cache of caches) {
    if (cache.last !== null && touches(stores, cache.last.reads)) cache.last = null;
  }
});

/** A cache for one live query, kept until a store it read changes. */
export function liveCache<T>(): LiveCache<T> {
  const cache: LiveCache<T> = { last: null };
  caches.add(cache);
  return cache;
}

/** Caches for one live query with a key, such as a group ID: one for each key. */
export function liveCacheFamily<T>(): (key: string) => LiveCache<T> {
  const family = new Map<string, LiveCache<T>>();
  return (key) => {
    let cache = family.get(key);
    if (cache === undefined) {
      cache = liveCache<T>();
      family.set(key, cache);
    }
    return cache;
  };
}

const named = new Map<string, LiveCache<unknown>>();

/**
 * The cache under a string key: the older form of `liveCache`. Each key names one query, so the
 * result kept under it has that query's type.
 */
function keyedCache<T>(key: string): LiveCache<T> {
  let cache = named.get(key);
  if (cache === undefined) {
    cache = liveCache<unknown>();
    named.set(key, cache);
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- one key, one query type; callers move to liveCacheFamily
  return cache as LiveCache<T>;
}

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

interface Shown<T> {
  value: T;
  error: unknown;
}

/**
 * One run of a live query for a component: its deps, and the latest result it showed. A result
 * draws through `draw`, a plain state update: an update of a `useSyncExternalStore` snapshot is
 * always urgent, and one that lands while a lazy screen loads would show its fallback again.
 */
class LiveCell<T, V> {
  shown: Shown<T | V>;
  draw: () => void = () => undefined;

  constructor(
    readonly deps: readonly unknown[],
    private readonly query: () => Promise<T> | T,
    private readonly cache: LiveCache<T> | undefined,
    from: T | V,
  ) {
    this.shown = { value: from, error: null };
  }

  /** What `useSyncExternalStore` compares: the cell itself, so it never draws on its own. */
  readonly snapshot = (): this => this;

  readonly subscribe = (): (() => void) => {
    // A result kept from before draws at once; any other first result is waited for by a move.
    let first = this.cache?.last == null;
    if (first) loading += 1;
    const show = () => {
      if (holding) flushSync(this.draw);
      else this.draw();
      if (first) {
        first = false;
        settle();
      }
    };
    const subscription = liveQuery(async () => this.query()).subscribe({
      next: (value, reads) => {
        if (this.cache !== undefined) this.cache.last = { value, reads };
        this.shown = { value, error: null };
        show();
      },
      error: (error) => {
        this.shown = { ...this.shown, error };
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
  };
}

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((dep, i) => Object.is(dep, b[i]));
}

/**
 * The result of a live query in a component: `initial` until the first result, then the latest.
 * A change of `deps` starts the query again; the last result stays until the new one comes.
 * A query that fails throws its error in the component. With a `cache`, a component that mounts
 * later starts from the last result while it is still current, so a screen that opens again
 * shows its data at once instead of loading.
 */
export function useLiveQuery<T>(
  query: () => Promise<T> | T,
  deps?: readonly unknown[],
): T | undefined;
export function useLiveQuery<T, D>(
  query: () => Promise<T> | T,
  deps: readonly unknown[],
  initial: D,
  cache?: LiveCache<T> | string,
): T | D;
export function useLiveQuery<T, D>(
  query: () => Promise<T> | T,
  deps: readonly unknown[] = [],
  initial?: D,
  cache?: LiveCache<T> | string,
): T | D | undefined {
  const ref = useRef<LiveCell<T, D | undefined> | null>(null);
  let cell = ref.current;
  if (cell === null || !sameDeps(cell.deps, deps)) {
    // New deps: run the query again, showing the last result until the new one comes.
    const kept = typeof cache === 'string' ? keyedCache<T>(cache) : cache;
    let from: T | D | undefined = initial;
    if (cell !== null) from = cell.shown.value;
    else if (kept?.last != null) from = kept.last.value;
    cell = new LiveCell<T, D | undefined>(deps, query, kept, from);
    ref.current = cell;
  }
  [, cell.draw] = useReducer((n: number) => n + 1, 0);
  // Subscribes while the component is mounted, and again for new deps.
  useSyncExternalStore(cell.subscribe, cell.snapshot);
  const { value, error } = cell.shown;
  if (error !== null) throw error;
  return value;
}
