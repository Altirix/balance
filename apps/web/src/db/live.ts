import { useReducer, useRef, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

/*
 * Live queries run again when a store they read changed, in this tab or another. Reads are noted
 * while a query runs; a read by other code meanwhile only costs an extra run.
 */

type Stores = ReadonlySet<string>;

const listeners = new Set<(stores: Stores) => void>();
const running = new Set<Set<string>>();
const channel =
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('balance-db-changes');

function deliver(stores: Stores): void {
  for (const listener of listeners) listener(stores);
}

function storesOf(data: unknown): Stores | null {
  return Array.isArray(data) && data.every((name) => typeof name === 'string')
    ? new Set(data)
    : null;
}

// Another tab sends the names of the stores it changed. Anything else is dropped.
channel?.addEventListener('message', (event: MessageEvent<unknown>) => {
  const stores = storesOf(event.data);
  if (stores !== null) deliver(stores);
});
// Node (tests) would otherwise keep running for the channel.
if (channel !== null && canUnref(channel)) channel.unref();

function canUnref(value: object): value is { unref: () => void } {
  return 'unref' in value && typeof value.unref === 'function';
}

export function noteRead(store: string): void {
  for (const reads of running) reads.add(store);
}

/** Stores changed and their transaction committed. */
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
  next: (value: T, reads: Stores) => void;
  error?: (cause: unknown) => void;
}

export interface LiveQuery<T> {
  subscribe(observer: Observer<T>): Subscription;
}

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

/** The last result of a live query for a component that mounts later, until a store changes. */
export interface LiveCache<T> {
  last: { value: T; reads: Stores } | null;
}

const caches = new Set<LiveCache<unknown>>();
listeners.add((stores) => {
  for (const cache of caches) {
    if (cache.last !== null && touches(stores, cache.last.reads)) cache.last = null;
  }
});

export function liveCache<T>(): LiveCache<T> {
  const cache: LiveCache<T> = { last: null };
  caches.add(cache);
  return cache;
}

/** One cache for each key, such as a group ID. */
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

/** Once every started live query has its first result, or after `limitMs`. */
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
 * Data a screen draws from that no live query reads (a server's answer): moves wait for it too.
 * `work` ends once the answer is in the store the screen reads, so the screen has it when shown.
 */
export function loadsWith(work: Promise<void>): void {
  loading += 1;
  void work.then(settle, settle);
}

interface Shown<T> {
  value: T;
  error: unknown;
}

/**
 * A result draws through `draw`, a plain state update: a `useSyncExternalStore` snapshot update
 * is always urgent, and one that lands while a lazy screen loads would show its fallback again.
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

  /** The cell itself, so `useSyncExternalStore` never draws on its own. */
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
 * `initial` until the first result, then the latest; new `deps` keep it until the next one. A
 * failed query throws in the component. With a `cache`, a screen that opens again shows its data
 * at once.
 */
export function useLiveQuery<T>(
  query: () => Promise<T> | T,
  deps?: readonly unknown[],
): T | undefined;
export function useLiveQuery<T, D>(
  query: () => Promise<T> | T,
  deps: readonly unknown[],
  initial: D,
  cache?: LiveCache<T>,
): T | D;
export function useLiveQuery<T, D>(
  query: () => Promise<T> | T,
  deps: readonly unknown[] = [],
  initial?: D,
  cache?: LiveCache<T>,
): T | D | undefined {
  const ref = useRef<LiveCell<T, D | undefined> | null>(null);
  let cell = ref.current;
  if (cell === null || !sameDeps(cell.deps, deps)) {
    let from: T | D | undefined = initial;
    if (cell !== null) from = cell.shown.value;
    else if (cache?.last != null) from = cache.last.value;
    cell = new LiveCell<T, D | undefined>(deps, query, cache, from);
    ref.current = cell;
  }
  [, cell.draw] = useReducer((n: number) => n + 1, 0);
  useSyncExternalStore(cell.subscribe, cell.snapshot);
  const { value, error } = cell.shown;
  if (error !== null) throw error;
  return value;
}
