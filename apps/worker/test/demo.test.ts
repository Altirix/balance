import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import {
  createFoldingStateLoader,
  groups,
  loadLimits,
  readCurrentDemo,
  resetDemoGroup,
  type Log,
} from '@balance/api/store';
import { createDemoJob } from '../src/demo/job';
import { createWorker } from '../src/worker';
import { openTestDb, seedGroup, type TestDb } from './helpers';

const limits = loadLimits(fileURLToPath(new URL('../../../config/limits.json', import.meta.url)));
const NOW = new Date('2027-03-01T10:00:00Z');

let t: TestDb;
let lines: string[];
const log: Log = (at, message) => lines.push(`${at}: ${message}`);

beforeEach(async () => {
  t = await openTestDb();
  lines = [];
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

function job() {
  return createDemoJob({ db: t.db, loader: createFoldingStateLoader(), limits, log });
}

/** Moves the planned reset of the live demo group into the past. */
async function makeDue(): Promise<void> {
  await t.db.execute(sql`update demo_group set next_reset_at = now() - interval '1 minute'`);
}

describe('demo job (D36)', () => {
  it('makes the first demo group, then waits until it is due', async () => {
    const first = await job().run(NOW);
    expect(first).toMatchObject({ created: true, replaced: false, failure: null });
    const demo = await readCurrentDemo(t.db);
    expect(demo).not.toBeNull();
    const hours = (demo!.nextResetAt.getTime() - demo!.resetAt.getTime()) / 3_600_000;
    expect(hours).toBe(limits.demo.resetHours);

    const again = await job().run(NOW);
    expect(again).toMatchObject({ created: false, replaced: false, failure: null });
    expect((await readCurrentDemo(t.db))?.groupId).toBe(demo!.groupId);
    expect(lines).toEqual(['info: demo group created, 0 purges failed']);
    // No ID or token in the log.
    expect(lines.join('\n')).not.toContain(demo!.groupId);
    expect(lines.join('\n')).not.toContain(demo!.token);
  });

  it('replaces a due demo group and leaves real groups alone', async () => {
    const real = await seedGroup(t.db);
    await job().run(NOW);
    const old = await readCurrentDemo(t.db);
    await makeDue();
    const report = await job().run(NOW);
    expect(report).toMatchObject({ created: true, replaced: true, purgeFailures: 0 });
    const now = await readCurrentDemo(t.db);
    expect(now?.groupId).not.toBe(old?.groupId);
    expect(now?.token).not.toBe(old?.token);
    const rows = await t.db.select({ id: groups.id }).from(groups);
    expect(rows.map((r) => r.id).sort()).toEqual([real.groupId, now!.groupId].sort());
    const [kept] = await t.db
      .select({ deletedAt: groups.deletedAt })
      .from(groups)
      .where(eq(groups.id, real.groupId));
    expect(kept?.deletedAt).toBeNull();
    expect(lines.at(-1)).toBe('info: demo group reset, 0 purges failed');
  });

  it('makes one new group when the job and the operator tool reset at once', async () => {
    await job().run(NOW);
    await makeDue();
    const deps = { db: t.db, loader: createFoldingStateLoader(), limits };
    const [a, b] = await Promise.all([job().run(NOW), resetDemoGroup(deps, 'due')]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    const live = await t.db.select({ id: groups.id }).from(groups);
    expect(live).toHaveLength(1);
  });

  it('reports a failure without throwing', async () => {
    await t.client.close();
    const report = await job().run(NOW);
    expect(report.failure).not.toBeNull();
    expect(lines.at(-1)).toMatch(/^error: demo reset failed: /);
    t = await openTestDb();
  }, 60_000);

  it('runs on each worker tick beside the bills', async () => {
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => NOW,
      log,
      jobs: [{ name: 'demo reset', ...job() }],
    });
    expect(await worker.tick()).not.toBeNull();
    expect(await readCurrentDemo(t.db)).not.toBeNull();
  });
});
