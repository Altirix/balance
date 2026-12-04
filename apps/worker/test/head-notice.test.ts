import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from '@balance/api';
import { createBill, openTestDb, seedGroup, tickAt, tickDeps, type TestDb } from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

/** Collects the head notices (D08, M3-06) that Postgres delivers on the shared channel. */
async function listen(): Promise<{ notices: string[]; stop: () => Promise<void> }> {
  const notices: string[] = [];
  const stop = await t.client.listen(HEAD_NOTIFY_CHANNEL, (payload) => notices.push(payload));
  return { notices, stop };
}

const settle = () => new Promise((r) => setTimeout(r, 50));

describe('head notices from the worker', () => {
  it('a tick that posts runs sends one notice with the group ID and the new head seq only', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const deps = tickDeps(t.db);
    const { notices, stop } = await listen();

    const report = await tickAt(deps, '2027-03-20T12:00:00Z');
    expect(report.posted).toBe(3);
    await settle();
    // Seed: group and three members (1 to 4), the bill (5), then three posted runs.
    const last = notices.at(-1);
    expect(parseHeadNotice(last)).toEqual({ groupId: g.groupId, seq: 8 });
    expect(last).toBe(`${g.groupId}:8`);
    for (const n of notices) expect(parseHeadNotice(n)?.groupId).toBe(g.groupId);

    // A tick with nothing due sends nothing.
    notices.length = 0;
    expect((await tickAt(deps, '2027-03-21T12:00:00Z')).posted).toBe(0);
    await settle();
    expect(notices).toEqual([]);
    await stop();
  });
});
