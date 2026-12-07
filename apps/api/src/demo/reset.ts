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
 * Key of the Postgres advisory lock that serialises every change of the demo group (D36): the
 * first create, a reset by the worker, a reset or removal by the operator tool. Any number of API
 * processes, workers, and tool runs may race; the lock lets one of them work at a time, and each
 * reads the current demo again under it. The value only has to be the same in every process. One
 * key form: the bill locks of the worker use the two key form, a separate key space.
 */
export const DEMO_LOCK_KEY = 7_340_012;

/** The live demo group. */
export interface CurrentDemo {
  groupId: string;
  /** The group token, public on purpose (see `demo_group`). */
  token: string;
  /** When this demo group was made (database clock). */
  resetAt: Date;
  /** When the worker replaces it. */
  nextResetAt: Date;
}

/**
 * When `resetDemoGroup` makes a new demo group:
 * `missing`: only when there is no live demo group (the first visitor, `GET /v1/demo`);
 * `due`: also when the planned reset time has passed (the worker);
 * `now`: always (the operator tool).
 */
export type DemoResetWhen = 'missing' | 'due' | 'now';

/** What `resetDemoGroup` needs. */
export interface DemoResetDeps {
  db: Database;
  loader: GroupStateLoader;
  limits: Pick<LimitsConfig, 'quota' | 'demo'>;
  /** Clock for the dates of the sample data. Default: the process clock. */
  now?: () => Date;
}

/** What `resetDemoGroup` did. */
export interface DemoResetOutcome {
  /** The live demo group after the call. */
  demo: CurrentDemo;
  /** True when the call made a new demo group. */
  created: boolean;
  /** ID of the demo group that the call replaced, or null. */
  replaced: string | null;
  /** Purges of replaced demo groups that failed. The next reset or the retention job ends them. */
  purgeFailures: number;
}

/**
 * The group quota of a demo group: `demo.maxEventsPerGroup` and `demo.maxGroupStorageBytes` in
 * place of the group quota when they are lower. A public group must not grow to the size of a
 * real one.
 */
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

/** The live demo group: the pointer row, when its group is live. Null otherwise. */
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

/**
 * Purges every demo group that a reset or a removal marked deleted. Demo groups hold no files
 * (uploads are refused), so no object store is needed. Returns the number of failures.
 */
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

/**
 * Removes the demo group for good (`balance-admin demo remove`, when the operator turns the demo
 * off): drops the pointer and deletes the group through the group delete path. Returns the ID of
 * the removed group, or null when there was none.
 */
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
