import type { RateBudget } from '../config';

/** Verdict of a GPU budget check. */
export interface GpuBudgetVerdict {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * GPU seconds for each client IP key (M5 review, U2). A bucket of `budget.max` seconds that refills
 * evenly over `budget.windowSeconds`. Unlike a rate limiter, the cost is known only after the
 * work: `charge` takes the seconds a job ran and may leave the bucket below zero. A key may start
 * a job while its bucket holds more than zero, so the debt of a long job delays the next one.
 * Memory only. Nothing is logged.
 */
export interface GpuBudget {
  /** May this key start a new job now? No side effect. */
  check(key: string): GpuBudgetVerdict;
  /** Takes `seconds` from the bucket of the key. */
  charge(key: string, seconds: number): void;
  /** Number of keys tracked now. Never above the cap. */
  size(): number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** Builds a GPU budget. `now` is in milliseconds. */
export function createGpuBudget(options: {
  budget: RateBudget;
  maxKeys: number;
  now: () => number;
}): GpuBudget {
  const { budget, maxKeys, now } = options;
  const capacity = budget.max;
  const perMs = budget.max / (budget.windowSeconds * 1000);
  const buckets = new Map<string, Bucket>();

  const refilled = (b: Bucket, t: number): number =>
    Math.min(capacity, b.tokens + Math.max(0, t - b.at) * perMs);

  return {
    check(key) {
      const b = buckets.get(key);
      const tokens = b === undefined ? capacity : refilled(b, now());
      if (tokens > 0) return { allowed: true, retryAfterSeconds: 0 };
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(-tokens / perMs / 1000)) };
    },
    charge(key, seconds) {
      if (!(seconds > 0)) return;
      const t = now();
      const b = buckets.get(key);
      // The debt is capped at one full window, so a key always comes back within two windows.
      const tokens = Math.max(-capacity, (b === undefined ? capacity : refilled(b, t)) - seconds);
      buckets.delete(key); // re-insert so the Map order is least recently used first
      if (buckets.size >= maxKeys) {
        // Full buckets go first, then the least recently used key.
        for (const [k, other] of buckets) if (refilled(other, t) >= capacity) buckets.delete(k);
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next();
          if (oldest.done === true) break;
          buckets.delete(oldest.value);
        }
      }
      buckets.set(key, { tokens, at: t });
    },
    size: () => buckets.size,
  };
}
