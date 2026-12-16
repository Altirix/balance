import { useSyncExternalStore } from 'react';

/**
 * Which way round a rate reads. Stored rates are always foreign → group ("1 USD = 0.92 GBP").
 * People read them group first by default ("1 GBP = 1.0850 USD", the group currency pinned to 1);
 * a tap on the pair flips it, and the pick is kept on this device for every rate.
 */
export type RateDirection = 'group-first' | 'foreign-first';

const KEY = 'balance:rate-direction';
const listeners = new Set<() => void>();
let unsaved: RateDirection | null = null;

function stored(): RateDirection {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(KEY) === 'foreign-first' ? 'foreign-first' : 'group-first';
  } catch {
    // Storage may be blocked: the default.
    return 'group-first';
  }
}

/** Flips every rate pair and keeps the pick on this device. */
export function flipRateDirection(): void {
  const next: RateDirection = stored() === 'group-first' ? 'foreign-first' : 'group-first';
  try {
    window.localStorage.setItem(KEY, next);
    unsaved = null;
  } catch {
    // Not kept, but used for this visit.
    unsaved = next;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The direction in use. */
export function useRateDirection(): RateDirection {
  return useSyncExternalStore(subscribe, stored, () => 'group-first');
}
