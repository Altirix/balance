import { beforeEach, describe, expect, it } from 'vitest';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup, expectRateLimited, limitsWith, makeApp, socket } from './helpers';

/**
 * `GET /v1/groups/:id` reads the group, its retention date, its demo pointer, its member links,
 * resets and admins. Before 0.6 a valid token could call it without any budget. It now uses the
 * pull budgets, like every other read of a group.
 */

const IP = '198.51.100.30';

let t: TestDb;
beforeEach(async () => {
  t = await openTestDb();
});

const read = (app: ReturnType<typeof makeApp>, id: string, token: string, ip = IP) =>
  app.request(`/v1/groups/${id}`, { headers: { authorization: `Bearer ${token}` } }, socket(ip));

describe('group metadata read budget', () => {
  it('refuses a read over the pull budget of the group with 429', async () => {
    const app = makeApp(t, limitsWith({ pullPerGroup: { max: 2, windowSeconds: 60 } }));
    const g = await createGroup(app);

    expect((await read(app, g.id, g.token)).status).toBe(200);
    expect((await read(app, g.id, g.token, '198.51.100.31')).status).toBe(200);

    await expectRateLimited(await read(app, g.id, g.token, '198.51.100.32'));
  });

  it('refuses a read over the pull budget of the IP before the group budget is used', async () => {
    const app = makeApp(
      t,
      limitsWith({
        pullPerIp: { max: 1, windowSeconds: 60 },
        pullPerGroup: { max: 2, windowSeconds: 60 },
      }),
    );
    const g = await createGroup(app);
    expect((await read(app, g.id, g.token)).status).toBe(200);

    await expectRateLimited(await read(app, g.id, g.token));

    // The refused read used no group token: another IP still gets the last one.
    expect((await read(app, g.id, g.token, '198.51.100.33')).status).toBe(200);
  });
});
