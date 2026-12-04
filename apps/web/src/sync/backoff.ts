import { BACKOFF_BASE_MS, BACKOFF_JITTER, BACKOFF_MAX_MS } from './constants';

/**
 * Delay before retry number `failures` (1 for the first retry): exponential from
 * `BACKOFF_BASE_MS`, capped at `BACKOFF_MAX_MS`, with equal jitter from `random` in [0, 1).
 */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(failures));
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(n - 1, 30));
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.round(exp * (1 - BACKOFF_JITTER) + exp * BACKOFF_JITTER * r);
}
