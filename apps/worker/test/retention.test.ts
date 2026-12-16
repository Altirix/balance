import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { newId } from '@balance/schema';
import { createApp } from '@balance/api';
import {
  deletedGroups,
  groups,
  hashGroupId,
  markGroupDeleted,
  recurringBills,
  StorageError,
  type ObjectStorage,
} from '@balance/api/store';
import { createRetentionJob, type RetentionSettings } from '../src/retention/job';
import {
  createBill,
  memberEvent,
  openTestDb,
  postedExpenses,
  push,
  seedGroup,
  tickAt,
  tickDeps,
  type TestDb,
  type TestGroup,
} from './helpers';

const SETTINGS: RetentionSettings = {
  enabled: true,
  inactiveMonths: 24,
  warningDays: 30,
  maxDeletesPerTick: 20,
  maxClockSkewSeconds: 300,
  maxDueSharePercent: 10,
};

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await t.client.close();
});

/** A small in-memory object store with the port of the API. */
function memoryStore(): ObjectStorage & { keys(): string[]; failPrefix: boolean } {
  const objects = new Map<string, Uint8Array>();
  const store = {
    failPrefix: false,
    async put(key: string, body: Uint8Array) {
      objects.set(key, body);
    },
    async get() {
      return null;
    },
    async head() {
      return null;
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async deleteByPrefix(prefix: string) {
      if (store.failPrefix) throw new StorageError('down');
      let n = 0;
      for (const k of [...objects.keys()]) {
        if (k.startsWith(prefix)) {
          objects.delete(k);
          n += 1;
        }
      }
      return n;
    },
    keys: () => [...objects.keys()].sort(),
  };
  return store;
}

let storage: ReturnType<typeof memoryStore>;

function job(settings: Partial<RetentionSettings> = {}, lines: string[] = []) {
  return createRetentionJob({
    db: t.db,
    storage: async () => storage,
    settings: { ...SETTINGS, ...settings },
    log: (_level, msg) => lines.push(msg),
  });
}

/** Sets the last activity and the warning record, relative to the database clock. */
async function state(g: TestGroup, idle: string, warnedAgo: string | null = null): Promise<void> {
  await t.db.execute(
    sql`update groups set last_activity_at = now() - ${idle}::interval, retention_warned_at = ${
      warnedAgo === null ? null : sql`now() - ${warnedAgo}::interval`
    } where id = ${g.groupId}`,
  );
}

async function row(g: TestGroup) {
  const [r] = await t.db
    .select({ warned: groups.retentionWarnedAt, deleted: groups.deletedAt })
    .from(groups)
    .where(eq(groups.id, g.groupId));
  return r;
}

async function exists(g: TestGroup): Promise<boolean> {
  return (await row(g)) !== undefined;
}

beforeEach(() => {
  storage = memoryStore();
});

describe('retention job (O3)', () => {
  it('leaves an active group alone', async () => {
    const g = await seedGroup(t.db);
    const report = await job().run(new Date());
    expect(report).toMatchObject({ warned: 0, deleted: 0, skipped: null, failure: null });
    expect((await row(g))?.warned).toBeNull();
  });

  it('warns at the start of the warning period, not one day before', async () => {
    const before = await seedGroup(t.db);
    const inside = await seedGroup(t.db);
    await state(before, '24 months -31 days');
    await state(inside, '24 months -29 days');
    const report = await job().run(new Date());
    expect(report.warned).toBe(1);
    expect((await row(before))?.warned).toBeNull();
    expect((await row(inside))?.warned).not.toBeNull();
  });

  it('never deletes on one reading: a long idle group is warned first', async () => {
    const g = await seedGroup(t.db);
    await state(g, '5 years');
    const first = await job().run(new Date());
    expect(first).toMatchObject({ warned: 1, deleted: 0 });
    const second = await job().run(new Date());
    expect(second).toMatchObject({ warned: 0, deleted: 0 });
    expect(await exists(g)).toBe(true);
  });

  it('deletes only after the full warning period on record', async () => {
    const early = await seedGroup(t.db);
    const due = await seedGroup(t.db);
    await state(early, '25 months', '29 days 23 hours');
    await state(due, '25 months', '30 days 1 minute');
    const report = await job().run(new Date());
    expect(report.deleted).toBe(1);
    expect(await exists(early)).toBe(true);
    expect(await exists(due)).toBe(false);
  });

  it('does not delete before the inactive limit, even with an old warning record', async () => {
    const g = await seedGroup(t.db);
    await state(g, '24 months -1 day', '40 days');
    expect((await job().run(new Date())).deleted).toBe(0);
    expect(await exists(g)).toBe(true);
  });

  it('removes rows and files, keeps a tombstone, and answers 410 after', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g);
    await storage.put(`${g.groupId}/${newId()}`, new Uint8Array([1]), 'image/webp');
    const other = await seedGroup(t.db);
    const keep = `${other.groupId}/${newId()}`;
    await storage.put(keep, new Uint8Array([1]), 'image/webp');
    await state(g, '3 years', '31 days');
    expect((await job().run(new Date())).deleted).toBe(1);
    expect(await exists(g)).toBe(false);
    expect(
      await t.db.select().from(recurringBills).where(eq(recurringBills.groupId, g.groupId)),
    ).toEqual([]);
    expect(storage.keys()).toEqual([keep]);
    const tombs = await t.db.select().from(deletedGroups);
    expect(tombs).toHaveLength(1);
    expect(Buffer.from(tombs[0]!.groupIdHash).equals(Buffer.from(hashGroupId(g.groupId)))).toBe(
      true,
    );
    const app = createApp({ config: { maxBodyBytes: 1_048_576, version: 'test' }, db: t.db });
    const res = await app.request(`/v1/groups/${g.groupId}/events`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(410);
    expect(await exists(other)).toBe(true);
  });

  it('does not count recurring posts by the worker as activity', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    await state(g, '3 years', '31 days');
    // The bill posts its runs. The posts move the head, not the last activity.
    await tickAt(tickDeps(t.db), '2027-03-20T10:00:00Z');
    expect((await postedExpenses(t.db, g.groupId)).length).toBeGreaterThan(0);
    expect((await job().run(new Date())).deleted).toBe(1);
    expect(await exists(g)).toBe(false);
  });

  it('a member event ends the warning and keeps the group', async () => {
    const g = await seedGroup(t.db);
    await state(g, '3 years', '31 days');
    await push(t.db, g.groupId, [
      memberEvent(
        g.groupId,
        g.ana,
        { type: 'member.added', entity_type: 'member', entity_id: newId() },
        {
          name: 'Dan',
          periods: [{ join_date: '2026-01-01', leave_date: null }],
          payment_handles: [],
        },
      ),
    ]);
    expect((await row(g))?.warned).toBeNull();
    expect(await job().run(new Date())).toMatchObject({ warned: 0, deleted: 0 });
    expect(await exists(g)).toBe(true);
  });

  it('caps the purges of one tick', async () => {
    const list: TestGroup[] = [];
    for (let i = 0; i < 5; i += 1) {
      const g = await seedGroup(t.db);
      await state(g, '3 years', '31 days');
      list.push(g);
    }
    // Five of five live groups are due: the due share check is off here.
    const j = job({ maxDeletesPerTick: 2, maxDueSharePercent: 100 });
    expect((await j.run(new Date())).deleted).toBe(2);
    expect((await j.run(new Date())).deleted).toBe(2);
    expect((await j.run(new Date())).deleted).toBe(1);
    for (const g of list) expect(await exists(g)).toBe(false);
  });

  it('does nothing when the worker clock and the database clock disagree', async () => {
    const g = await seedGroup(t.db);
    await state(g, '3 years', '31 days');
    const lines: string[] = [];
    const ahead = await job({}, lines).run(new Date(Date.now() + 3_600_000));
    expect(ahead).toMatchObject({ skipped: 'clock_skew', deleted: 0, warned: 0 });
    const behind = await job().run(new Date(Date.now() - 3_600_000));
    expect(behind.skipped).toBe('clock_skew');
    expect(await exists(g)).toBe(true);
    expect(lines.join('\n')).toContain('clock_skew');
    expect(lines.join('\n')).not.toContain(g.groupId);
  });

  it('resets a warning record that lies in the future (the clock moved back)', async () => {
    const g = await seedGroup(t.db);
    await state(g, '3 years');
    await t.db.execute(
      sql`update groups set retention_warned_at = now() + interval '400 days' where id = ${g.groupId}`,
    );
    expect((await job().run(new Date())).deleted).toBe(0);
    const [r] = (
      (await t.db.execute(
        sql`select retention_warned_at <= now() as ok from groups where id = ${g.groupId}`,
      )) as unknown as { rows: { ok: boolean }[] }
    ).rows;
    expect(r?.ok).toBe(true);
    expect(await exists(g)).toBe(true);
  });

  it('clears a future warning record of a group that is not in the warning period (T8)', async () => {
    const g = await seedGroup(t.db);
    await state(g, '1 month');
    await t.db.execute(
      sql`update groups set retention_warned_at = now() + interval '400 days' where id = ${g.groupId}`,
    );
    expect(await job().run(new Date())).toMatchObject({ warned: 0, deleted: 0 });
    expect((await row(g))?.warned).toBeNull();
  });

  it('deletes none and logs due_share when too many groups are due at once (T8)', async () => {
    const list: TestGroup[] = [];
    for (let i = 0; i < 5; i += 1) {
      const g = await seedGroup(t.db);
      await state(g, '3 years', '31 days');
      list.push(g);
    }
    const active = await seedGroup(t.db);
    const lines: string[] = [];
    const stopped = await job({}, lines).run(new Date());
    expect(stopped).toMatchObject({ skipped: 'due_share', deleted: 0, failure: null });
    expect(lines.join('\n')).toContain('due_share');
    for (const g of list) expect(await exists(g)).toBe(true);
    // Five of six live groups: 83 percent. A share of 90 lets the run delete them.
    expect((await job({ maxDueSharePercent: 90 }).run(new Date())).deleted).toBe(5);
    expect(await exists(active)).toBe(true);
  });

  it('finishes a purge that a crash or a store failure left', async () => {
    const g = await seedGroup(t.db);
    const key = `${g.groupId}/${newId()}`;
    await storage.put(key, new Uint8Array([1]), 'image/webp');
    await t.db.transaction(async (tx) => {
      const [r] = await tx
        .select({ tokenHash: groups.tokenHash })
        .from(groups)
        .where(eq(groups.id, g.groupId))
        .for('update');
      await markGroupDeleted(tx, g.groupId, r!.tokenHash);
    });
    storage.failPrefix = true;
    const j = job();
    const failed = await j.run(new Date());
    expect(failed).toMatchObject({ finished: 0, failed: 1 });
    expect(await exists(g)).toBe(true);
    storage.failPrefix = false;
    expect((await j.run(new Date())).finished).toBe(1);
    expect(await exists(g)).toBe(false);
    expect(storage.keys()).toEqual([]);
  });

  it('a marked group gets no recurring posts', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    await t.db.execute(sql`update groups set deleted_at = now() where id = ${g.groupId}`);
    const report = await tickAt(tickDeps(t.db), '2027-03-20T10:00:00Z');
    expect(report.posted).toBe(0);
    expect(report.failures).toEqual([]);
    expect(await postedExpenses(t.db, g.groupId)).toEqual([]);
  });
});
