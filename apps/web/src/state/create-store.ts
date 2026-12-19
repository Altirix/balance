import { useSyncExternalStore } from 'react';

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

/** A function given to `set` computes the next state from the last one, as in React. */
function isUpdate<T>(next: T | ((prev: T) => T)): next is (prev: T) => T {
  return typeof next === 'function';
}
