import { useRef, useSyncExternalStore } from 'react';

/** A minimal external store: get, set, subscribe, and a React hook. */
export interface Store<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  use: () => T;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const get = () => state;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const set = (next: T | ((prev: T) => T)) => {
    const value = isUpdate(next) ? next(state) : next;
    if (Object.is(value, state)) return;
    state = value;
    listeners.forEach((l) => l());
  };
  return { get, set, subscribe, use: () => useSyncExternalStore(subscribe, get, get) };
}

function isUpdate<T>(next: T | ((prev: T) => T)): next is (prev: T) => T {
  return typeof next === 'function';
}

/** The state of one screen visit outside React: a view, and subclass methods that move it on. */
export class ViewStore<V> {
  #view: V;
  readonly #listeners = new Set<() => void>();

  constructor(initial: V) {
    this.#view = initial;
  }

  readonly snapshot = (): V => this.#view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  protected show(patch: Partial<V>): void {
    this.#view = { ...this.#view, ...patch };
    this.#listeners.forEach((listener) => listener());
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
