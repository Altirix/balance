import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { GROUP_CREATION_CLOSED_CODE, InstanceResponse } from '@balance/schema';
import { groups } from '../../src/db/schema/index';
import { openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import {
  createGroup,
  createGroupRaw,
  limitsWith,
  makeApp,
  oneMember,
  pull,
  push,
  socket,
} from '../security/helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await t.client.close();
});

async function groupCount(): Promise<number> {
  const result = await t.db.select({ n: sql<number>`count(*)::int` }).from(groups);
  return result[0]?.n ?? 0;
}

describe('GROUP_CREATION', () => {
  it('open (the default) creates groups as before and says so', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS);
    await createGroup(app);
    expect(await groupCount()).toBe(1);
    const res = await app.request('/v1/instance', {}, socket('198.51.100.1'));
    expect(res.status).toBe(200);
    expect(InstanceResponse.parse(await res.json())).toEqual({
      group_creation: 'open',
      demo: false,
      accounts: false,
    });
  });

  it('operator mode refuses the create with 403 and stores nothing', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    const { res } = await createGroupRaw(app);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: {
        code: GROUP_CREATION_CLOSED_CODE,
        message: 'New groups are created by the person who runs this server.',
      },
    });
    expect(await groupCount()).toBe(0);
    const info = await app.request('/v1/instance', {}, socket('198.51.100.1'));
    expect(await info.json()).toEqual({ group_creation: 'operator', demo: false, accounts: false });
  });

  it('refuses before any create budget is spent, even for a bad body or no token', async () => {
    const limits = limitsWith({ groupCreate: { max: 1, windowSeconds: 3600 } });
    const app = makeApp(t, limits, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    for (let i = 0; i < 5; i += 1) {
      const res = await app.request(
        '/v1/groups',
        { method: 'POST', body: 'not json' },
        socket('198.51.100.9'),
      );
      expect(res.status).toBe(403);
    }
    // Reopened on the same limiter state would still allow one create: no budget was held.
    const open = makeApp(t, limits);
    const { res } = await createGroupRaw(open, '198.51.100.9');
    expect(res.status).toBe(201);
  });

  it('leaves every route of an existing group unchanged', async () => {
    const group = await createGroup(makeApp(t, PERMISSIVE_TEST_LIMITS));
    const closed = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    expect((await pull(closed, group)).status).toBe(200);
    expect((await push(closed, group, [oneMember(group, 'Bo')])).status).toBe(200);
    const meta = await closed.request(
      `/v1/groups/${group.id}`,
      { headers: { authorization: `Bearer ${group.token}` } },
      socket('198.51.100.1'),
    );
    expect(meta.status).toBe(200);
  });
});
