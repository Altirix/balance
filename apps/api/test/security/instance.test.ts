import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import { purgeGroup } from '../../src/db/event-store';
import { groups } from '../../src/db/schema/index';
import { CREATOR, groupCreated, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, createGroupRaw, limitsWith, makeApp, oneMember, pull, push } from './helpers';
import { newGroupToken } from '../../src/auth/token';
import { eventStorageBytes } from '../../src/security/quota';
import { INSTANCE_USAGE_TTL_SECONDS } from '../../src/security/instance';

const FULL = {
  error: { code: 'instance_full', message: 'This server is full and accepts no new data right now.' },
};

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});
beforeEach(async () => {
  // Every test counts the instance from empty.
  const all = await t.db.select({ id: groups.id }).from(groups);
  for (const g of all) await purgeGroup(t.db, g.id);
});

describe('instance group cap (exact)', () => {
  it('refuses a new group at the cap with a clear 413, and reads keep working', async () => {
    const app = makeApp(t, limitsWith({}, { maxInstanceGroups: 2 }));
    const a = await createGroup(app);
    await createGroup(app);
    const { res } = await createGroupRaw(app);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual(FULL);
    expect((await pull(app, a)).status).toBe(200);
    expect((await push(app, a, [oneMember(a, 'M1')])).status).toBe(200);
  });

  it('two creates cannot both take the last place, even in parallel', async () => {
    const app = makeApp(t, limitsWith({}, { maxInstanceGroups: 3 }));
    const results = await Promise.all(Array.from({ length: 8 }, () => createGroupRaw(app)));
    const codes = results.map((r) => r.res.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(3);
    expect(codes.filter((c) => c === 413)).toHaveLength(5);
    const rows = await t.db.select({ id: groups.id }).from(groups);
    expect(rows).toHaveLength(3);
  });

  it('answers a retry of a stored create with the same 201 on a full instance', async () => {
    const app = makeApp(t, limitsWith({}, { maxInstanceGroups: 1 }));
    const id = newId();
    const token = newGroupToken();
    const body = JSON.stringify({ events: [groupCreated(id), memberAdded(id, 'Ana', CREATOR)] });
    const post = () =>
      app.request('/v1/groups', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body,
      });
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(201);
    expect((await createGroupRaw(app)).res.status).toBe(413);
  });
});

describe('instance storage cap (approximate)', () => {
  const memberBytes = eventStorageBytes(memberAdded(newId(), 'M0').payload);
  const createBytes =
    eventStorageBytes(groupCreated(newId()).payload) +
    eventStorageBytes(memberAdded(newId(), 'Ana', CREATOR).payload);

  it('refuses a push that adds events and a create, but serves reads and retries', async () => {
    const cap = createBytes + memberBytes * 2 + 10;
    const app = makeApp(t, limitsWith({}, { maxInstanceStorageBytes: cap }));
    const g = await createGroup(app);
    const first = [oneMember(g, 'M1'), oneMember(g, 'M2')];
    expect((await push(app, g, first)).status).toBe(200);
    const full = await push(app, g, [oneMember(g, 'M3')]);
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual(FULL);
    // A retry of stored events adds nothing, so it still succeeds.
    const retry = await push(app, g, first);
    expect(retry.status).toBe(200);
    // Reads keep working. New groups are refused with the same body.
    expect((await pull(app, g)).status).toBe(200);
    const created = await createGroupRaw(app);
    expect(created.res.status).toBe(413);
    expect(await created.res.json()).toEqual(FULL);
    expect(await t.db.select({ id: groups.id }).from(groups)).toHaveLength(1);
  });

  it('reads the total from the database at most every interval (the stated approximation)', async () => {
    let clock = 1_000_000;
    const app = makeApp(t, limitsWith({}, { maxInstanceStorageBytes: 100_000 }), {
      now: () => clock,
    });
    const g = await createGroup(app);
    expect((await push(app, g, [oneMember(g, 'M1')])).status).toBe(200);
    // Another process fills the disk. This process does not see it until the interval passes.
    await t.db
      .update(groups)
      .set({ storageBytes: 1_000_000 })
      .where(eq(groups.id, g.id));
    expect((await push(app, g, [oneMember(g, 'M2')])).status).toBe(200);
    clock += (INSTANCE_USAGE_TTL_SECONDS + 1) * 1000;
    expect((await push(app, g, [oneMember(g, 'M3')])).status).toBe(413);
  });
});
