import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { hashGroupToken, newGroupToken } from '../auth/token';
import type { LimitsConfig } from '../config';
import type { Database, Transaction } from '../db/client';
import { createGroupInTransaction, rememberCreated } from '../db/event-store';
import { finishGroupPurge, lockAndMarkDeleted } from '../db/group-delete';
import { demoGroup, groups } from '../db/schema/index';
import type { GroupQuota } from '../security/quota';
import type { GroupStateLoader } from '../sync/state-loader';
import { buildDemoSeed } from './seed';

/**
 * Serialises every demo change (D36) across processes; one-key form, apart from the worker's two-
 * key bill locks.
 */
const DEMO_LOCK_KEY = 7_340_012;

export interface CurrentDemo {
  groupId: string;
  /** Public on purpose (see `demo_group`). */
  token: string;
  resetAt: Date;
  nextResetAt: Date;
}

/**
 * `missing`: no live demo (first visitor); `due`: also past the reset time (worker); `now`: always
 * (operator).
 */
export type DemoResetWhen = 'missing' | 'due' | 'now';

export interface DemoResetDeps {
  db: Database;
  loader: GroupStateLoader;
  limits: Pick<LimitsConfig, 'quota' | 'demo'>;
  now?: () => Date;
}

export interface DemoResetOutcome {
  demo: CurrentDemo;
  created: boolean;
  replaced: string | null;
  /** The next reset or the retention job ends failed purges. */
  purgeFailures: number;
}

/** A public group must not grow to the size of a real one. */
export function demoQuota(limits: Pick<LimitsConfig, 'quota' | 'demo'>): GroupQuota {
  return {
    ...limits.quota,
    maxEventsPerGroup: Math.min(limits.quota.maxEventsPerGroup, limits.demo.maxEventsPerGroup),
    maxGroupStorageBytes: Math.min(
      limits.quota.maxGroupStorageBytes,
      limits.demo.maxGroupStorageBytes,
    ),
  };
}

const currentColumns = {
  groupId: demoGroup.groupId,
  token: demoGroup.token,
  resetAt: demoGroup.resetAt,
  nextResetAt: demoGroup.nextResetAt,
};

export async function readCurrentDemo(
  db: Pick<Database, 'select'>,
): Promise<(CurrentDemo & { due: boolean }) | null> {
  const [row] = await db
    .select({ ...currentColumns, due: sql<boolean>`${demoGroup.nextResetAt} <= now()` })
    .from(demoGroup)
    .innerJoin(groups, and(eq(groups.id, demoGroup.groupId), isNull(groups.deletedAt)))
    .limit(1);
  return row ?? null;
}

async function lockDemo(tx: Transaction): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${DEMO_LOCK_KEY})`);
}

/** Demo groups hold no files, so no object store is needed. */
async function purgeReplacedDemos(db: Database): Promise<number> {
  const marked = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.demo, true), isNotNull(groups.deletedAt)));
  let failures = 0;
  for (const { id } of marked) {
    try {
      await finishGroupPurge(db, null, id);
    } catch {
      failures += 1;
    }
  }
  return failures;
}

/**
 * Makes a new demo group when `when` asks for it (D36). In one transaction under `DEMO_LOCK_KEY`:
 *
 * | Step | What happens |
 * |---|---|
 * | 1 | Read the live demo group again under the lock. Stop when `when` does not ask for a new one. |
 * | 2 | Make a new group with a new ID and token, flagged `demo`, from `buildDemoSeed`, through the create path of the API (same checks as a push), with the demo quota and outside the instance group cap. |
 * | 3 | Point `demo_group` at it, with `next_reset_at = now() + demo.resetHours`. |
 * | 4 | Mark the old demo group deleted through the group delete path: devices that still hold it get 410 and show "This group was deleted". |
 *
 * After the commit, the marked demo groups are purged. Two callers that race both wait for the
 * lock; the second finds the group the first made and does nothing (unless `when` is `now`).
 */
export async function resetDemoGroup(
  deps: DemoResetDeps,
  when: DemoResetWhen,
): Promise<DemoResetOutcome> {
  const { db, loader, limits } = deps;
  const options = { loader, quota: demoQuota(limits) };
  const result = await db.transaction(async (tx) => {
    await lockDemo(tx);
    const current = await readCurrentDemo(tx);
    const wanted = current === null || when === 'now' || (when === 'due' && current.due);
    if (!wanted) return { kind: 'kept' as const, demo: current };
    const token = newGroupToken();
    const seed = buildDemoSeed((deps.now ?? (() => new Date()))());
    const input = {
      tokenHash: hashGroupToken(token),
      event: seed.groupCreated,
      followUp: seed.followUp,
      demo: true,
    };
    const out = await createGroupInTransaction(tx, input, options);
    const groupId = seed.groupCreated.group_id;
    const hours = limits.demo.resetHours;
    const values = {
      groupId,
      token,
      resetAt: sql`now()`,
      nextResetAt: sql`now() + make_interval(hours => ${hours}::int)`,
    };
    const [stored] = await tx
      .insert(demoGroup)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: demoGroup.id, set: values })
      .returning(currentColumns);
    if (stored === undefined) throw new Error('demo pointer not stored');
    if (current !== null) await lockAndMarkDeleted(tx, current.groupId);
    return {
      kind: 'created' as const,
      demo: stored,
      input,
      out,
      replaced: current?.groupId ?? null,
    };
  });
  if (result.kind === 'kept') {
    const { groupId, token, resetAt, nextResetAt } = result.demo;
    return {
      demo: { groupId, token, resetAt, nextResetAt },
      created: false,
      replaced: null,
      purgeFailures: 0,
    };
  }
  rememberCreated(result.input, result.out, options);
  return {
    demo: result.demo,
    created: true,
    replaced: result.replaced,
    purgeFailures: await purgeReplacedDemos(db),
  };
}

export async function removeDemoGroup(db: Database): Promise<string | null> {
  const removed = await db.transaction(async (tx) => {
    await lockDemo(tx);
    const [row] = await tx.delete(demoGroup).returning({ groupId: demoGroup.groupId });
    if (row === undefined) return null;
    await lockAndMarkDeleted(tx, row.groupId);
    return row.groupId;
  });
  await purgeReplacedDemos(db);
  return removed;
}
