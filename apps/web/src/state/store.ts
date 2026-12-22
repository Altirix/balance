import { useRef, useSyncExternalStore } from 'react';

/** Who listens to a value kept outside React: `subscribe` for the hook, `tell` after a change. */
export function createListeners() {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tell: () => listeners.forEach((listener) => listener()),
  };
}

/** A minimal external store: get, set, subscribe, and a React hook. */
export interface Store<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  use: () => T;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const { subscribe, tell } = createListeners();
  const get = () => state;
  const set = (next: T | ((prev: T) => T)) => {
    const value = isUpdate(next) ? next(state) : next;
    if (Object.is(value, state)) return;
    state = value;
    tell();
  };
  return { get, set, subscribe, use: () => useSyncExternalStore(subscribe, get, get) };
}

function isUpdate<T>(next: T | ((prev: T) => T)): next is (prev: T) => T {
  return typeof next === 'function';
}

/** The state of one screen visit outside React: a view, and subclass methods that move it on. */
export class ViewStore<V> {
  #view: V;
  readonly #listeners = createListeners();

  constructor(initial: V) {
    this.#view = initial;
  }

  readonly snapshot = (): V => this.#view;

  readonly subscribe = this.#listeners.subscribe;

  protected show(patch: Partial<V>): void {
    this.#view = { ...this.#view, ...patch };
    this.#listeners.tell();
  }
}

export function useView<V>(store: ViewStore<V>): V {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

/** One object per mount, made on the first render; a new `key` (a new group) makes a new one. */
export function useOwned<T extends object>(make: () => T, key: unknown = null): T {
  const ref = useRef<{ key: unknown; value: T } | null>(null);
  if (ref.current === null || !Object.is(ref.current.key, key)) {
    ref.current = { key, value: make() };
  }
  return ref.current.value;
}
