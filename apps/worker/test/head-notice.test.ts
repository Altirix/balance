import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from '@balance/api';
import { createBill, openTestDb, seedGroup, tickAt, tickDeps, type TestDb } from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

/** Collects the head notices (D08) that Postgres delivers on the shared channel. */
async function listen(): Promise<{ notices: string[]; stop: () => Promise<void> }> {
  const notices: string[] = [];
  const stop = await t.client.listen(HEAD_NOTIFY_CHANNEL, (payload) => notices.push(payload));
  return { notices, stop };
}

const MARK = 'test-mark';

/**
 * Sends a mark on the channel and waits for it. Postgres delivers notices in order, so every
 * notice sent before the mark is in `notices` once the mark is (no wait on the clock).
 */
async function delivered(notices: string[]): Promise<string[]> {
  await t.client.query(`SELECT pg_notify('${HEAD_NOTIFY_CHANNEL}', '${MARK}')`);
  await vi.waitFor(() => expect(notices).toContain(MARK));
  return notices.filter((n) => n !== MARK);
}

describe('head notices from the worker', () => {
  it('a tick that posts runs sends notices with the group ID and the new head seq only', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const { notices, stop } = await listen();

    const report = await tickAt(tickDeps(t.db), '2027-03-20T12:00:00Z');
    const sent = await delivered(notices);

    expect(report.posted).toBe(3);
    // Seed: group and three members (1 to 4), the bill (5), then three posted runs.
    expect(sent.at(-1)).toBe(`${g.groupId}:8`);
    expect(sent.map((n) => parseHeadNotice(n)?.groupId)).toEqual(sent.map(() => g.groupId));
    await stop();
  });

  it('a tick with nothing due sends no notice', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const deps = tickDeps(t.db);
    await tickAt(deps, '2027-03-20T12:00:00Z');
    const { notices, stop } = await listen();

    const report = await tickAt(deps, '2027-03-21T12:00:00Z');
    const sent = await delivered(notices);

    expect(report.posted).toBe(0);
    expect(sent).toEqual([]);
    await stop();
  });
});
