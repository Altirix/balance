import { newId } from '@balance/schema';
import type { BalanceDb } from '../db/schema';
import { LOCK_LEASE_MS, LOCK_NAME_PREFIX, SyncStop } from './constants';

/** Work done under the lock. Call `renew` before each slow step (network call). */
type LockedWork<T> = (renew: () => Promise<void>) => Promise<T>;

/** Outcome of a lock attempt: the work ran, or another holder had the lock. */
type LockOutcome<T> = { acquired: true; value: T } | { acquired: false };

/** Mutual exclusion for the sync of one group across tabs and engine instances. */
export interface GroupLock {
  /** Runs `work` if the lock is free now. Never waits for another holder. */
  run<T>(work: LockedWork<T>): Promise<LockOutcome<T>>;
}

/** Which lock to use: Web Locks when the browser has them, else an IndexedDB lease. */
export type LockMode = 'auto' | 'web' | 'lease';

/** The lease row of a `meta` value, or undefined. */
function leaseOf(value: unknown): { owner: string; expires: number } | undefined {
  const lease = value as { owner?: unknown; expires?: unknown } | null | undefined;
  return typeof lease?.owner === 'string' && typeof lease.expires === 'number'
    ? { owner: lease.owner, expires: lease.expires }
    : undefined;
}

/**
 * Lock for one group. Web Locks are released by the browser when a tab dies. The fallback is a
 * lease row in `meta` written in a transaction; a dead tab's lease expires after
 * `LOCK_LEASE_MS`. Correctness never depends on the lock (push is idempotent, pulls check the
 * cursor in their transaction); it only stops two tabs from sending the same events.
 */
export function createGroupLock(
  db: BalanceDb,
  groupId: string,
  options: { mode?: LockMode; now?: () => number } = {},
): GroupLock {
  const name = `${LOCK_NAME_PREFIX}${groupId}`;
  const now = options.now ?? (() => Date.now());
  const mode = options.mode ?? 'auto';
  const locks = mode === 'lease' ? undefined : globalThis.navigator?.locks;

  if (locks !== undefined) {
    return {
      async run<T>(work: LockedWork<T>): Promise<LockOutcome<T>> {
        return locks.request(name, { ifAvailable: true }, async (lock) => {
          if (lock === null) return { acquired: false } as const;
          return { acquired: true, value: await work(async () => {}) } as const;
        });
      },
    };
  }

  const owner = newId();
  // `renew`: keep a lease this owner holds; fails if another owner took it meanwhile.
  const take = (renew: boolean): Promise<boolean> =>
    db.transaction('rw', ['meta'], async (tx) => {
      const held = leaseOf((await tx.meta.get(name))?.value);
      if (held !== undefined && held.owner !== owner && (renew || held.expires > now())) {
        return false;
      }
      await tx.meta.put({ key: name, value: { owner, expires: now() + LOCK_LEASE_MS } });
      return true;
    });
  const release = () =>
    db.transaction('rw', ['meta'], async (tx) => {
      if (leaseOf((await tx.meta.get(name))?.value)?.owner === owner) await tx.meta.delete(name);
    });

  return {
    async run<T>(work: LockedWork<T>): Promise<LockOutcome<T>> {
      if (!(await take(false))) return { acquired: false };
      try {
        const value = await work(async () => {
          if (!(await take(true))) throw new SyncStop('lock_lost');
        });
        return { acquired: true, value };
      } finally {
        await release();
      }
    },
  };
}
