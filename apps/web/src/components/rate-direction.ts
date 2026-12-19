import { useSyncExternalStore } from 'react';

/**
 * Which way round a rate reads. Stored rates are foreign → group ("1 USD = 0.92 GBP"); people read
 * them group first by default ("1 GBP = 1.0850 USD"). A tap on a pair flips every pair, and the pick
 * is kept on this device (for this visit only when storage is blocked).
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
    return 'group-first';
  }
}

export function flipRateDirection(): void {
  const next: RateDirection = stored() === 'group-first' ? 'foreign-first' : 'group-first';
  try {
    window.localStorage.setItem(KEY, next);
    unsaved = null;
  } catch {
    unsaved = next;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRateDirection(): RateDirection {
  return useSyncExternalStore(subscribe, stored, () => 'group-first');
}
